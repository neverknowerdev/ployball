//! Medium: tactics. Each turn every player gets an intent from an ordered
//! rule list (the first matching rule wins), and a decoder turns each intent
//! into that player's best legal move. Based on the Coach Chips spike, with
//! roles read from the team's formation and line-ups avoided.

use crate::util::*;
use ployball_engine::*;
use serde::{Deserialize, Serialize};

/// A team tactic.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Tactic {
    /// Everyone hunts the ball and attacks fast.
    Press,
    /// Keep the ball, pass when pressed, push up as a block.
    Possession,
    /// Defend deep, counter with long passes.
    Bus,
}

impl Tactic {
    pub const ALL: [Tactic; 3] = [Tactic::Press, Tactic::Possession, Tactic::Bus];
}

/// What one player tries to do this turn.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Intent {
    /// Stay (contesting the cell when the player can tackle).
    Hold,
    Chase,
    Forward,
    FallBack,
    Mark,
    Pass,
    Shoot,
    Support,
    /// Keeper: stay on the goal line in front of the ball.
    Guard,
}

/// What a player sees, as the rules read it.
#[derive(Clone, Copy, Debug)]
pub struct Features {
    pub have_ball: bool,
    pub team_ball: bool,
    pub opp_ball: bool,
    pub loose_ball: bool,
    pub role: Role,
    /// 0 own third .. 3 opponent box.
    pub zone: u8,
    pub ball_near: bool,
    pub ball_adj: bool,
    pub opp_adj: bool,
    pub opp_near: bool,
    pub shot_open: bool,
    /// A shot with no opponent on its path.
    pub shot_clear: bool,
    pub pass_open: bool,
    /// The outfield player closest to the ball.
    pub closest: bool,
    /// One of the two outfield players closest to the ball.
    pub closest2: bool,
    pub ball_ahead: bool,
}

/// Opponents on the cells a pass or shot crosses (the target excluded),
/// counting a player next to the path as half.
pub fn path_risk(board: &Board, side: Side, from: Pos, to: Pos, t: MoveType) -> f32 {
    let cells = path(from, to, t);
    let opp = team_of(board, side.other());
    let mut risk = 0.0;
    for o in opp {
        if cells.iter().take(cells.len().saturating_sub(if t == MoveType::Shot { 0 } else { 1 })).any(|c| c == o) {
            risk += 1.0;
        } else if cells.iter().any(|c| dist(*c, *o) == 1) {
            risk += 0.4;
        }
    }
    risk
}

/// Best shot for the holder: fewest opponents in the way, then the middle
/// of the gate. With its risk.
pub fn best_shot(board: &Board, side: Side, id: u8, planned: &[Move]) -> Option<(Pos, f32)> {
    let me = team_of(board, side)[id as usize];
    shot_cells(board, side, id, planned)
        .into_iter()
        .map(|c| (c, path_risk(board, side, me, c, MoveType::Shot) + (c.y as i32 - 5).abs() as f32 * 0.05))
        .min_by(|a, b| a.1.partial_cmp(&b.1).unwrap())
}

/// Best pass forward to a teammate who has room, with the receiver's id.
pub fn best_pass(board: &Board, side: Side, id: u8, planned: &[Move]) -> Option<(u8, Pos)> {
    let me = team_of(board, side)[id as usize];
    pass_targets(board, side, id, planned)
        .into_iter()
        .filter(|(_, p)| prog(side, *p) > prog(side, me) && opp_min(board, side, *p) > 1 && path_risk(board, side, me, *p, MoveType::Pass) < 1.0)
        .max_by(|a, b| {
            let s = |p: Pos| prog(side, p) as f32 + opp_min(board, side, p).min(3) as f32 * 0.7 - path_risk(board, side, me, p, MoveType::Pass) * 2.0;
            s(a.1).partial_cmp(&s(b.1)).unwrap()
        })
}

pub fn features(board: &Board, side: Side, id: u8) -> Features {
    let me = team_of(board, side)[id as usize];
    let holder = ball_holder(board);
    let have = holder == Some((side, id));
    let bd = dist(me, board.ball);
    let od = opp_min(board, side, me);
    // Rank among outfield players by distance to the ball.
    let rank = team_of(board, side)
        .iter()
        .enumerate()
        .filter(|(i, _)| role_of(board, side, *i as u8) != Role::Keeper)
        .filter(|(i, p)| (dist(**p, board.ball), *i) < (bd, id as usize))
        .count();
    let outfield = role_of(board, side, id) != Role::Keeper;
    let shot = if have { best_shot(board, side, id, &[]) } else { None };
    Features {
        have_ball: have,
        team_ball: matches!(holder, Some((s, i)) if s == side && i != id),
        opp_ball: matches!(holder, Some((s, _)) if s != side),
        loose_ball: holder.is_none(),
        role: role_of(board, side, id),
        zone: ((prog(side, me) - 1) / 4).clamp(0, 3) as u8,
        ball_near: bd <= 2,
        ball_adj: bd <= 1,
        opp_adj: od <= 1,
        opp_near: od <= 2,
        shot_open: shot.is_some(),
        shot_clear: matches!(shot, Some((_, r)) if r < 0.5),
        pass_open: have && best_pass(board, side, id, &[]).is_some(),
        closest: outfield && rank == 0,
        closest2: outfield && rank <= 1,
        ball_ahead: prog(side, board.ball) > prog(side, me),
    }
}

/// The intent a tactic gives a player.
pub fn intent(t: Tactic, f: &Features) -> Intent {
    use Intent::*;
    let keeper = f.role == Role::Keeper;
    match t {
        Tactic::Press => {
            if f.have_ball {
                if f.shot_clear || (f.shot_open && (f.opp_adj || f.zone == 3)) {
                    return Shoot;
                }
                if f.pass_open && f.opp_near {
                    return Pass;
                }
                return Forward;
            }
            if keeper {
                return Guard;
            }
            if f.opp_ball && (f.ball_near || f.closest2) {
                return Chase;
            }
            if f.loose_ball && f.closest2 {
                return Chase;
            }
            if f.opp_ball {
                return if f.role == Role::Defender { FallBack } else { Mark };
            }
            if f.team_ball && f.role == Role::Forward {
                return Forward;
            }
            Support
        }
        Tactic::Possession => {
            if f.have_ball {
                if f.shot_clear || (f.shot_open && f.zone == 3) {
                    return Shoot;
                }
                if f.pass_open && f.opp_near {
                    return Pass;
                }
                if f.shot_open && f.opp_adj {
                    return Shoot;
                }
                return Forward;
            }
            if keeper {
                return Guard;
            }
            if f.opp_ball && f.closest {
                return Chase;
            }
            if f.loose_ball && (f.ball_near || f.closest) {
                return Chase;
            }
            if f.opp_ball && f.role == Role::Defender {
                return FallBack;
            }
            if f.opp_ball {
                return Mark;
            }
            if f.team_ball && !f.ball_ahead {
                return Support;
            }
            if f.team_ball {
                return Forward;
            }
            Support
        }
        Tactic::Bus => {
            if f.have_ball {
                if f.shot_open && (f.shot_clear || f.opp_adj) {
                    return Shoot;
                }
                if f.pass_open {
                    return Pass;
                }
                return Forward;
            }
            if keeper {
                return Guard;
            }
            if f.opp_ball && (f.ball_adj || f.closest) {
                return Chase;
            }
            if f.loose_ball && f.closest2 {
                return Chase;
            }
            if f.opp_ball && f.role != Role::Forward {
                return FallBack;
            }
            if f.team_ball && f.role == Role::Forward {
                return Forward;
            }
            if f.team_ball {
                return Support;
            }
            Mark
        }
    }
}

/// Candidate moves for an intent, best first. The planner takes the first
/// one that is legal with the plan so far and lines nobody up. An empty list
/// means "stay".
pub fn decode(board: &Board, side: Side, id: u8, intent: Intent, planned: &[Move], marked: &[Pos]) -> Vec<(MoveType, Pos)> {
    let me = team_of(board, side)[id as usize];
    let have = ball_holder(board) == Some((side, id));
    let runs = available_cells_planned(board, side, id, MoveType::Run, planned);
    let tackles = available_cells_planned(board, side, id, MoveType::Tackle, planned);
    let ball = board.ball;
    let opp_holds = matches!(ball_holder(board), Some((s, _)) if s != side);
    let hold: Vec<(MoveType, Pos)> = if tackles.contains(&me) && !have { vec![(MoveType::Tackle, me)] } else { Vec::new() };
    // Runs that score better than staying, best first, then hold.
    let ranked = |score: &dyn Fn(Pos) -> f32| -> Vec<(MoveType, Pos)> {
        let stay = score(me);
        let mut cells: Vec<(Pos, f32)> = runs.iter().map(|c| (*c, score(*c))).filter(|(_, s)| *s > stay + 0.01).collect();
        cells.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
        let mut out: Vec<(MoveType, Pos)> = cells.into_iter().map(|(c, _)| (MoveType::Run, c)).collect();
        out.extend(hold.iter().copied());
        out
    };
    let forward = |c: Pos| prog(side, c) as f32 * 2.0 + opp_min(board, side, c).min(3) as f32 - (c.y as f32 - 5.0).abs() * 0.3;
    let mut intent = intent;
    if have && intent == Intent::Shoot && best_shot(board, side, id, planned).is_none() {
        intent = Intent::Pass;
    }
    if have && intent == Intent::Pass && best_pass(board, side, id, planned).is_none() {
        intent = Intent::Forward;
    }
    if !have && matches!(intent, Intent::Pass | Intent::Shoot) {
        intent = Intent::Support;
    }
    match intent {
        Intent::Shoot => best_shot(board, side, id, planned).map(|(c, _)| vec![(MoveType::Shot, c)]).unwrap_or_default(),
        Intent::Pass => best_pass(board, side, id, planned).map(|(_, c)| vec![(MoveType::Pass, c)]).unwrap_or_default(),
        Intent::Forward if have => {
            // Carry the ball; if nothing gains ground, pass or shoot instead.
            let mut out = ranked(&forward);
            out.retain(|(t, _)| *t == MoveType::Run);
            if out.is_empty() {
                if let Some((_, c)) = best_pass(board, side, id, planned) {
                    out.push((MoveType::Pass, c));
                } else if let Some((c, _)) = best_shot(board, side, id, planned) {
                    out.push((MoveType::Shot, c));
                }
            }
            out
        }
        Intent::Forward => ranked(&forward),
        Intent::Chase => {
            let mut out = Vec::new();
            if tackles.contains(&ball) && (opp_holds || ball_holder(board).is_none()) {
                out.push((MoveType::Tackle, ball));
            }
            let mut cells: Vec<Pos> = runs.clone();
            cells.sort_by(|a, b| dist_f(*a, ball).partial_cmp(&dist_f(*b, ball)).unwrap());
            out.extend(cells.into_iter().filter(|c| dist_f(*c, ball) < dist_f(me, ball)).map(|c| (MoveType::Run, c)));
            // Next to the carrier but no tackle: contest our own cell.
            out.extend(hold.iter().copied());
            out
        }
        Intent::FallBack => {
            let g = own_gate(side);
            let target = Pos::new(((ball.x as i32 + g.x as i32 * 2) / 3).clamp(1, 15) as u8, ((ball.y as i32 + 5 * 2) / 3) as u8);
            ranked(&|c: Pos| -dist_f(c, target))
        }
        Intent::Mark => {
            let opp = team_of(board, side.other());
            let target = opp
                .iter()
                .enumerate()
                .filter(|(i, o)| role_of(board, side.other(), *i as u8) != Role::Keeper && !marked.contains(o))
                .map(|(_, o)| *o)
                .min_by_key(|o| dist(*o, me));
            let Some(o) = target else {
                return ranked(&|c: Pos| -dist_f(c, ball));
            };
            let mut out = Vec::new();
            if opp_holds && ball == o && tackles.contains(&o) {
                out.push((MoveType::Tackle, o));
            }
            // Goal side of the opponent, one step away.
            let g = own_gate(side);
            out.extend(ranked(&|c: Pos| -dist_f(c, o) * 1.0 - dist_f(c, g) * 0.15 - if dist(c, o) == 0 { 2.0 } else { 0.0 }));
            out
        }
        Intent::Support => {
            let score = |c: Pos| {
                -((dist(c, ball) - 2).abs() as f32) + opp_min(board, side, c).min(3) as f32 * 0.7 + (prog(side, c) - prog(side, ball)).clamp(-2, 2) as f32 * 0.5
            };
            ranked(&score)
        }
        Intent::Guard => {
            let line = goal_line_x(side);
            let target = Pos::new(line, (ball.y as i32).clamp(4, 6) as u8);
            let mut out = Vec::new();
            if opp_holds && tackles.contains(&ball) && dist(ball, me) <= 2 {
                out.push((MoveType::Tackle, ball));
            }
            if me == target {
                out.extend(hold.iter().copied());
            } else {
                out.extend(ranked(&|c: Pos| -dist_f(c, target)));
            }
            out
        }
        Intent::Hold => hold,
    }
}

/// Plans the whole team with a tactic: the holder first (so a pass
/// receiver can be pinned), then the others from nearest the ball out.
pub fn plan(board: &Board, side: Side, tactic: Tactic) -> Vec<Move> {
    plan_with(board, side, &|_, f| intent(tactic, f))
}

/// Plans the team with intents from `choose` (player id, features).
pub fn plan_with(board: &Board, side: Side, choose: &dyn Fn(u8, &Features) -> Intent) -> Vec<Move> {
    let team = team_of(board, side).clone();
    let mut order: Vec<u8> = (0..team.len() as u8).collect();
    order.sort_by_key(|i| dist(team[*i as usize], board.ball));
    if let Some((s, h)) = ball_holder(board) {
        if s == side {
            order.retain(|i| *i != h);
            order.insert(0, h);
        }
    }
    let mut planned: Vec<Move> = Vec::new();
    let mut pinned: Option<Pos> = None;
    let mut marked: Vec<Pos> = Vec::new();
    for id in order {
        let me = team[id as usize];
        if pinned == Some(me) {
            continue; // the pass receiver waits for the ball
        }
        let f = features(board, side, id);
        let it = choose(id, &f);
        let options = decode(board, side, id, it, &planned, &marked);
        for (t, to) in options {
            if add_safe(board, side, &mut planned, id, t, to) {
                if t == MoveType::Pass {
                    pinned = Some(to);
                }
                if it == Intent::Mark {
                    if let Some(o) = team_of(board, side.other()).iter().min_by_key(|o| dist(**o, to)) {
                        marked.push(*o);
                    }
                }
                break;
            }
        }
    }
    break_lines(board, side, planned)
}
