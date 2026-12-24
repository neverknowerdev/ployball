//! Bot opponents: admin setup, starting a game, the worker's endpoints, many
//! games at once, ratings and hiding bots from boards and search.

use super::*;
use crate::bots;
use ployball_bot::{choose_moves, turn_seed, Level};

fn worker() -> Principal {
    Principal::self_authenticating([42, 42, 42])
}

/// Bots of every level, with the worker's key registered.
fn setup_bots() -> Vec<TeamView> {
    state::with_mut(|s| {
        let mut v = s.settings();
        v.bot_keys = Some(vec![worker()]);
        s.settings.set(state::Stored(v));
        (0..bots::LEVELS).map(|l| bots::create_bot(s, T0, l, Some(l), Some(l)).unwrap()).collect()
    })
}

fn user_id(w: &Wallet, now: u64) -> UserId {
    state::with(|s| auth::require_user(s, &w.session, now)).unwrap().id
}

/// What the `bot_commit_moves` endpoint does: commit, then resolve after the
/// second commit with fixed "fresh" randomness.
fn bot_commit(now: u64, game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    state::with_mut(|s| {
        let r = bots::commit(s, &worker(), game_id, turn, moves)?;
        if r.game.committed1 && r.game.committed2 {
            return games::resolve_pending(s, None, now, game_id, turn, &[turn as u8 ^ 0x5a; 32]);
        }
        Ok(r)
    })
}

/// One worker pass: the bot moves in every game waiting for it.
fn worker_pass(now: u64) -> usize {
    let turns = state::with(|s| bots::turns(s, &worker(), now)).unwrap();
    let mut moved = 0;
    for t in turns.into_iter().filter(|t| !t.committed) {
        let level = Level::from_index(t.level).unwrap();
        let moves = choose_moves(&t.board, t.side, level, turn_seed(t.game_id, t.turn, t.side));
        bot_commit(now, t.game_id, t.turn, moves).unwrap();
        moved += 1;
    }
    moved
}

#[test]
fn admin_creates_one_bot_per_level_and_it_cannot_sign_in() {
    let bots_made = setup_bots();
    assert_eq!(bots_made.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), ["Easy Bot", "Medium Bot", "Hard Bot"]);
    assert_eq!(bots_made.iter().map(|t| t.bot_level).collect::<Vec<_>>(), [Some(0), Some(1), Some(2)]);
    let listed = state::with(bots::list);
    assert_eq!(listed, bots_made);
    // Again: the same team, only the kit changes; no second bot.
    let again = state::with_mut(|s| bots::create_bot(s, T0, 2, Some(5), None)).unwrap();
    assert_eq!((again.id, again.color, again.formation), (bots_made[2].id, Some(5), Some(2)));
    assert_eq!(state::with(bots::list).len(), 3);
    // The bot user has no sign-in identity and its name is reserved.
    let user = state::with(|s| s.user(s.team(again.id).unwrap().owner)).unwrap();
    assert_eq!((user.is_bot, user.identities.len()), (Some(true), 0));
    let w = Wallet::new(7);
    w.sign_in(8453, T0);
    assert!(state::with_mut(|s| teams::create_team(s, w.session, T0, "hard bot".into(), 1, None, None)).is_err());
    assert!(state::with_mut(|s| bots::create_bot(s, T0, 3, None, None)).is_err());
}

#[test]
fn only_the_worker_key_may_play_for_a_bot() {
    setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    let g = state::with_mut(|s| bots::play(s, a.session, T0, 0)).unwrap();
    // A player's session, or an unknown key, can't use the bot endpoints.
    for p in [a.session, Principal::self_authenticating([1, 1]), Principal::anonymous()] {
        assert!(state::with(|s| bots::turns(s, &p, T0)).is_err());
        assert!(state::with_mut(|s| bots::commit(s, &p, g.id, 1, vec![])).is_err());
        assert!(state::with_mut(|s| bots::claim(s, &p, T0, g.id)).is_err());
    }
    // The worker can't play a game with no bot in it.
    let c = Wallet::new(11);
    let d = Wallet::new(13);
    c.sign_in(8453, T0);
    d.sign_in(8453, T0);
    state::with_mut(|s| teams::create_team(s, c.session, T0, "Green Owls".into(), 1, None, None)).unwrap();
    let td = state::with_mut(|s| teams::create_team(s, d.session, T0, "Grey Wolves".into(), 1, None, None)).unwrap();
    let req = state::with_mut(|s| lobby::create_request(s, c.session, T0, td.id)).unwrap();
    let human_game = state::with_mut(|s| lobby::accept_request(s, d.session, T0, req.id)).unwrap();
    assert!(state::with_mut(|s| bots::commit(s, &worker(), human_game, 1, vec![])).is_err());
    assert!(state::with(|s| bots::turns(s, &worker(), T0)).unwrap().iter().all(|t| t.game_id != human_game));
}

#[test]
fn a_full_game_against_each_level_finishes_and_is_rated() {
    let bots_made = setup_bots();
    let (a, _b, ta, _tb) = setup_two_teams();
    for level in 0..bots::LEVELS {
        let mut now = T0 + level as u64 * 3_600 * SECOND;
        let g = state::with_mut(|s| bots::play(s, a.session, now, level)).unwrap();
        assert_eq!((g.mode, g.my_side, g.team2.bot_level, g.team2.team_id), (GameMode::Bot, Some(Side::Team1), Some(level), bots_made[level as usize].id));
        assert_eq!(g.formation2, level, "the bot plays its own formation");
        // A second game for the player is refused while this one runs.
        assert!(state::with_mut(|s| bots::play(s, a.session, now, level)).is_err());
        let me = user_id(&a, now);
        let mut turn = 1;
        loop {
            now += 3 * SECOND;
            // The bot moves first, then the player (Easy moves) resolves the turn.
            assert_eq!(worker_pass(now), 1);
            let view = state::with(|s| games::view(&s.game(g.id).unwrap(), Some(me)));
            let moves = choose_moves(&view.board, Side::Team1, Level::Easy, turn as u64 * 31 + 7);
            let r = state::with_mut(|s| commit(s, a.session, now, g.id, turn, moves)).unwrap();
            assert!(r.resolved, "turn {turn} resolved on the player's commit");
            if r.game.status != GameStatus::Active {
                break;
            }
            turn += 1;
            assert!(turn < 80, "game did not end");
        }
        let game = state::with(|s| s.game(g.id)).unwrap();
        assert_eq!(game.status, GameStatus::Finished);
        assert!(game.team1.rating_after.is_some() && game.team2.rating_after.is_some(), "bot games are rated by default");
        // The bot's team is free of games; the player's too.
        assert_eq!(state::with(|s| s.team(ta)).unwrap().active_game, None);
        assert_eq!(state::with(|s| s.team(bots_made[level as usize].id)).unwrap().games, 1);
    }
}

#[test]
fn one_bot_plays_many_players_at_once() {
    let bots_made = setup_bots();
    let mut players = Vec::new();
    for i in 0..4u8 {
        let w = Wallet::new(20 + i);
        w.sign_in(8453, T0);
        state::with_mut(|s| teams::create_team(s, w.session, T0, format!("Club {i}"), 1, None, None)).unwrap();
        let g = state::with_mut(|s| bots::play(s, w.session, T0, 1)).unwrap();
        players.push((w, g.id));
    }
    assert_eq!(state::with(|s| s.team(bots_made[1].id)).unwrap().active_game, None);
    let turns = state::with(|s| bots::turns(s, &worker(), T0)).unwrap();
    assert_eq!(turns.len(), 4);
    assert!(turns.iter().all(|t| t.turn == 1 && !t.committed && t.side == Side::Team2 && t.level == 1));
    assert_eq!(worker_pass(T0 + SECOND), 4);
    // Committed: nothing more to do until the players move.
    assert_eq!(worker_pass(T0 + 2 * SECOND), 0);
    for (w, g) in &players {
        state::with_mut(|s| commit(s, w.session, T0 + 3 * SECOND, *g, 1, vec![])).unwrap();
    }
    let turns = state::with(|s| bots::turns(s, &worker(), T0 + 4 * SECOND)).unwrap();
    assert!(turns.iter().all(|t| t.turn == 2 && !t.committed));
    // A player surrenders: that game drops off the worker's list.
    state::with_mut(|s| games::surrender(s, players[0].0.session, T0 + 5 * SECOND, players[0].1)).unwrap();
    assert_eq!(state::with(|s| bots::turns(s, &worker(), T0 + 6 * SECOND)).unwrap().len(), 3);
}

#[test]
fn the_bot_claims_the_win_only_after_the_grace_period() {
    setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    let g = state::with_mut(|s| bots::play(s, a.session, T0, 0)).unwrap();
    worker_pass(T0 + SECOND);
    let deadline = T0 + 60 * SECOND;
    let grace = DEFAULT_BOT_CLAIM_GRACE_SECS * SECOND;
    let t = |now| state::with(|s| bots::turns(s, &worker(), now)).unwrap()[0].clone();
    assert!(!t(deadline + SECOND).claimable);
    assert!(state::with_mut(|s| bots::claim(s, &worker(), deadline + SECOND, g.id)).is_err());
    assert!(t(deadline + grace).claimable);
    let v = state::with_mut(|s| bots::claim(s, &worker(), deadline + grace, g.id)).unwrap();
    assert_eq!((v.status, v.score1, v.score2), (GameStatus::FinishedByTimeout, 0, 3));
    // The player can start a new game straight away.
    assert!(state::with_mut(|s| bots::play(s, a.session, deadline + grace + SECOND, 2)).is_ok());
}

#[test]
fn a_late_bot_can_be_claimed_by_the_player() {
    setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    let g = state::with_mut(|s| bots::play(s, a.session, T0, 2)).unwrap();
    state::with_mut(|s| commit(s, a.session, T0 + SECOND, g.id, 1, vec![])).unwrap();
    let v = state::with_mut(|s| games::claim_timeout_win(s, a.session, T0 + 61 * SECOND, g.id)).unwrap();
    assert_eq!((v.status, v.winner), (GameStatus::FinishedByTimeout, Some(Side::Team1)));
}

#[test]
fn bots_stay_off_boards_search_live_games_and_counts() {
    let bots_made = setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    let g = state::with_mut(|s| bots::play(s, a.session, T0, 0)).unwrap();
    worker_pass(T0 + SECOND);
    state::with_mut(|s| commit(s, a.session, T0 + 2 * SECOND, g.id, 1, vec![])).unwrap();
    let is_bot = |id: TeamId| bots_made.iter().any(|b| b.id == id);
    let board = state::with(|s| teams::leaderboard(s, T0, BoardFilter::default(), 0, 100));
    assert_eq!(board.total, 2);
    assert!(board.entries.iter().all(|e| !is_bot(e.team.id)));
    assert_eq!(state::with(|s| teams::rank(s, T0, BoardFilter::default(), bots_made[0].id)), None);
    assert!(state::with(|s| teams::search(s, "bot", 10)).is_empty());
    assert!(state::with(|s| teams::search(s, "", 10)).iter().all(|t| !is_bot(t.id)));
    assert!(state::with(|s| games::live_games(s, T0 + 3 * SECOND, 10)).is_empty());
    let stats = state::with(crate::stats::global);
    assert_eq!((stats.users, stats.teams), (2, 2));
    assert!(stats.teams_by_chain.iter().all(|(c, _)| !c.is_empty()));
}

#[test]
fn bots_cannot_be_invited() {
    let bots_made = setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    assert!(state::with_mut(|s| lobby::create_request(s, a.session, T0, bots_made[0].id)).is_err());
    let opts = LobbyOpts { public: false, min_rating: None, max_rating: None, invited_team: Some(bots_made[1].id) };
    assert!(state::with_mut(|s| lobbies::create(s, a.session, T0, opts, &[7u8; 32])).is_err());
}

#[test]
fn playing_a_bot_closes_the_players_lobby_queue_and_request() {
    setup_bots();
    let (a, _b, ta, tb) = setup_two_teams();
    let opts = LobbyOpts { public: true, min_rating: None, max_rating: None, invited_team: None };
    let l = state::with_mut(|s| lobbies::create(s, a.session, T0, opts, &[7u8; 32])).unwrap();
    state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    state::with_mut(|s| bots::play(s, a.session, T0 + SECOND, 1)).unwrap();
    assert_ne!(state::with(|s| lobbies::get(s, &l.code, T0 + 2 * SECOND)).map(|v| v.status), Some(LobbyStatus::Open));
    assert_eq!(state::with(|s| s.team(ta)).unwrap().outgoing_request, None);
}

#[test]
fn bot_settings_switch_off_games_and_ratings() {
    setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    state::with_mut(|s| {
        let mut v = s.settings();
        v.bots_enabled = Some(false);
        s.settings.set(state::Stored(v));
    });
    assert!(state::with(bots::list).is_empty());
    assert!(state::with_mut(|s| bots::play(s, a.session, T0, 0)).is_err());
    state::with_mut(|s| {
        let mut v = s.settings();
        v.bots_enabled = None;
        v.bot_games_rated = Some(false);
        s.settings.set(state::Stored(v));
    });
    let g = state::with_mut(|s| bots::play(s, a.session, T0, 0)).unwrap();
    worker_pass(T0 + SECOND);
    state::with_mut(|s| commit(s, a.session, T0 + 2 * SECOND, g.id, 1, vec![])).unwrap();
    state::with_mut(|s| games::surrender(s, a.session, T0 + 3 * SECOND, g.id)).unwrap();
    let game = state::with(|s| s.game(g.id)).unwrap();
    assert_eq!((game.status, game.team1.rating_after), (GameStatus::Surrendered, None));
}

#[test]
fn at_most_three_rated_bot_games_a_day_per_level() {
    setup_bots();
    let (a, _b, _ta, _tb) = setup_two_teams();
    let mut rated = Vec::new();
    for i in 0..4u64 {
        let now = T0 + i * 600 * SECOND;
        let g = state::with_mut(|s| bots::play(s, a.session, now, 0)).unwrap();
        worker_pass(now + SECOND);
        state::with_mut(|s| commit(s, a.session, now + 2 * SECOND, g.id, 1, vec![])).unwrap();
        state::with_mut(|s| games::surrender(s, a.session, now + 3 * SECOND, g.id)).unwrap();
        rated.push(state::with(|s| s.game(g.id)).unwrap().team1.rating_after.is_some());
    }
    assert_eq!(rated, [true, true, true, false]);
}
