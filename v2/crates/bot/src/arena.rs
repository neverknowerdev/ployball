//! Bot-vs-bot games, used by the tests and the `arena` example to check that
//! every move is legal and to measure how the levels compare.

use crate::{choose_moves, rng::Rng, Level};
use ployball_engine::*;

/// Normal turns in a game, as the canister's default `max_turns`.
pub const TURNS: u32 = 45;

#[derive(Clone, Copy, Debug, Default)]
pub struct GameResult {
    pub score1: u32,
    pub score2: u32,
    pub penalties: u32,
}

/// Plays one game, `a` as team 1 and `b` as team 2. Panics if a level makes
/// an illegal move: that is the bug the arena exists to catch.
pub fn play(a: Level, b: Level, seed: u64, formation1: u8, formation2: u8) -> GameResult {
    let mut board = new_game_board_for(formation1, formation2);
    let mut dice = Rng::new(seed ^ 0xD1CE);
    let mut r = GameResult::default();
    let mut normal = 0;
    let mut turn = 0u32;
    while normal < TURNS {
        turn += 1;
        let m1 = choose_moves(&board, Side::Team1, a, crate::turn_seed(seed, turn, Side::Team1));
        let m2 = choose_moves(&board, Side::Team2, b, crate::turn_seed(seed, turn, Side::Team2));
        if let Err(e) = validate_moves(&board, Side::Team1, &m1) {
            panic!("{a:?} (team 1) made an illegal move on turn {turn}: {e}\nboard: {board:?}\nmoves: {m1:?}");
        }
        if let Err(e) = validate_moves(&board, Side::Team2, &m2) {
            panic!("{b:?} (team 2) made an illegal move on turn {turn}: {e}\nboard: {board:?}\nmoves: {m2:?}");
        }
        let mut roll = || dice.roll();
        let o = resolve_turn(&board, &m1, &m2, ResolveOptions { clashes: ClashSource::Roll(&mut roll), collect_frames: false, formation1, formation2 });
        if o.was_penalty {
            r.penalties += 1;
        } else {
            normal += 1;
        }
        match o.goal {
            Some(Side::Team1) => r.score1 += 1,
            Some(Side::Team2) => r.score2 += 1,
            None => {}
        }
        board = o.board;
    }
    r
}

/// Win, draw and loss counts for `a` against `b` over `games` games, sides
/// and formations alternating.
#[derive(Clone, Copy, Debug, Default)]
pub struct Matchup {
    pub wins: u32,
    pub draws: u32,
    pub losses: u32,
    pub goals_for: u32,
    pub goals_against: u32,
}

impl Matchup {
    /// Points share for `a`: a win is 1, a draw 0.5.
    pub fn share(&self) -> f64 {
        let n = (self.wins + self.draws + self.losses).max(1) as f64;
        (self.wins as f64 + self.draws as f64 * 0.5) / n
    }
}

pub fn matchup(a: Level, b: Level, games: u32, seed: u64) -> Matchup {
    let mut m = Matchup::default();
    for g in 0..games {
        let s = seed.wrapping_add(g as u64 * 7919);
        let f = (g / 2 % FORMATIONS as u32) as u8;
        let fo = ((g / 2 + 1) % FORMATIONS as u32) as u8;
        let (us, them) = if g % 2 == 0 {
            let r = play(a, b, s, f, fo);
            (r.score1, r.score2)
        } else {
            let r = play(b, a, s, fo, f);
            (r.score2, r.score1)
        };
        m.goals_for += us;
        m.goals_against += them;
        if us > them {
            m.wins += 1
        } else if us == them {
            m.draws += 1
        } else {
            m.losses += 1
        }
    }
    m
}
