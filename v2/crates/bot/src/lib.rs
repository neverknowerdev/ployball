//! PloyBall bot opponent.
//!
//! [`choose_moves`] picks one team's moves for a turn at one of three levels.
//! Each level builds on the one below it:
//!
//! - **Easy**: simple habits (shoot when the goal is in reach, pass forward,
//!   otherwise carry the ball; the two nearest players chase it). About a
//!   third of its players stand still each turn and it often takes a random
//!   option, which leaves gaps a new player can use. A port of the practice
//!   page's Rookie Bot.
//! - **Medium**: every player gets an intent from a tactic (an ordered rule
//!   list, the "press" tactic by default), and a decoder turns each intent
//!   into its best legal move. No idle players.
//! - **Hard**: builds candidate plans from several tactics plus small
//!   changes to them, plays every plan against sampled replies with the real
//!   engine, and picks the plan with the best average result.
//!
//! The bot only reads the board, so it never sees the opponent's plan. Every
//! plan it returns passes `validate_moves`. The same seed gives the same
//! moves, so any decision can be replayed in a test.

pub mod arena;
mod easy;
mod eval;
mod hard;
mod rng;
pub mod tactic;
mod util;

use ployball_engine::{validate_moves, Board, Move, Side};
use serde::{Deserialize, Serialize};

pub use rng::Rng;
pub use tactic::Tactic;

/// How strong the bot plays.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Level {
    Easy,
    Medium,
    Hard,
}

impl Level {
    pub const ALL: [Level; 3] = [Level::Easy, Level::Medium, Level::Hard];

    /// `0` Easy, `1` Medium, `2` Hard; anything else is `None`.
    pub fn from_index(i: u8) -> Option<Level> {
        Level::ALL.get(i as usize).copied()
    }

    pub fn index(self) -> u8 {
        self as u8
    }

    pub fn name(self) -> &'static str {
        match self {
            Level::Easy => "Easy",
            Level::Medium => "Medium",
            Level::Hard => "Hard",
        }
    }
}

/// A seed for one decision, from the game and the turn. Different games and
/// turns give unrelated seeds; the same game and turn give the same moves.
pub fn turn_seed(game_id: u64, turn: u32, side: Side) -> u64 {
    let s = if side == Side::Team1 { 1 } else { 2 };
    rng::mix(game_id ^ rng::mix((turn as u64) << 8 | s))
}

/// The bot's moves for `side` on `board`. Always a legal plan for the turn
/// (it may be empty: every player stays, which is legal outside penalties).
pub fn choose_moves(board: &Board, side: Side, level: Level, seed: u64) -> Vec<Move> {
    let mut rng = Rng::new(seed);
    let plan = if board.penalty.is_some() {
        util::penalty_moves(board, side, &mut rng)
    } else {
        match level {
            Level::Easy => easy::plan(board, side, &mut rng),
            Level::Medium => tactic::plan(board, side, Tactic::Press),
            Level::Hard => hard::plan(board, side, &mut rng),
        }
    };
    if validate_moves(board, side, &plan).is_ok() {
        return plan;
    }
    // Never expected: every plan is built from `plan_move`. Fall back to a
    // plan that is legal by construction rather than send an illegal one.
    fallback(board, side)
}

fn fallback(board: &Board, side: Side) -> Vec<Move> {
    if board.penalty.is_some() {
        let mut rng = Rng::new(1);
        return util::penalty_moves(board, side, &mut rng);
    }
    Vec::new()
}

#[cfg(test)]
mod tests;
