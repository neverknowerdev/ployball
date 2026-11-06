//! Compact, version-prefixed blobs for stored game history.
//!
//! The formats do not depend on the rules: a move is its player, type index
//! and target cell, a clash is its step, the two players, the winner, the
//! roll and the chance the challenger needed. The
//! first byte of every blob is the format version, so a later layout can be
//! added without touching stored games. Move `from` cells are not stored;
//! they are the team's positions on the board at the start of the turn.
//!
//! Move type indexes are fixed here and never reuse a number; new types are
//! appended. Index 4 was the removed Hold: old blobs with it still unpack, the
//! move is dropped (a player with no move stays put).

use crate::engine::{team_of, Board, Clash, Move, MoveType, Pos, Side, PLAYERS_PER_TEAM};

pub const MOVES_VERSION: u8 = 1;
/// Clash blobs: version 1 has 3 bytes per clash (no roll); version 2, the one
/// written now, has 5. Both unpack.
pub const CLASHES_VERSION: u8 = 2;
const CLASHES_VERSION_V1: u8 = 1;

const MOVE_BYTES: usize = 3;
const CLASH_BYTES_V1: usize = 3;
const CLASH_BYTES: usize = 5;
/// The removed Hold move type's index.
const LEGACY_HOLD: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PackError {
    UnknownVersion(u8),
    BadLength,
    UnknownMoveType(u8),
    UnknownPlayer(u8),
}

impl core::fmt::Display for PackError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            PackError::UnknownVersion(v) => write!(f, "unknown blob version {v}"),
            PackError::BadLength => write!(f, "blob has a bad length"),
            PackError::UnknownMoveType(t) => write!(f, "unknown move type {t}"),
            PackError::UnknownPlayer(p) => write!(f, "unknown player {p}"),
        }
    }
}

pub fn move_type_index(t: MoveType) -> u8 {
    match t {
        MoveType::Pass => 0,
        MoveType::Tackle => 1,
        MoveType::Run => 2,
        MoveType::Shot => 3,
    }
}

pub fn move_type_from_index(i: u8) -> Result<MoveType, PackError> {
    match i {
        0 => Ok(MoveType::Pass),
        1 => Ok(MoveType::Tackle),
        2 => Ok(MoveType::Run),
        3 => Ok(MoveType::Shot),
        other => Err(PackError::UnknownMoveType(other)),
    }
}

/// `[version] + 3 bytes per move: (player_id << 4) | move type, to.x, to.y`.
pub fn pack_moves(moves: &[Move]) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + moves.len() * MOVE_BYTES);
    out.push(MOVES_VERSION);
    for m in moves {
        debug_assert!(m.player_id < 16);
        out.push(((m.player_id & 0x0f) << 4) | move_type_index(m.move_type));
        out.push(m.to.x);
        out.push(m.to.y);
    }
    out
}

/// Restores the moves of `side`; `board` is the board at the start of the turn
/// (it supplies each move's `from`).
pub fn unpack_moves(blob: &[u8], board: &Board, side: Side) -> Result<Vec<Move>, PackError> {
    let body = match blob.split_first() {
        Some((&MOVES_VERSION, body)) => body,
        Some((&v, _)) => return Err(PackError::UnknownVersion(v)),
        None => return Err(PackError::BadLength),
    };
    if body.len() % MOVE_BYTES != 0 {
        return Err(PackError::BadLength);
    }
    let team = team_of(board, side);
    body.chunks_exact(MOVE_BYTES)
        .filter(|c| c[0] & 0x0f != LEGACY_HOLD)
        .map(|c| {
            let player_id = c[0] >> 4;
            let from = *team.get(player_id as usize).filter(|_| (player_id as usize) < PLAYERS_PER_TEAM).ok_or(PackError::UnknownPlayer(player_id))?;
            Ok(Move { player_id, move_type: move_type_from_index(c[0] & 0x0f)?, from, to: Pos::new(c[1], c[2]) })
        })
        .collect()
}

/// `[version 2] + 5 bytes per clash: step, (team 1 player << 4) | team 2
/// player, winner (0 = team 1, 1 = team 2), roll, chance`.
pub fn pack_clashes(clashes: &[Clash]) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + clashes.len() * CLASH_BYTES);
    out.push(CLASHES_VERSION);
    for c in clashes {
        out.push(c.step);
        out.push(((c.team1_player & 0x0f) << 4) | (c.team2_player & 0x0f));
        out.push(match c.winner {
            Side::Team1 => 0,
            Side::Team2 => 1,
        });
        out.push(c.roll);
        out.push(c.chance);
    }
    out
}

pub fn unpack_clashes(blob: &[u8]) -> Result<Vec<Clash>, PackError> {
    let (size, body) = match blob.split_first() {
        Some((&CLASHES_VERSION, body)) => (CLASH_BYTES, body),
        Some((&CLASHES_VERSION_V1, body)) => (CLASH_BYTES_V1, body),
        Some((&v, _)) => return Err(PackError::UnknownVersion(v)),
        None => return Err(PackError::BadLength),
    };
    if body.len() % size != 0 {
        return Err(PackError::BadLength);
    }
    body.chunks_exact(size)
        .map(|c| {
            let winner = match c[2] {
                0 => Side::Team1,
                1 => Side::Team2,
                _ => return Err(PackError::BadLength),
            };
            // Version 1 has no roll: roll and chance 0 mean "not recorded".
            let (roll, chance) = if size == CLASH_BYTES { (c[3], c[4]) } else { (0, 0) };
            Ok(Clash { step: c[0], team1_player: c[1] >> 4, team2_player: c[1] & 0x0f, winner, roll, chance })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::new_game_board;

    fn mv(player_id: u8, move_type: MoveType, from: (u8, u8), to: (u8, u8)) -> Move {
        Move { player_id, move_type, from: Pos::new(from.0, from.1), to: Pos::new(to.0, to.1) }
    }

    #[test]
    fn moves_round_trip_and_restore_from() {
        let b = new_game_board();
        let moves = vec![mv(5, MoveType::Pass, (8, 5), (8, 2)), mv(1, MoveType::Run, (4, 2), (6, 4)), mv(0, MoveType::Tackle, (1, 5), (1, 5)), mv(2, MoveType::Shot, (4, 8), (4, 4))];
        let blob = pack_moves(&moves);
        assert_eq!(blob.len(), 1 + 3 * moves.len());
        // The packed `from` is not stored, so only the board decides it.
        let mut expected = moves.clone();
        expected[3].from = b.team1[2];
        assert_eq!(unpack_moves(&blob, &b, Side::Team1).unwrap(), expected);
        assert_eq!(unpack_moves(&pack_moves(&[]), &b, Side::Team2).unwrap(), vec![]);
    }

    #[test]
    fn clashes_round_trip() {
        let clashes = vec![
            Clash { step: 0, team1_player: 5, team2_player: 5, winner: Side::Team2, roll: 41, chance: 70 },
            Clash { step: 3, team1_player: 2, team2_player: 4, winner: Side::Team1, roll: 99, chance: 30 },
        ];
        let blob = pack_clashes(&clashes);
        assert_eq!(blob.len(), 1 + 5 * 2);
        assert_eq!(blob[0], 2);
        assert_eq!(unpack_clashes(&blob).unwrap(), clashes);
        assert_eq!(unpack_clashes(&pack_clashes(&[])).unwrap(), vec![]);
    }

    #[test]
    fn version_1_clashes_still_unpack_without_a_roll() {
        let blob = [1, 0, 0x55, 1, 3, 0x24, 0];
        assert_eq!(
            unpack_clashes(&blob).unwrap(),
            vec![
                Clash { step: 0, team1_player: 5, team2_player: 5, winner: Side::Team2, roll: 0, chance: 0 },
                Clash { step: 3, team1_player: 2, team2_player: 4, winner: Side::Team1, roll: 0, chance: 0 },
            ]
        );
        assert_eq!(unpack_clashes(&[1, 0, 0x55]), Err(PackError::BadLength));
    }

    #[test]
    fn legacy_hold_moves_unpack_as_no_move() {
        let b = new_game_board();
        // Player 0 held (type 4), player 1 ran (type 2).
        let blob = [1, 0x04, 1, 5, 0x12, 5, 2];
        let moves = unpack_moves(&blob, &b, Side::Team1).unwrap();
        assert_eq!(moves, vec![mv(1, MoveType::Run, (4, 2), (5, 2))]);
    }

    #[test]
    fn unknown_version_and_bad_blobs_are_rejected() {
        let b = new_game_board();
        assert_eq!(unpack_moves(&[2, 0, 0, 0], &b, Side::Team1), Err(PackError::UnknownVersion(2)));
        assert_eq!(unpack_clashes(&[9]), Err(PackError::UnknownVersion(9)));
        assert_eq!(unpack_moves(&[], &b, Side::Team1), Err(PackError::BadLength));
        assert_eq!(unpack_moves(&[1, 0, 0], &b, Side::Team1), Err(PackError::BadLength));
        assert_eq!(unpack_clashes(&[2, 0, 0, 0]), Err(PackError::BadLength));
        assert_eq!(unpack_clashes(&[1, 0, 0]), Err(PackError::BadLength));
        assert_eq!(unpack_moves(&[1, 0x0f, 1, 1], &b, Side::Team1), Err(PackError::UnknownMoveType(15)));
        assert_eq!(unpack_moves(&[1, 0x62, 1, 1], &b, Side::Team1), Err(PackError::UnknownPlayer(6)));
    }

    #[test]
    fn move_type_indexes_are_fixed() {
        for (t, i) in [(MoveType::Pass, 0), (MoveType::Tackle, 1), (MoveType::Run, 2), (MoveType::Shot, 3)] {
            assert_eq!(move_type_index(t), i);
            assert_eq!(move_type_from_index(i), Ok(t));
        }
        assert_eq!(move_type_from_index(4), Err(PackError::UnknownMoveType(4)));
    }
}
