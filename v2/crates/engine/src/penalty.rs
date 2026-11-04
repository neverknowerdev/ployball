//! Line-up penalty.
//!
//! A team that ends a normal turn with 3 or more of its players on adjacent
//! cells of one row or column (no gap; an empty cell or an opponent breaks the
//! line) gives the other team a penalty. If both teams do, the fouls cancel.
//! `resolve_turn` runs the check and, on a foul, moves everyone to the
//! penalty formation and sets `Board::penalty` to the shooting side.
//!
//! The kick is a normal turn with two moves allowed: the shooting side's
//! forward (player 5) shoots from the penalty spot at one of three gate cells,
//! and the fouling side's keeper (player 0) stays or steps along the goal
//! line. If the ball passes the keeper's cell the keeper always takes it (a
//! save, 100%, with no roll even when other interceptions roll);
//! otherwise it is a goal and the conceding (fouling) side kicks off. After a
//! save nobody is moved and play goes on from the penalty formation.

use crate::engine::*;

/// The player who takes the penalty (the forward in the kick-off formation).
pub const PENALTY_KICKER: u8 = 5;
/// The keeper.
pub const PENALTY_KEEPER: u8 = 0;

/// Players of one team on 3+ adjacent cells of one row or column, by id.
/// Empty when there is no such line.
pub fn line_players(team: &[Pos]) -> Vec<u8> {
    let at = |x: i32, y: i32| team.iter().position(|p| p.x as i32 == x && p.y as i32 == y);
    let mut hit = vec![false; team.len()];
    for p in team {
        let (x, y) = (p.x as i32, p.y as i32);
        for (dx, dy) in [(1, 0), (0, 1)] {
            // Only start counting at the first cell of a run.
            if at(x - dx, y - dy).is_some() {
                continue;
            }
            let mut run = Vec::new();
            let (mut cx, mut cy) = (x, y);
            while let Some(i) = at(cx, cy) {
                run.push(i);
                cx += dx;
                cy += dy;
            }
            if run.len() >= 3 {
                for i in run {
                    hit[i] = true;
                }
            }
        }
    }
    (0..team.len()).filter(|&i| hit[i]).map(|i| i as u8).collect()
}

/// The side that made a line-up foul on `board`, with the players in the
/// line. `None` when neither team or both teams made one (fouls cancel).
pub fn line_foul(board: &Board) -> Option<(Side, Vec<u8>)> {
    let l1 = line_players(&board.team1);
    let l2 = line_players(&board.team2);
    match (l1.is_empty(), l2.is_empty()) {
        (false, true) => Some((Side::Team1, l1)),
        (true, false) => Some((Side::Team2, l2)),
        _ => None,
    }
}

/// x of the defending keeper's goal line and of the gate, for a penalty
/// taken by `shooter`.
fn mirror(shooter: Side, x: u8) -> u8 {
    // Team 2 shoots at team 1's gate (x = 0), the formation is drawn for that
    // case; team 1 shoots at x = 16, so mirror x -> 16 - x.
    match shooter {
        Side::Team2 => x,
        Side::Team1 => 16 - x,
    }
}

/// Penalty formation, drawn for team 2 shooting at team 1's gate. Defenders
/// (1, 2) stand on the sides of the box, midfielders (3, 4) in front of it,
/// each one step closer to the goal than the attacker paired with them.
const DEFENDING: [(u8, u8); 6] = [(1, 5), (2, 1), (2, 9), (4, 4), (4, 6), (6, 5)];
const SHOOTING: [(u8, u8); 6] = [(15, 5), (3, 1), (3, 9), (5, 3), (5, 7), (2, 5)];

/// The board for a penalty taken by `shooter` in the default formations.
pub fn penalty_board(shooter: Side) -> Board {
    penalty_board_for(shooter, Some(0), Some(0))
}

/// The board for a penalty taken by `shooter`: both teams in the penalty
/// formation (the same for every team formation), the ball on the kicker,
/// `penalty` set. The formations are kept so roles stay the same.
pub fn penalty_board_for(shooter: Side, formation1: Option<u8>, formation2: Option<u8>) -> Board {
    let place = |cells: &[(u8, u8); 6]| cells.iter().map(|&(x, y)| Pos::new(mirror(shooter, x), y)).collect::<Vec<_>>();
    let (shoot, defend) = (place(&SHOOTING), place(&DEFENDING));
    let ball = shoot[PENALTY_KICKER as usize];
    let (team1, team2) = match shooter {
        Side::Team1 => (shoot, defend),
        Side::Team2 => (defend, shoot),
    };
    Board { team1, team2, ball, ball_owner: Some(shooter), penalty: Some(shooter), formation1, formation2, off_balance: None }
}

/// The three gate cells the kicker may shoot at: high, centre, low.
pub fn penalty_targets(shooter: Side) -> [Pos; 3] {
    let x = mirror(shooter, 0);
    [Pos::new(x, 3), Pos::new(x, 5), Pos::new(x, 7)]
}

/// The goal-line cells the keeper may stand on for the kick: the cell each
/// shot passes on its way into the gate.
pub fn keeper_cells(shooter: Side) -> [Pos; 3] {
    let x = mirror(shooter, 1);
    [Pos::new(x, 4), Pos::new(x, 5), Pos::new(x, 6)]
}

/// Moves allowed on the penalty turn: exactly one per side. The shooting side's
/// kicker shoots at one of `penalty_targets`; the fouling side's keeper
/// holds (stays) or tackles one step to another of `keeper_cells`.
pub fn validate_penalty_moves(board: &Board, shooter: Side, side: Side, moves: &[Move]) -> Result<(), MoveError> {
    let fail = |player_id: Option<u8>, message: &str| Err(MoveError { side, player_id, message: message.into() });
    let [m] = moves else {
        return fail(None, "a penalty takes exactly one move");
    };
    let team = team_of(board, side);
    if team.get(m.player_id as usize) != Some(&m.from) {
        return fail(Some(m.player_id), "move does not start at the player's position");
    }
    if side == shooter {
        if m.player_id != PENALTY_KICKER || m.move_type != MoveType::Shot {
            return fail(Some(m.player_id), "only the penalty taker shoots on a penalty");
        }
        if !penalty_targets(shooter).contains(&m.to) {
            return fail(Some(m.player_id), "shoot at one of the highlighted gate cells");
        }
    } else {
        if m.player_id != PENALTY_KEEPER || !matches!(m.move_type, MoveType::Tackle | MoveType::Hold) {
            return fail(Some(m.player_id), "only the keeper moves on a penalty");
        }
        if !keeper_cells(shooter).contains(&m.to) {
            return fail(Some(m.player_id), "the keeper stays on the goal line");
        }
        if (m.move_type == MoveType::Hold) != (m.to == m.from) {
            return fail(Some(m.player_id), "hold to stay, tackle to step along the line");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn team(cells: &[(u8, u8)]) -> Vec<Pos> {
        cells.iter().map(|&(x, y)| Pos::new(x, y)).collect()
    }

    fn mv(player_id: u8, move_type: MoveType, from: Pos, to: (u8, u8)) -> Move {
        Move { player_id, move_type, from, to: Pos::new(to.0, to.1) }
    }

    fn no_rolls() -> impl FnMut() -> u8 {
        || panic!("no roll expected")
    }

    fn opts(roll: &mut dyn FnMut() -> u8) -> ResolveOptions<'_> {
        ResolveOptions { clashes: ClashSource::Roll(roll), collect_frames: true, formation1: 0, formation2: 0 }
    }

    #[test]
    fn adjacent_column_is_a_line() {
        assert_eq!(line_players(&team(&[(1, 5), (5, 4), (5, 5), (5, 6), (8, 2), (9, 7)])), vec![1, 2, 3]);
    }

    #[test]
    fn adjacent_row_is_a_line() {
        assert_eq!(line_players(&team(&[(1, 5), (7, 3), (8, 3), (9, 3), (8, 8), (12, 5)])), vec![1, 2, 3]);
    }

    #[test]
    fn spread_column_is_not_a_line() {
        assert!(line_players(&team(&[(1, 5), (4, 3), (7, 1), (7, 5), (7, 9), (9, 4)])).is_empty());
    }

    #[test]
    fn diagonal_is_not_a_line() {
        assert!(line_players(&team(&[(1, 5), (4, 4), (5, 5), (6, 6), (8, 2), (9, 8)])).is_empty());
    }

    #[test]
    fn line_of_four_and_keeper_count() {
        // Keeper on the goal line with three defenders next to it.
        assert_eq!(line_players(&team(&[(1, 4), (1, 5), (1, 6), (1, 7), (8, 2), (9, 8)])), vec![0, 1, 2, 3]);
    }

    #[test]
    fn opponent_in_the_gap_breaks_the_line() {
        let mut b = new_game_board();
        b.team1 = team(&[(1, 5), (4, 6), (9, 3), (10, 3), (12, 3), (6, 8)]);
        b.team2 = team(&[(15, 5), (13, 6), (11, 3), (12, 7), (10, 8), (14, 4)]);
        assert_eq!(line_foul(&b), None);
    }

    #[test]
    fn kick_off_formations_have_no_line() {
        for side in [Side::Team1, Side::Team2] {
            assert_eq!(line_foul(&start_positions(side)), None);
        }
    }

    #[test]
    fn both_teams_in_a_line_cancel() {
        let mut b = new_game_board();
        b.team1 = team(&[(1, 5), (5, 4), (5, 5), (5, 6), (8, 2), (9, 7)]);
        b.team2 = team(&[(15, 5), (11, 4), (11, 5), (11, 6), (12, 2), (13, 8)]);
        assert_eq!(line_foul(&b), None);
        let only1 = Board { team2: start_positions(Side::Team1).team2, ..b.clone() };
        assert_eq!(line_foul(&only1), Some((Side::Team1, vec![1, 2, 3])));
    }

    #[test]
    fn penalty_formations_have_no_line_and_mirror() {
        for shooter in [Side::Team1, Side::Team2] {
            let b = penalty_board(shooter);
            assert_eq!(line_foul(&b), None);
            assert!(line_players(&b.team1).is_empty() && line_players(&b.team2).is_empty());
            assert_eq!(ball_holder(&b), Some((shooter, PENALTY_KICKER)));
            assert_eq!(b.penalty, Some(shooter));
        }
        let left = penalty_board(Side::Team2);
        let right = penalty_board(Side::Team1);
        for i in 0..PLAYERS_PER_TEAM {
            assert_eq!(right.team1[i], Pos::new(16 - left.team2[i].x, left.team2[i].y));
            assert_eq!(right.team2[i], Pos::new(16 - left.team1[i].x, left.team1[i].y));
        }
        // Only the kicker and the keeper stand in the box (x 1-3, y 2-8).
        let in_box = |p: &Pos| (1..=3).contains(&p.x) && (2..=8).contains(&p.y);
        assert_eq!(left.team1.iter().filter(|p| in_box(p)).count(), 1);
        assert_eq!(left.team2.iter().filter(|p| in_box(p)).count(), 1);
    }

    /// A normal turn that ends with team 1 in a line.
    fn line_up_turn() -> (Board, Vec<Move>, Vec<Move>) {
        let b = new_game_board();
        // Team 1 builds a column on x = 6: 3 -> (6,4), 4 -> (6,6), and the
        // forward runs back with the ball (8,5) -> (6,5).
        let m1 = vec![
            mv(3, MoveType::Run, b.team1[3], (6, 4)),
            mv(4, MoveType::Run, b.team1[4], (6, 6)),
            mv(5, MoveType::Run, b.team1[5], (6, 5)),
        ];
        let m2 = vec![mv(0, MoveType::Hold, b.team2[0], (15, 5))];
        (b, m1, m2)
    }

    #[test]
    fn foul_moves_everyone_to_the_penalty_formation() {
        let (b, m1, m2) = line_up_turn();
        validate_moves(&b, Side::Team1, &m1).unwrap();
        let mut r = no_rolls();
        let out = resolve_turn(&b, &m1, &m2, opts(&mut r));
        assert_eq!(out.foul, Some(Side::Team1));
        assert_eq!(out.foul_players, vec![3, 4, 5]);
        assert_eq!(out.goal, None);
        assert!(!out.was_penalty);
        assert_eq!(out.board, penalty_board(Side::Team2));
        let kinds: Vec<FrameKind> = out.frames.iter().map(|f| f.kind).collect();
        assert_eq!(&kinds[kinds.len() - 2..], &[FrameKind::Foul, FrameKind::PenaltyPositions]);
        // The foul frame shows the line itself.
        let foul_frame = &out.frames[kinds.len() - 2].board;
        assert_eq!(line_players(&foul_frame.team1), vec![3, 4, 5]);
    }

    #[test]
    fn goal_on_the_same_turn_wins_over_a_line() {
        // Team 1 shoots into team 2's gate while three others line up.
        let mut b = new_game_board();
        b.team1[5] = Pos::new(12, 5);
        b.ball = Pos::new(12, 5);
        let m1 = vec![
            mv(5, MoveType::Shot, b.team1[5], (16, 5)),
            mv(1, MoveType::Run, b.team1[1], (4, 4)),
            mv(2, MoveType::Run, b.team1[2], (4, 6)),
            mv(3, MoveType::Run, b.team1[3], (4, 5)),
        ];
        let m2 = vec![mv(0, MoveType::Tackle, b.team2[0], (15, 4))];
        validate_moves(&b, Side::Team1, &m1).unwrap();
        let mut r = no_rolls();
        let out = resolve_turn(&b, &m1, &m2, opts(&mut r));
        assert_eq!(out.goal, Some(Side::Team1));
        assert_eq!(out.foul, None);
        assert_eq!(out.board, start_positions(Side::Team2));
    }

    #[test]
    fn penalty_moves_are_restricted() {
        let b = penalty_board(Side::Team2);
        let kicker = b.team2[PENALTY_KICKER as usize];
        let keeper = b.team1[PENALTY_KEEPER as usize];
        for t in [(0, 3), (0, 5), (0, 7)] {
            validate_moves(&b, Side::Team2, &[mv(5, MoveType::Shot, kicker, t)]).unwrap();
        }
        for t in [(1, 4), (1, 6)] {
            validate_moves(&b, Side::Team1, &[mv(0, MoveType::Tackle, keeper, t)]).unwrap();
        }
        validate_moves(&b, Side::Team1, &[mv(0, MoveType::Hold, keeper, (1, 5))]).unwrap();
        // A stay is a hold; a hold can't move.
        assert!(validate_moves(&b, Side::Team1, &[mv(0, MoveType::Tackle, keeper, (1, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(0, MoveType::Hold, keeper, (1, 4))]).is_err());
        // Wrong player, wrong move type, wrong target, extra moves.
        assert!(validate_moves(&b, Side::Team2, &[mv(5, MoveType::Shot, kicker, (0, 4))]).is_err());
        assert!(validate_moves(&b, Side::Team2, &[mv(5, MoveType::Pass, kicker, (0, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team2, &[mv(3, MoveType::Run, b.team2[3], (6, 3))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(0, MoveType::Run, keeper, (1, 3))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(0, MoveType::Tackle, keeper, (2, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Run, b.team1[1], (3, 1))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(0, MoveType::Tackle, keeper, (1, 4)), mv(1, MoveType::Run, b.team1[1], (3, 2))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[]).is_err());
    }

    #[test]
    fn every_kick_and_dive_resolves_as_designed() {
        // No rolls are allowed: a right guess saves every time.
        for shooter in [Side::Team1, Side::Team2] {
            let b = penalty_board(shooter);
            let fouling = shooter.other();
            let kicker = team_of(&b, shooter)[PENALTY_KICKER as usize];
            let keeper = team_of(&b, fouling)[PENALTY_KEEPER as usize];
            for (ti, target) in penalty_targets(shooter).into_iter().enumerate() {
                for (ki, cell) in keeper_cells(shooter).into_iter().enumerate() {
                    let shot = vec![Move { player_id: PENALTY_KICKER, move_type: MoveType::Shot, from: kicker, to: target }];
                    let kind = if cell == keeper { MoveType::Hold } else { MoveType::Tackle };
                    let dive = vec![Move { player_id: PENALTY_KEEPER, move_type: kind, from: keeper, to: cell }];
                    validate_moves(&b, fouling, &dive).unwrap();
                    let (m1, m2) = if shooter == Side::Team1 { (shot, dive) } else { (dive, shot) };
                    let mut r = no_rolls();
                    let out = resolve_turn(&b, &m1, &m2, opts(&mut r));
                    assert!(out.was_penalty);
                    assert_eq!(out.foul, None);
                    if ti == ki {
                        // Save: keeper holds the ball where it stopped it, nobody else moved.
                        assert_eq!(out.goal, None, "{shooter:?} target {ti} keeper {ki}");
                        assert_eq!(ball_holder(&out.board), Some((fouling, PENALTY_KEEPER)));
                        assert_eq!(out.board.ball, cell);
                        assert_eq!(out.board.penalty, None);
                        assert_eq!(team_of(&out.board, shooter), team_of(&b, shooter));
                    } else {
                        // Goal: kick-off, the fouling side on the ball.
                        assert_eq!(out.goal, Some(shooter), "{shooter:?} target {ti} keeper {ki}");
                        assert_eq!(out.board, start_positions(fouling));
                    }
                }
            }
        }
    }

    #[test]
    fn after_a_save_play_goes_on_normally() {
        let b = penalty_board(Side::Team2);
        let kicker = b.team2[5];
        let keeper = b.team1[0];
        let mut r = no_rolls();
        let out = resolve_turn(&b, &[mv(0, MoveType::Hold, keeper, (1, 5))], &[mv(5, MoveType::Shot, kicker, (0, 5))], opts(&mut r));
        let after = out.board;
        // Normal moves are allowed again: the keeper passes, others run.
        validate_moves(&after, Side::Team1, &[mv(0, MoveType::Pass, after.team1[0], (1, 3)), mv(3, MoveType::Run, after.team1[3], (5, 4))]).unwrap();
        // The forward kicker can't tackle, but it can run at the keeper.
        assert!(validate_moves(&after, Side::Team2, &[mv(5, MoveType::Tackle, after.team2[5], (1, 5))]).is_err());
        validate_moves(&after, Side::Team2, &[mv(5, MoveType::Run, after.team2[5], (1, 5))]).unwrap();
    }
}
