//! How good a turn's result is for one side, as Hard sees it.

use crate::tactic::path_risk;
use crate::util::*;
use ployball_engine::*;

/// Score of the board after a turn, from `side`'s point of view. Goals and
/// fouls dominate; then possession, how far up the ball is, a shot on next
/// turn, and cover behind the ball.
pub fn score(o: &TurnOutcome, side: Side) -> f32 {
    match o.goal {
        Some(s) if s == side => return 1000.0,
        Some(_) => return -1000.0,
        None => {}
    }
    match o.foul {
        // A line-up gives the other side a penalty: about a 2 in 3 goal.
        Some(s) if s == side => return -600.0,
        Some(_) => return 600.0,
        None => {}
    }
    board_score(&o.board, side)
}

pub fn board_score(b: &Board, side: Side) -> f32 {
    if let Some(shooter) = b.penalty {
        return if shooter == side { 600.0 } else { -600.0 };
    }
    let mut s = 0.0;
    let ball = b.ball;
    let ours = team_of(b, side);
    let theirs = team_of(b, side.other());
    match ball_holder(b) {
        Some((h, id)) if h == side => {
            s += 80.0;
            let me = ours[id as usize];
            if let Some(risk) = shot_risk(b, side, id) {
                s += 70.0 - risk * 25.0;
            }
            s -= theirs.iter().filter(|o| dist(**o, me) <= 1).count() as f32 * 12.0;
        }
        Some((_, id)) => {
            s -= 80.0;
            let them = theirs[id as usize];
            if let Some(risk) = shot_risk(b, side.other(), id) {
                s -= 70.0 - risk * 25.0;
            }
            s += ours.iter().filter(|p| dist(**p, them) <= 1).count().min(2) as f32 * 10.0;
        }
        None => {
            let near = |t: &Vec<Pos>| t.iter().map(|p| dist(*p, ball)).min().unwrap_or(99);
            s += ((near(theirs) - near(ours)).clamp(-3, 3) * 12) as f32;
        }
    }
    s += prog(side, ball) as f32 * 5.0;
    let behind = ours.iter().enumerate().filter(|(i, p)| *i != 0 && prog(side, **p) < prog(side, ball)).count();
    s += behind.min(3) as f32 * 6.0;
    s
}

/// The holder's best shot next turn, as the number of opponents in its way;
/// `None` when the holder cannot shoot from here.
fn shot_risk(b: &Board, side: Side, id: u8) -> Option<f32> {
    if !modes_for(b, side, id).contains(&MoveType::Shot) {
        return None;
    }
    let me = team_of(b, side)[id as usize];
    move_targets(b, side, id, MoveType::Shot)
        .into_iter()
        .filter(|c| is_opponent_net(side, *c))
        .map(|c| path_risk(b, side, me, c, MoveType::Shot))
        .min_by(|a, b| a.partial_cmp(b).unwrap())
}
