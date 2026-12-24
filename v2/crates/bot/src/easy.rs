//! Easy: the practice page's Rookie Bot. A few simple habits, tuned to be
//! beatable: shoot when the goal is in reach, pass forward to a free
//! teammate, otherwise carry the ball toward goal; without the ball the two
//! nearest players chase it and tackle the carrier, defenders drift back.
//! About 30% of its players simply stand each turn, which leaves gaps.

use crate::rng::Rng;
use crate::util::*;
use ployball_engine::*;

const LAZY: f64 = 0.3;

pub fn plan(board: &Board, side: Side, rng: &mut Rng) -> Vec<Move> {
    let mine = team_of(board, side).clone();
    let theirs = team_of(board, side.other()).clone();
    let goal_x: i32 = if side == Side::Team1 { 16 } else { 0 };
    let own_x: i32 = 16 - goal_x;
    let to_goal = |p: Pos| (p.x as i32 - goal_x).abs() as f32 + (p.y as i32 - 5).abs() as f32 * 0.5;
    let free = |p: Pos| !theirs.iter().any(|q| dist(p, *q) <= 1);
    let holder = ball_holder(board);
    let mut planned: Vec<Move> = Vec::new();
    let mut used = [false; PLAYERS_PER_TEAM];
    let lazy: Vec<bool> = (0..mine.len()).map(|_| rng.chance(LAZY)).collect();

    if let Some((s, id)) = holder {
        if s == side {
            used[id as usize] = true;
            let modes = modes_for(board, side, id);
            let shots = if modes.contains(&MoveType::Shot) { shot_cells(board, side, id, &planned) } else { Vec::new() };
            if !shots.is_empty() && rng.chance(0.9) {
                let c = rng.pick(&shots).unwrap();
                add_safe(board, side, &mut planned, id, MoveType::Shot, c);
            } else {
                let mut passes: Vec<Pos> = if modes.contains(&MoveType::Pass) {
                    pass_targets(board, side, id, &planned)
                        .into_iter()
                        .map(|(_, c)| c)
                        .filter(|c| to_goal(*c) < to_goal(mine[id as usize]) - 0.5 && free(*c))
                        .collect()
                } else {
                    Vec::new()
                };
                passes.sort_by(|a, b| to_goal(*a).partial_cmp(&to_goal(*b)).unwrap());
                let passed = match passes.first() {
                    Some(&c) if rng.chance(0.75) => add_safe(board, side, &mut planned, id, MoveType::Pass, c),
                    _ => false,
                };
                if !passed {
                    let mut runs: Vec<Pos> = available_cells_planned(board, side, id, MoveType::Run, &planned).into_iter().filter(|c| free(*c)).collect();
                    runs.sort_by(|a, b| to_goal(*a).partial_cmp(&to_goal(*b)).unwrap());
                    let k = runs.len().min(2);
                    if k > 0 {
                        let c = runs[rng.below(k)];
                        add_safe(board, side, &mut planned, id, MoveType::Run, c);
                    }
                }
            }
            // Forwards and midfielders push up for the next pass or shot.
            for (j, p) in mine.iter().enumerate() {
                if used[j] || lazy[j] {
                    continue;
                }
                let role = role_of(board, side, j as u8);
                if role != Role::Forward && role != Role::Midfielder {
                    continue;
                }
                let runs: Vec<Pos> = available_cells_planned(board, side, j as u8, MoveType::Run, &planned)
                    .into_iter()
                    .filter(|c| to_goal(*c) < to_goal(*p) && free(*c))
                    .collect();
                if let Some(c) = rng.pick(&runs) {
                    add_safe(board, side, &mut planned, j as u8, MoveType::Run, c);
                }
                used[j] = true;
            }
            return planned;
        }
    }

    // Without the ball: the two nearest players go for it.
    let ball = board.ball;
    let mut chasers: Vec<(u8, i32)> = mine
        .iter()
        .enumerate()
        .filter(|(id, _)| !lazy[*id] && role_of(board, side, *id as u8) != Role::Keeper)
        .map(|(id, p)| (id as u8, dist(*p, ball)))
        .collect();
    chasers.sort_by_key(|(id, d)| (*d, *id));
    chasers.truncate(2);
    for (id, _) in chasers {
        used[id as usize] = true;
        let can_tackle = holder.is_some() && modes_for(board, side, id).contains(&MoveType::Tackle);
        if can_tackle {
            let tackles = available_cells_planned(board, side, id, MoveType::Tackle, &planned);
            if tackles.contains(&ball) && rng.chance(0.8) && add_safe(board, side, &mut planned, id, MoveType::Tackle, ball) {
                continue;
            }
        }
        let mut runs = available_cells_planned(board, side, id, MoveType::Run, &planned);
        runs.sort_by_key(|c| dist(*c, ball));
        for c in runs.into_iter().take(3) {
            if add_safe(board, side, &mut planned, id, MoveType::Run, c) {
                break;
            }
        }
    }
    // Defenders drift back between the ball and their goal.
    for (id, p) in mine.iter().enumerate() {
        if used[id] || lazy[id] || role_of(board, side, id as u8) != Role::Defender {
            continue;
        }
        if (p.x as i32 - own_x).abs() <= 3 {
            continue;
        }
        let toward_own = |c: &Pos| (c.x as i32 - own_x).abs() < (p.x as i32 - own_x).abs() || (c.y as i32 - ball.y as i32).abs() < (p.y as i32 - ball.y as i32).abs();
        let runs: Vec<Pos> = available_cells_planned(board, side, id as u8, MoveType::Run, &planned).into_iter().filter(toward_own).collect();
        if let Some(c) = rng.pick(&runs) {
            add_safe(board, side, &mut planned, id as u8, MoveType::Run, c);
        }
    }
    planned
}
