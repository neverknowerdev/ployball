//! Bot opponents.
//!
//! A bot is an ordinary user and team with `is_bot` / `bot_level` set, made
//! by an admin with `admin_create_bot`. It has no sign-in identity, so nobody
//! can sign in as it. An off-chain worker (the `ployball-bot` Cloudflare
//! Worker) plays every bot game: it polls `bot_turns`, picks moves with the
//! shared bot crate and sends them with `bot_commit_moves`. Only principals
//! in `Settings.bot_keys` may call those endpoints, and only for games a bot
//! is playing in.
//!
//! The canister stays the referee: the worker reads the same `GameView` a
//! player gets (the opponent's pending moves are hidden), and turns are
//! resolved with `raw_rand` after both commits, exactly as between players.

use crate::auth::require_user;
use crate::games;
use crate::state::Store;
use crate::teams::{clean_name, team_view};
use crate::types::*;
use candid::{CandidType, Deserialize, Principal};
use ployball_engine::rating::Rating;
use ployball_engine::{Board, Move, Side, FORMATIONS};

/// Levels, by index: 0 Easy, 1 Medium, 2 Hard.
pub const LEVELS: u8 = 3;
pub const LEVEL_NAMES: [&str; LEVELS as usize] = ["Easy", "Medium", "Hard"];

/// The bot's team name for a level, e.g. "Hard Bot".
pub fn bot_name(level: u8) -> String {
    format!("{} Bot", LEVEL_NAMES[level as usize])
}

/// A turn the worker may need to act on, from `bot_turns`.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct BotTurn {
    pub game_id: GameId,
    /// The turn to commit (`turns_played + 1`).
    pub turn: u32,
    pub side: Side,
    pub level: u8,
    pub board: Board,
    pub turn_started_at: Timestamp,
    pub turn_deadline: Timestamp,
    /// The bot already committed this turn; it waits for the player.
    pub committed: bool,
    /// The player is late beyond the grace period: the bot may claim the win.
    pub claimable: bool,
}

pub fn bot_teams(s: &Store) -> Vec<(u8, TeamId)> {
    s.meta().bot_teams.unwrap_or_default()
}

pub fn bot_team(s: &Store, level: u8) -> Option<Team> {
    bot_teams(s).into_iter().find(|(l, _)| *l == level).and_then(|(_, id)| s.team(id))
}

pub fn is_bot_key(s: &Store, p: &Principal) -> bool {
    *p != Principal::anonymous() && s.settings().bot_keys.unwrap_or_default().contains(p)
}

fn require_bot_key(s: &Store, p: &Principal) -> Res<()> {
    if is_bot_key(s, p) {
        Ok(())
    } else {
        Err("bot worker only".into())
    }
}

/// Makes the bot for `level` (its user and team), or updates the colour and
/// formation of the one that exists. Admin only (checked by the caller).
pub fn create_bot(s: &mut Store, now: Timestamp, level: u8, color: Option<u8>, formation: Option<u8>) -> Res<TeamView> {
    if level >= LEVELS {
        return Err("level must be 0 (Easy), 1 (Medium) or 2 (Hard)".into());
    }
    if color.is_some_and(|c| c >= crate::teams::TEAM_COLORS) || formation.is_some_and(|f| f >= FORMATIONS) {
        return Err("colour or formation out of range".into());
    }
    if let Some(mut t) = bot_team(s, level) {
        t.color = color.or(t.color);
        t.formation = formation.or(t.formation);
        let id = t.id;
        s.put_team(t);
        return Ok(team_view(s, id).expect("bot team exists"));
    }
    let name = clean_name(&bot_name(level))?;
    let key = name.to_lowercase();
    if s.team_names.contains_key(&key) {
        return Err(format!("a player's team is already called {name}; rename it first"));
    }
    let (user_id, team_id) = s.update_meta(|m| {
        let ids = (m.next_user_id, m.next_team_id);
        m.next_user_id += 1;
        m.next_team_id += 1;
        ids
    });
    s.put_user(User {
        id: user_id,
        created_at: now,
        home_chain: String::new(),
        identities: vec![],
        team_id: Some(team_id),
        verifications: vec![],
        session_ttl_secs: None,
        last_login_at: now,
        main_wallet: None,
        user_handle: None,
        backup_nudge_seen: None,
        is_bot: Some(true),
    });
    s.put_team(Team {
        id: team_id,
        owner: user_id,
        name: name.clone(),
        country: 0,
        rating: Rating::default().display(),
        created_at: now,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goals_for: 0,
        goals_against: 0,
        active_game: None,
        outgoing_request: None,
        glicko: None,
        rated_at: None,
        color,
        formation,
        month: None,
        bot_level: Some(level),
    });
    s.team_names.insert(key, team_id);
    s.update_meta(|m| m.bot_teams.get_or_insert_with(Vec::new).push((level, team_id)));
    s.emit(now, EventKind::TeamCreated { team_id, user_id, name });
    Ok(team_view(s, team_id).expect("bot team just created"))
}

/// The bots players can play against, Easy first.
pub fn list(s: &Store) -> Vec<TeamView> {
    if !s.settings().bots_enabled() {
        return Vec::new();
    }
    let mut v: Vec<(u8, TeamId)> = bot_teams(s);
    v.sort();
    v.into_iter().filter_map(|(_, id)| team_view(s, id)).collect()
}

/// Starts a game between the caller's team and the bot of `level`, right
/// away (no lobby, no start request). The player kicks off as team 1. Like
/// joining any game, it takes the team out of the queue and its lobbies.
pub fn play(s: &mut Store, caller: Principal, now: Timestamp, level: u8) -> Res<GameView> {
    let user = require_user(s, &caller, now)?;
    if !s.settings().bots_enabled() {
        return Err("bot games are switched off right now".into());
    }
    let mine = user.team_id.and_then(|id| s.team(id)).ok_or("create a team first")?;
    if let Some(g) = mine.active_game {
        return Err(format!("finish your current game first (game {g})"));
    }
    let bot = bot_team(s, level).ok_or("this bot level is not available")?;
    if let Some(r) = mine.outgoing_request {
        crate::lobby::close_request(s, now, r, "started a bot game");
    }
    let id = games::start_game(s, now, mine.id, bot.id, GameMode::Bot);
    let game = s.game(id).expect("game just started");
    Ok(games::view(&game, Some(user.id)))
}

/// The bot's side in a game, with the bot's user id and level.
fn bot_side(game: &Game) -> Option<(Side, UserId, u8)> {
    if let Some(l) = game.team1.bot_level {
        Some((Side::Team1, game.team1.user_id, l))
    } else {
        game.team2.bot_level.map(|l| (Side::Team2, game.team2.user_id, l))
    }
}

/// Every active bot game with the bot's turn: the worker commits when
/// `committed` is false and claims the win when `claimable`.
pub fn turns(s: &Store, caller: &Principal, now: Timestamp) -> Res<Vec<BotTurn>> {
    require_bot_key(s, caller)?;
    let grace = s.settings().bot_claim_grace_secs() * SECOND;
    Ok(s
        .active_games
        .keys()
        .filter_map(|id| s.game(id))
        .filter(|g| g.status == GameStatus::Active)
        .filter_map(|g| {
            let (side, _, level) = bot_side(&g)?;
            let (mine, theirs) = match side {
                Side::Team1 => (g.pending1.is_some(), g.pending2.is_some()),
                Side::Team2 => (g.pending2.is_some(), g.pending1.is_some()),
            };
            let deadline = games::deadline(&g);
            Some(BotTurn {
                game_id: g.id,
                turn: g.turns_played + 1,
                side,
                level,
                board: g.board.clone(),
                turn_started_at: g.turn_started_at,
                turn_deadline: deadline,
                committed: mine,
                claimable: mine && !theirs && now >= deadline + grace,
            })
        })
        .collect())
}

/// Commits the bot's moves in a bot game.
pub fn commit(s: &mut Store, caller: &Principal, game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    require_bot_key(s, caller)?;
    let game = s.game(game_id).ok_or("game not found")?;
    let (_, user_id, _) = bot_side(&game).ok_or("no bot plays in this game")?;
    games::commit_as(s, user_id, game_id, turn, moves)
}

/// Claims a timeout win for the bot from a player who stopped moving, once
/// the grace period after the deadline has passed.
pub fn claim(s: &mut Store, caller: &Principal, now: Timestamp, game_id: GameId) -> Res<GameView> {
    require_bot_key(s, caller)?;
    let game = s.game(game_id).ok_or("game not found")?;
    let (_, user_id, _) = bot_side(&game).ok_or("no bot plays in this game")?;
    let grace = s.settings().bot_claim_grace_secs();
    games::claim_as(s, user_id, now, game_id, grace)
}

/// The bot user of a game, for `resolve_pending`'s viewer after a bot commit.
pub fn bot_user(s: &Store, game_id: GameId) -> Option<UserId> {
    s.game(game_id).as_ref().and_then(bot_side).map(|(_, u, _)| u)
}
