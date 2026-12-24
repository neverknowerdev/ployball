//! Board helpers shared by the levels.

use crate::rng::Rng;
use ployball_engine::*;

/// Chebyshev distance: the number of one-cell steps between two cells.
pub fn dist(a: Pos, b: Pos) -> i32 {
    (a.x as i32 - b.x as i32).abs().max((a.y as i32 - b.y as i32).abs())
}

/// Straight-line distance, for finer tie-breaks.
pub fn dist_f(a: Pos, b: Pos) -> f32 {
    let dx = a.x as f32 - b.x as f32;
    let dy = a.y as f32 - b.y as f32;
    (dx * dx + dy * dy).sqrt()
}

/// Progress toward the goal `side` attacks: 1 on its own goal line, 15 on
/// the opponent's.
pub fn prog(side: Side, p: Pos) -> i32 {
    match side {
        Side::Team1 => p.x as i32,
        Side::Team2 => 16 - p.x as i32,
    }
}

/// The centre of the gate `side` defends.
pub fn own_gate(side: Side) -> Pos {
    match side {
        Side::Team1 => Pos::new(0, 5),
        Side::Team2 => Pos::new(16, 5),
    }
}

/// Distance from `p` to the nearest opponent of `side`.
pub fn opp_min(board: &Board, side: Side, p: Pos) -> i32 {
    team_of(board, side.other()).iter().map(|o| dist(*o, p)).min().unwrap_or(99)
}

/// Shot cells for the holder, best first (closest to the middle of the gate).
pub fn shot_cells(board: &Board, side: Side, id: u8, planned: &[Move]) -> Vec<Pos> {
    let mut cells = available_cells_planned(board, side, id, MoveType::Shot, planned);
    cells.retain(|c| is_opponent_net(side, *c));
    cells.sort_by_key(|c| (c.y as i32 - 5).abs());
    cells
}

/// Pass targets onto a teammate, with the teammate's id, best first: most
/// progress, then most room from opponents.
pub fn pass_targets(board: &Board, side: Side, id: u8, planned: &[Move]) -> Vec<(u8, Pos)> {
    let cells = available_cells_planned(board, side, id, MoveType::Pass, planned);
    let mut out: Vec<(u8, Pos)> = team_of(board, side)
        .iter()
        .enumerate()
        .filter(|(i, p)| *i != id as usize && cells.contains(p))
        .map(|(i, p)| (i as u8, *p))
        .collect();
    out.sort_by_key(|(_, p)| (-prog(side, *p), -opp_min(board, side, *p).min(3)));
    out
}

/// Whether the plan leaves `side` with 3+ players in a line (a penalty for
/// the opponent), judged on the board the plan would make if nobody else
/// moved.
pub fn lines_up(board: &Board, side: Side, planned: &[Move]) -> bool {
    let next = preview_board(board, side, planned);
    !line_players(team_of(&next, side)).is_empty()
}

/// Adds a move if it is legal and does not line up three players; returns
/// whether it was added.
pub fn add_safe(board: &Board, side: Side, planned: &mut Vec<Move>, id: u8, t: MoveType, to: Pos) -> bool {
    match plan_move(board, side, planned, id, t, to) {
        Ok(next) if !lines_up(board, side, &next) => {
            *planned = next;
            true
        }
        _ => false,
    }
}

/// Repairs a plan that lines up three players: tries other cells for the
/// players in the line, then drops their moves. Gives up (returns the plan
/// as it is) only if the line was there before anybody moved and nothing
/// breaks it.
pub fn break_lines(board: &Board, side: Side, mut planned: Vec<Move>) -> Vec<Move> {
    for _ in 0..PLAYERS_PER_TEAM {
        let next = preview_board(board, side, &planned);
        let line = line_players(team_of(&next, side));
        if line.is_empty() {
            return planned;
        }
        let holder = ball_holder(board);
        let mut fixed = false;
        // Prefer moving someone who is not the ball holder.
        let mut order = line.clone();
        order.sort_by_key(|id| holder == Some((side, *id)));
        'outer: for id in order {
            let rest: Vec<Move> = planned.iter().filter(|m| m.player_id != id).copied().collect();
            for t in [MoveType::Run, MoveType::Tackle] {
                if !modes_for(board, side, id).contains(&t) {
                    continue;
                }
                for c in available_cells_planned(board, side, id, t, &rest) {
                    if let Ok(p) = plan_move(board, side, &rest, id, t, c) {
                        if !lines_up(board, side, &p) {
                            planned = p;
                            fixed = true;
                            break 'outer;
                        }
                    }
                }
            }
            if !lines_up(board, side, &rest) {
                planned = rest;
                fixed = true;
                break;
            }
        }
        if !fixed {
            return planned;
        }
    }
    planned
}

/// Moves for a penalty kick: the kicker picks one of the three gate cells
/// and the keeper one of the three goal-line cells, each at random. With the
/// keeper saving only on the cell the shot passes, a uniform pick is the
/// best a side can do; anything predictable can be read.
pub fn penalty_moves(board: &Board, side: Side, rng: &mut Rng) -> Vec<Move> {
    let Some(shooter) = board.penalty else {
        return Vec::new();
    };
    let (id, t, cells) = if side == shooter {
        (PENALTY_KICKER, MoveType::Shot, penalty_targets(shooter))
    } else {
        (PENALTY_KEEPER, MoveType::Tackle, keeper_cells(shooter))
    };
    let from = team_of(board, side)[id as usize];
    let to = cells[rng.below(cells.len())];
    vec![Move { player_id: id, move_type: t, from, to }]
}
