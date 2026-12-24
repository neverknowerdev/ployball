//! Hard: look-ahead. Builds candidate plans (the three tactics, every
//! shot and pass for the holder, and small changes to the tactic plans),
//! plays each against sampled replies with the real engine and seeded dice,
//! and picks the plan with the best average score.

use crate::easy;
use crate::eval::score;
use crate::rng::Rng;
use crate::tactic::{self, Tactic};
use crate::util::*;
use ployball_engine::*;

/// Number of candidate plans tried.
pub const CANDIDATES: usize = 40;
/// Number of guessed opponent replies each plan is played against.
pub const REPLIES: usize = 8;

pub fn plan(board: &Board, side: Side, rng: &mut Rng) -> Vec<Move> {
    let candidates = candidates(board, side, rng);
    let replies = replies(board, side.other(), rng);
    let dice: Vec<u64> = (0..replies.len()).map(|_| rng.next_u64()).collect();
    let (f1, f2) = (board.formation1.unwrap_or(0), board.formation2.unwrap_or(0));
    let mut best: Option<(f32, usize)> = None;
    for (i, c) in candidates.iter().enumerate() {
        let mut total = 0.0;
        for (r, reply) in replies.iter().enumerate() {
            // Same dice for every candidate against a reply, so plans are
            // compared on equal luck.
            let mut d = Rng::new(dice[r]);
            let mut roll = || d.roll();
            let (m1, m2) = if side == Side::Team1 { (c, reply) } else { (reply, c) };
            let o = resolve_turn(board, m1, m2, ResolveOptions { clashes: ClashSource::Roll(&mut roll), collect_frames: false, formation1: f1, formation2: f2 });
            total += score(&o, side);
        }
        // A small jitter breaks ties without favouring the first candidate.
        let avg = total / replies.len() as f32 + (rng.below(1000) as f32) * 1e-4;
        if best.map_or(true, |(b, _)| avg > b) {
            best = Some((avg, i));
        }
    }
    best.map(|(_, i)| candidates[i].clone()).unwrap_or_default()
}

fn push(out: &mut Vec<Vec<Move>>, board: &Board, side: Side, plan: Vec<Move>) {
    let mut key = plan.clone();
    key.sort_by_key(|m| m.player_id);
    if validate_moves(board, side, &key).is_err() || lines_up(board, side, &key) {
        return;
    }
    if !out.iter().any(|p| {
        let mut q = p.clone();
        q.sort_by_key(|m| m.player_id);
        q == key
    }) {
        out.push(plan);
    }
}

fn candidates(board: &Board, side: Side, rng: &mut Rng) -> Vec<Vec<Move>> {
    let mut out: Vec<Vec<Move>> = Vec::new();
    let bases: Vec<Vec<Move>> = Tactic::ALL.iter().map(|t| tactic::plan(board, side, *t)).collect();
    for b in &bases {
        push(&mut out, board, side, b.clone());
    }
    // Every shot and pass for the holder, the rest as Press plans them.
    if let Some((s, h)) = ball_holder(board) {
        if s == side {
            let rest: Vec<Move> = bases[0].iter().filter(|m| m.player_id != h && !m.move_type.moves_ball()).copied().collect();
            for t in [MoveType::Shot, MoveType::Pass, MoveType::Run] {
                for c in available_cells_planned(board, side, h, t, &rest) {
                    if t == MoveType::Shot && !is_opponent_net(side, c) {
                        continue;
                    }
                    if let Ok(p) = plan_move(board, side, &rest, h, t, c) {
                        // A pass receiver should wait for the ball.
                        let p: Vec<Move> = if t == MoveType::Pass {
                            p.into_iter().filter(|m| m.move_type.moves_ball() || m.from != c).collect()
                        } else {
                            p
                        };
                        push(&mut out, board, side, p);
                    }
                }
            }
        }
    }
    // Small changes to the tactic plans: one or two players do something else.
    let mut tries = 0;
    while out.len() < CANDIDATES && tries < CANDIDATES * 4 {
        tries += 1;
        let mut p = bases[rng.below(bases.len())].clone();
        for _ in 0..1 + rng.below(2) {
            let id = rng.below(PLAYERS_PER_TEAM) as u8;
            let modes = modes_for(board, side, id);
            let t = modes[rng.below(modes.len())];
            let rest: Vec<Move> = p.iter().filter(|m| m.player_id != id).copied().collect();
            let cells = available_cells_planned(board, side, id, t, &rest);
            if rng.chance(0.15) || cells.is_empty() {
                p = rest; // stay
            } else if let Ok(next) = plan_move(board, side, &rest, id, t, cells[rng.below(cells.len())]) {
                p = next;
            }
        }
        push(&mut out, board, side, p);
    }
    if out.is_empty() {
        out.push(Vec::new());
    }
    out
}

/// Guesses of what the opponent does: the three tactics and a few looser
/// plans, so Hard does not count on one reply.
fn replies(board: &Board, side: Side, rng: &mut Rng) -> Vec<Vec<Move>> {
    let mut out: Vec<Vec<Move>> = Tactic::ALL.iter().map(|t| tactic::plan(board, side, *t)).collect();
    while out.len() < REPLIES {
        let mut r = Rng::new(rng.next_u64());
        out.push(easy::plan(board, side, &mut r));
    }
    out
}
