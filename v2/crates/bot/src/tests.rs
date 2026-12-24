use super::*;
use ployball_engine::*;

fn boards() -> Vec<Board> {
    let mut out = Vec::new();
    for f1 in 0..FORMATIONS {
        for f2 in 0..FORMATIONS {
            out.push(start_positions_for(Side::Team1, f1, f2));
            out.push(start_positions_for(Side::Team2, f1, f2));
        }
    }
    out.push(penalty_board_for(Side::Team1, Some(1), Some(2)));
    out.push(penalty_board_for(Side::Team2, Some(0), Some(3)));
    out
}

#[test]
fn every_level_moves_legally_from_kick_off_and_penalties() {
    for b in boards() {
        for side in [Side::Team1, Side::Team2] {
            for level in Level::ALL {
                for seed in 0..5 {
                    let m = choose_moves(&b, side, level, seed);
                    validate_moves(&b, side, &m).unwrap_or_else(|e| panic!("{level:?} {side:?}: {e}"));
                }
            }
        }
    }
}

#[test]
fn same_seed_same_moves() {
    let b = new_game_board_for(1, 2);
    for level in Level::ALL {
        assert_eq!(choose_moves(&b, Side::Team1, level, 42), choose_moves(&b, Side::Team1, level, 42));
    }
}

#[test]
fn penalty_takes_exactly_one_move_for_each_side() {
    let b = penalty_board(Side::Team2);
    for level in Level::ALL {
        let k = choose_moves(&b, Side::Team2, level, 3);
        assert_eq!(k.len(), 1);
        assert_eq!(k[0].player_id, PENALTY_KICKER);
        let g = choose_moves(&b, Side::Team1, level, 3);
        assert_eq!(g.len(), 1);
        assert_eq!(g[0].player_id, PENALTY_KEEPER);
    }
}

#[test]
fn penalty_aim_varies() {
    let b = penalty_board(Side::Team1);
    let aims: std::collections::HashSet<Pos> = (0..60).map(|s| choose_moves(&b, Side::Team1, Level::Hard, s)[0].to).collect();
    assert_eq!(aims.len(), 3, "all three gate cells get picked");
}

#[test]
fn medium_and_hard_shoot_when_the_net_is_open() {
    // Team 1's forward with the ball 3 cells from an empty goal.
    let mut b = new_game_board_for(0, 0);
    b.team1[5] = Pos::new(13, 5);
    b.ball = b.team1[5];
    b.ball_owner = Some(Side::Team1);
    b.team2 = vec![Pos::new(15, 1), Pos::new(10, 0), Pos::new(10, 10), Pos::new(9, 1), Pos::new(9, 9), Pos::new(8, 0)];
    for level in [Level::Medium, Level::Hard] {
        let m = choose_moves(&b, Side::Team1, level, 7);
        assert!(m.iter().any(|m| m.move_type == MoveType::Shot), "{level:?} did not shoot: {m:?}");
    }
}

#[test]
fn never_lines_up_three_from_kick_off() {
    for b in boards().into_iter().filter(|b| b.penalty.is_none()) {
        for side in [Side::Team1, Side::Team2] {
            for level in Level::ALL {
                for seed in 0..5 {
                    let m = choose_moves(&b, side, level, seed);
                    assert!(!util::lines_up(&b, side, &m), "{level:?} lined up: {m:?}");
                }
            }
        }
    }
}

#[test]
fn level_index_round_trips() {
    for l in Level::ALL {
        assert_eq!(Level::from_index(l.index()), Some(l));
    }
    assert_eq!(Level::from_index(3), None);
}
