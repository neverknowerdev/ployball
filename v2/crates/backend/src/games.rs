//! Games: hidden simultaneous moves, turn resolution, timeout claims and results.

use crate::auth::require_user;
use crate::ledger;
use crate::state::{Stored, Store};
use crate::types::*;
use candid::Principal;
use sha2::{Digest, Sha256};
use ployball_engine::pack::{pack_clashes, pack_moves, unpack_clashes, unpack_moves};
use ployball_engine::{new_game_board_for, rating, resolve_turn, validate_moves, Board, ClashSource, Move, ResolveOptions, Side, TurnOutcome, RULES_VERSION};

fn game_team(s: &Store, team_id: TeamId) -> GameTeam {
    let t = s.team(team_id).expect("team exists");
    let home_chain = s.user(t.owner).map(|u| u.home_chain).unwrap_or_default();
    GameTeam { team_id, user_id: t.owner, name: t.name, country: t.country, home_chain, rating_before: t.rating, rating_after: None, glicko2: Some(true), color: t.color, bot_level: t.bot_level }
}

pub fn start_game(s: &mut Store, now: Timestamp, team1: TeamId, team2: TeamId, mode: GameMode) -> GameId {
    let settings = s.settings();
    let formation_of = |t| s.team(t).and_then(|t| t.formation).unwrap_or(0);
    let (formation1, formation2) = (formation_of(team1), formation_of(team2));
    let id = s.update_meta(|m| {
        let id = m.next_game_id;
        m.next_game_id += 1;
        id
    });
    let game = Game {
        id,
        mode,
        team1: game_team(s, team1),
        team2: game_team(s, team2),
        status: GameStatus::Active,
        winner: None,
        score1: 0,
        score2: 0,
        turns_played: 0,
        max_turns: settings.max_turns,
        board: new_game_board_for(formation1, formation2),
        pending1: None,
        pending2: None,
        created_at: now,
        turn_started_at: now,
        move_timeout_secs: settings.move_timeout_secs,
        finished_at: None,
        version: 1,
        history_hash: vec![0; 32],
        rules_version: Some(RULES_VERSION),
        formation1: Some(formation1),
        formation2: Some(formation2),
        penalty_turns: Some(0),
    };
    for t in [team1, team2] {
        let mut team = s.team(t).expect("team exists");
        // A bot team plays any number of games at once.
        if team.bot_level.is_none() {
            team.active_game = Some(id);
        }
        s.put_team(team);
        s.queue.remove(&t);
        crate::lobbies::release_team(s, t);
        s.team_games.insert((t, id), ());
    }
    s.active_games.insert(id, ());
    s.put_game(game);
    s.emit(now, EventKind::GameStarted { game_id: id, team1, team2 });
    id
}

pub fn side_of(game: &Game, user_id: UserId) -> Option<Side> {
    if game.team1.user_id == user_id {
        Some(Side::Team1)
    } else if game.team2.user_id == user_id {
        Some(Side::Team2)
    } else {
        None
    }
}

pub fn deadline(game: &Game) -> Timestamp {
    game.turn_started_at + game.move_timeout_secs * SECOND
}

pub fn view(game: &Game, viewer: Option<UserId>) -> GameView {
    let my_side = viewer.and_then(|u| side_of(game, u));
    let my_pending = match my_side {
        Some(Side::Team1) => game.pending1.clone(),
        Some(Side::Team2) => game.pending2.clone(),
        None => None,
    };
    GameView {
        id: game.id,
        mode: game.mode,
        team1: game.team1.clone(),
        team2: game.team2.clone(),
        status: game.status,
        winner: game.winner,
        score1: game.score1,
        score2: game.score2,
        turns_played: game.turns_played,
        penalty_turns: game.penalty_turns.unwrap_or(0),
        max_turns: game.max_turns,
        board: game.board.clone(),
        committed1: game.pending1.is_some(),
        committed2: game.pending2.is_some(),
        my_side,
        my_pending,
        created_at: game.created_at,
        turn_started_at: game.turn_started_at,
        turn_deadline: deadline(game),
        finished_at: game.finished_at,
        version: game.version,
        rules_version: game.rules_version(),
        formation1: game.formations().0,
        formation2: game.formations().1,
    }
}

/// Per-turn seed from fresh `raw_rand` bytes fetched after both sides
/// committed, so nobody (not even a node) can know the rolls while moves can
/// still change. Stored with the turn so it can be replayed and checked.
pub fn turn_seed(randomness: &[u8], game_id: GameId, turn: u32) -> Vec<u8> {
    let mut h = Sha256::new();
    h.update(randomness);
    h.update(game_id.to_be_bytes());
    h.update(turn.to_be_bytes());
    h.finalize().to_vec()
}

/// Deterministic rolls 0..=99 from a seed; replaying with the same seed gives
/// the same clash results.
pub fn roller(seed: Vec<u8>) -> impl FnMut() -> u8 {
    let mut counter: u32 = 0;
    move || {
        let mut h = Sha256::new();
        h.update(&seed);
        h.update(counter.to_be_bytes());
        counter += 1;
        let d = h.finalize();
        (u32::from_be_bytes([d[0], d[1], d[2], d[3]]) % 100) as u8
    }
}

pub fn commit_moves(s: &mut Store, caller: Principal, now: Timestamp, game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    let user = require_user(s, &caller, now)?;
    commit_as(s, user.id, game_id, turn, moves)
}

/// Commits `user_id`'s moves for `turn`: a player through `commit_moves`,
/// a bot through `bots::commit`.
pub fn commit_as(s: &mut Store, user_id: UserId, game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    let mut game = s.game(game_id).ok_or("game not found")?;
    let side = side_of(&game, user_id).ok_or("you are not playing in this game")?;
    if game.status != GameStatus::Active {
        return Err("game is over".into());
    }
    // A late commit still counts: the game only ends on time when the
    // opponent claims it (`claim_timeout_win`).
    if turn != game.turns_played + 1 {
        return Err(format!("expected moves for turn {}, got {}", game.turns_played + 1, turn));
    }
    let slot = match side {
        Side::Team1 => &mut game.pending1,
        Side::Team2 => &mut game.pending2,
    };
    if slot.is_some() {
        return Err("you already committed this turn".into());
    }
    validate_moves(&game.board, side, &moves).map_err(|e| e.to_string())?;
    *slot = Some(moves);
    game.version += 1;

    s.put_game(game.clone());
    // When this was the second commit, the caller (`lib.rs`) fetches fresh
    // randomness and then calls `resolve_pending`.
    Ok(CommitResult { resolved: false, game: view(&game, Some(user_id)) })
}

/// True when both sides committed `turn` and it waits for its randomness.
pub fn awaiting_resolution(game: &Game, turn: u32) -> bool {
    game.status == GameStatus::Active && game.turns_played + 1 == turn && game.pending1.is_some() && game.pending2.is_some()
}

/// Games whose current turn has both commits but no result yet, e.g. because
/// the `raw_rand` call after the second commit failed. The timer retries them.
pub fn games_awaiting_resolution(s: &Store) -> Vec<(GameId, u32)> {
    s.active_games
        .keys()
        .filter_map(|id| s.game(id))
        .filter(|g| awaiting_resolution(g, g.turns_played + 1))
        .map(|g| (g.id, g.turns_played + 1))
        .collect()
}

/// Resolves `turn` with randomness fetched after both commits. Does nothing
/// when the turn was already resolved or the game ended in the meantime
/// (a surrender while `raw_rand` was in flight), so a retry can't apply twice.
pub fn resolve_pending(s: &mut Store, viewer: Option<UserId>, now: Timestamp, game_id: GameId, turn: u32, randomness: &[u8]) -> Res<CommitResult> {
    let mut game = s.game(game_id).ok_or("game not found")?;
    let resolved = awaiting_resolution(&game, turn);
    if resolved {
        resolve(s, &mut game, now, randomness);
        s.put_game(game.clone());
    }
    Ok(CommitResult { resolved, game: view(&game, viewer) })
}

fn resolve(s: &mut Store, game: &mut Game, now: Timestamp, randomness: &[u8]) {
    let turn = game.turns_played + 1;
    let m1 = game.pending1.take().unwrap_or_default();
    let m2 = game.pending2.take().unwrap_or_default();
    let seed = turn_seed(randomness, game.id, turn);
    let mut roll = roller(seed.clone());
    let (formation1, formation2) = game.formations();
    let outcome = resolve_turn(&game.board, &m1, &m2, ResolveOptions { clashes: ClashSource::Roll(&mut roll), collect_frames: false, formation1, formation2 });

    match outcome.goal {
        Some(Side::Team1) => game.score1 += 1,
        Some(Side::Team2) => game.score2 += 1,
        None => {}
    }
    if outcome.goal.is_some() {
        s.update_meta(|m| m.total_goals += 1);
    }
    let record = StoredTurn {
        turn,
        moves1: pack_moves(&m1),
        moves2: pack_moves(&m2),
        seed,
        clashes: pack_clashes(&outcome.clashes),
        goal: outcome.goal,
        resolved_at: now,
        kind: Some(TurnKind::pack(turn_kind(&outcome), turn_reset(&outcome))),
    };
    chain_history_hash(game, &record);
    s.turns.insert((game.id, turn), Stored(record));

    if outcome.was_penalty {
        game.penalty_turns = Some(game.penalty_turns.unwrap_or(0) + 1);
    }
    game.board = outcome.board;
    game.turns_played = turn;
    game.turn_started_at = now;
    game.version += 1;
    s.emit(now, EventKind::TurnResolved { game_id: game.id, turn, score1: game.score1, score2: game.score2 });

    // A foul on the last turn still gets its penalty kick (the board then
    // waits for it), and penalty kicks don't count toward the limit.
    if game.normal_turns() >= game.max_turns && game.board.penalty.is_none() {
        finish(s, game, now, GameStatus::Finished, None);
    }
}

/// Extends the game's sha256 history chain with the encoded turn.
fn chain_history_hash(game: &mut Game, record: &StoredTurn) {
    let mut h = Sha256::new();
    h.update(&game.history_hash);
    h.update(candid::encode_one(record).expect("encode turn"));
    game.history_hash = h.finalize().to_vec();
}

/// Lets a player who moved in time claim a technical 3:0 win once the turn
/// deadline passes and the opponent still hasn't moved. Claiming is optional:
/// until someone claims, the late side may still move and the game goes on.
/// Nothing ends a game on time by itself, even when neither side moves.
pub fn claim_timeout_win(s: &mut Store, caller: Principal, now: Timestamp, game_id: GameId) -> Res<GameView> {
    let user = require_user(s, &caller, now)?;
    claim_as(s, user.id, now, game_id, 0)
}

/// `claim_timeout_win` for `user_id`, allowed `grace_secs` after the deadline.
pub fn claim_as(s: &mut Store, user_id: UserId, now: Timestamp, game_id: GameId, grace_secs: u64) -> Res<GameView> {
    let mut game = s.game(game_id).ok_or("game not found")?;
    let side = side_of(&game, user_id).ok_or("you are not playing in this game")?;
    if game.status != GameStatus::Active {
        return Err("game is over".into());
    }
    let (mine, theirs) = match side {
        Side::Team1 => (game.pending1.is_some(), game.pending2.is_some()),
        Side::Team2 => (game.pending2.is_some(), game.pending1.is_some()),
    };
    if !mine {
        return Err("make your move first: only a player who moved in time can claim the win".into());
    }
    if theirs {
        return Err("your opponent has moved".into());
    }
    let due = deadline(&game) + grace_secs * SECOND;
    if now < due {
        return Err(format!("your opponent still has {}s to move", (due - now).div_ceil(SECOND)));
    }
    finish(s, &mut game, now, GameStatus::FinishedByTimeout, Some(side));
    s.put_game(game.clone());
    Ok(view(&game, Some(user_id)))
}

/// Rated games between the same two teams in a rolling 24 hours; later ones
/// still count in history and stats but leave ratings alone, so farming a
/// second account pays little.
pub const RATED_GAMES_PER_PAIR_PER_DAY: usize = 3;

/// How many games between `a` and `b` finished since `since` and were rated.
fn recent_rated_games(s: &Store, a: TeamId, b: TeamId, since: Timestamp) -> usize {
    // A team plays one game at a time, so each game started after the
    // previous one finished. Walking back from the newest, once a game
    // started before `since`, every older one finished before it: stop
    // there. This covers the whole window however many (unrated) games it
    // holds, so padding it with instant surrenders can't hide rated ones.
    let mut count = 0;
    for entry in s.team_games.range((a, 0)..=(a, u64::MAX)).rev() {
        let Some(g) = s.game(entry.key().1) else { continue };
        let in_window = g.finished_at.is_some_and(|f| f >= since);
        if in_window && g.team1.rating_after.is_some() && (g.team1.team_id == b || g.team2.team_id == b) {
            count += 1;
        }
        if g.created_at < since {
            break;
        }
    }
    count
}

/// Whether a game that ended with `status` changes ratings.
fn is_rated(s: &Store, game: &Game, now: Timestamp, status: GameStatus) -> bool {
    let rated_status = match status {
        GameStatus::Finished | GameStatus::FinishedByTimeout => true,
        // Conceding before a single turn is played is a free exit
        // (accidental match); after that it is a loss like any other.
        GameStatus::Surrendered => game.turns_played > 0,
        GameStatus::Abandoned | GameStatus::Active => false,
    };
    let vs_bot = is_bot_game(game);
    if vs_bot && !s.settings().bot_games_rated() {
        return false;
    }
    let since = now.saturating_sub(DAY_SECS * SECOND);
    // Walk the player's history, not the bot's: a bot plays many games at
    // once, which the walk's early stop does not expect.
    let (a, b) = if game.team1.bot_level.is_some() { (game.team2.team_id, game.team1.team_id) } else { (game.team1.team_id, game.team2.team_id) };
    rated_status && recent_rated_games(s, a, b, since) < RATED_GAMES_PER_PAIR_PER_DAY
}

/// A game with a bot on either side.
pub fn is_bot_game(game: &Game) -> bool {
    game.team1.bot_level.is_some() || game.team2.bot_level.is_some()
}

fn apply_ratings(game: &mut Game, t1: &mut Team, t2: &mut Team, now: Timestamp) {
    let (r1, r2) = rating::rate_game(t1.rating_at(now), t2.rating_at(now), game.score1, game.score2);
    for (t, r, side) in [(&mut *t1, r1, Side::Team1), (&mut *t2, r2, Side::Team2)] {
        let outcome = match game.winner {
            None => Outcome::Draw,
            Some(w) if w == side => Outcome::Win,
            Some(_) => Outcome::Loss,
        };
        // Settled as of now: a long break can make a settled rating provisional again.
        let settled = t.glicko.is_some() && !t.rating_at(now).is_provisional();
        crate::teams::record_month(t, now, outcome, settled, t.rating, r.display());
        t.glicko = Some(r);
        t.rated_at = Some(now);
        t.rating = r.display();
    }
    game.team1.rating_after = Some(t1.rating);
    game.team2.rating_after = Some(t2.rating);
}

/// `technical_winner` is the side awarded a 3:0 for a timeout or surrender.
fn finish(s: &mut Store, game: &mut Game, now: Timestamp, status: GameStatus, technical_winner: Option<Side>) {
    let mut t1 = s.team(game.team1.team_id).expect("team exists");
    let mut t2 = s.team(game.team2.team_id).expect("team exists");
    let rated = is_rated(s, game, now, status);

    match status {
        GameStatus::Finished => {
            game.winner = match game.score1.cmp(&game.score2) {
                core::cmp::Ordering::Greater => Some(Side::Team1),
                core::cmp::Ordering::Less => Some(Side::Team2),
                core::cmp::Ordering::Equal => None,
            };
            t1.goals_for += game.score1 as u64;
            t1.goals_against += game.score2 as u64;
            t2.goals_for += game.score2 as u64;
            t2.goals_against += game.score1 as u64;
        }
        GameStatus::FinishedByTimeout | GameStatus::Surrendered => {
            // Technical 3:0, rated as a plain win/loss.
            let winner = technical_winner.unwrap_or(Side::Team1);
            game.winner = Some(winner);
            (game.score1, game.score2) = if winner == Side::Team1 { (3, 0) } else { (0, 3) };
        }
        GameStatus::Abandoned | GameStatus::Active => {
            game.winner = None;
        }
    }
    if rated {
        apply_ratings(game, &mut t1, &mut t2, now);
    }
    if status != GameStatus::Abandoned {
        t1.games += 1;
        t2.games += 1;
        match game.winner {
            Some(Side::Team1) => {
                t1.wins += 1;
                t2.losses += 1;
            }
            Some(Side::Team2) => {
                t2.wins += 1;
                t1.losses += 1;
            }
            None => {
                t1.draws += 1;
                t2.draws += 1;
            }
        }
    }
    t1.active_game = None;
    t2.active_game = None;
    s.put_team(t1);
    s.put_team(t2);

    game.pending1 = None;
    game.pending2 = None;
    game.status = status;
    game.finished_at = Some(now);
    game.version += 1;
    s.active_games.remove(&game.id);
    s.emit(now, EventKind::GameFinished { game_id: game.id, status, score1: game.score1, score2: game.score2, winner: game.winner });
    if status != GameStatus::Abandoned {
        ledger::enqueue_game(s, game, now);
    }
}

/// Lets a player concede: a technical 0:3 loss, rated once a turn was played.
pub fn surrender(s: &mut Store, caller: Principal, now: Timestamp, game_id: GameId) -> Res<GameView> {
    let user = require_user(s, &caller, now)?;
    let mut game = s.game(game_id).ok_or("game not found")?;
    let side = side_of(&game, user.id).ok_or("you are not playing in this game")?;
    if game.status != GameStatus::Active {
        return Err("game is over".into());
    }
    finish(s, &mut game, now, GameStatus::Surrendered, Some(side.other()));
    s.put_game(game.clone());
    Ok(view(&game, Some(user.id)))
}

/// Resolved turns `from_turn..` (at most `limit`, capped at 50) with the
/// moves' `from` cells restored. The `from` cells come from replaying the game
/// from its kick-off (no frames), which is cheap and free in a query.
pub fn turns(s: &Store, game_id: GameId, from_turn: u32, limit: u32) -> Vec<TurnView> {
    let Some(game) = s.game(game_id) else { return Vec::new() };
    let from_turn = from_turn.max(1);
    let limit = limit.min(50) as usize;
    let (formation1, formation2) = game.formations();
    let mut board = new_game_board_for(formation1, formation2);
    let mut out = Vec::new();
    for entry in s.turns.range((game_id, 1)..=(game_id, u32::MAX)) {
        let t = entry.value().0;
        let Some(view) = replay_turn(&mut board, &t, formation1, formation2) else { break };
        if t.turn >= from_turn {
            out.push(view);
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

/// Replays one stored turn on `board`, which becomes the board after it.
/// `None` when the stored blobs can't be read.
fn replay_turn(board: &mut Board, t: &StoredTurn, formation1: u8, formation2: u8) -> Option<TurnView> {
    let team1_moves = unpack_moves(&t.moves1, board, Side::Team1).ok()?;
    let team2_moves = unpack_moves(&t.moves2, board, Side::Team2).ok()?;
    let clashes = unpack_clashes(&t.clashes).ok()?;
    let outcome = resolve_turn(board, &team1_moves, &team2_moves, ResolveOptions { clashes: ClashSource::Replay(&clashes), collect_frames: false, formation1, formation2 });
    let (kind, reset) = match t.kind {
        Some(b) => TurnKind::unpack(b),
        None => (turn_kind(&outcome), turn_reset(&outcome)),
    };
    let foul = outcome.foul;
    *board = outcome.board;
    Some(TurnView { turn: t.turn, team1_moves, team2_moves, seed: t.seed.clone(), clashes: clashes.into_iter().map(Into::into).collect(), goal: t.goal, resolved_at: t.resolved_at, foul, kind, reset })
}

fn turn_kind(outcome: &TurnOutcome) -> TurnKind {
    if outcome.was_penalty {
        TurnKind::Penalty
    } else {
        TurnKind::Normal
    }
}

fn turn_reset(outcome: &TurnOutcome) -> Option<Reset> {
    if outcome.goal.is_some() {
        Some(Reset::Kickoff)
    } else if outcome.foul.is_some() {
        Some(Reset::PenaltyPositions)
    } else {
        None
    }
}

/// Drops the legacy turn records (frames and rolls, MemoryId 10). Their
/// history is not converted: the owner accepted losing it. Idempotent.
pub fn clear_legacy_turns(s: &mut Store) {
    if !s.legacy_turns.is_empty() {
        s.legacy_turns.clear_new();
    }
}

pub fn summary(g: &Game) -> GameSummary {
    GameSummary {
        id: g.id,
        team1: g.team1.clone(),
        team2: g.team2.clone(),
        status: g.status,
        winner: g.winner,
        score1: g.score1,
        score2: g.score2,
        created_at: g.created_at,
        finished_at: g.finished_at,
    }
}

pub fn team_games(s: &Store, team_id: TeamId, limit: u32) -> Vec<GameSummary> {
    s.team_games
        .range((team_id, 0)..=(team_id, u64::MAX))
        .map(|e| e.key().1)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .take(limit.min(50) as usize)
        .filter_map(|id| s.game(id).map(|g| summary(&g)))
        .collect()
}

/// Games in progress whose last turn resolved within `live_stale_secs`,
/// most recently moved first. A quiet game drops off this list but is not
/// touched: it comes back as soon as a turn resolves.
pub fn live_games(s: &Store, now: Timestamp, limit: u32) -> Vec<LiveGame> {
    let stale = s.settings().live_stale_secs() * SECOND;
    let mut games: Vec<Game> = s
        .active_games
        .keys()
        .filter_map(|id| s.game(id))
        .filter(|g| g.status == GameStatus::Active && g.turn_started_at + stale > now && !is_bot_game(g))
        .collect();
    games.sort_by(|a, b| b.turn_started_at.cmp(&a.turn_started_at).then(b.id.cmp(&a.id)));
    games
        .into_iter()
        .take(limit.min(50) as usize)
        .filter_map(|g| {
            let goals = s
                .turns
                .range((g.id, 1)..=(g.id, u32::MAX))
                .filter_map(|e| e.value().0.goal.map(|side| GoalMark { turn: e.key().1, side }))
                .collect();
            Some(LiveGame {
                id: g.id,
                team1: crate::teams::team_view(s, g.team1.team_id)?,
                team2: crate::teams::team_view(s, g.team2.team_id)?,
                score1: g.score1,
                score2: g.score2,
                turns_played: g.turns_played,
                max_turns: g.max_turns,
                created_at: g.created_at,
                last_move_at: g.turn_started_at,
                goals,
            })
        })
        .collect()
}

pub fn recent_games(s: &Store, limit: u32) -> Vec<GameSummary> {
    s.games.iter().rev().take(limit.min(50) as usize).map(|e| summary(&e.value().0)).collect()
}
