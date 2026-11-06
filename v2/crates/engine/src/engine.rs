//! Board, moves and turn resolution.
//!
//! Field coordinates match v1: playable cells are x = 1..=15, y = 0..=10.
//! The gates are the columns x = 0 (team 1 defends) and x = 16 (team 2
//! defends) for y = 3..=7; only a shot may enter them.
//!
//! Ruleset v2: every player has a role (keeper, defender, midfielder,
//! forward) given by the team's formation, and the role sets how far each
//! move reaches. Winning the ball is a roll: a tackle takes it 80% of the
//! time, a run 30% (a player with no move counts as running), and 10 less
//! against a shot. Every roll is recorded on its [`Clash`].

use serde::{Deserialize, Serialize};

/// Version of the rules a game is played under. Stored with each game so
/// future rule changes (clash odds, move types, reach) can keep old games
/// replayable; bump it whenever the rules change after launch.
pub const RULES_VERSION: u8 = 1;

pub const FIELD_WIDTH: i32 = 15;
pub const FIELD_HEIGHT: i32 = 11;
pub const PLAYERS_PER_TEAM: usize = 6;

/// Reach when no role applies (and the run of every role).
pub const DISTANCE_PASS: i32 = 3;
pub const DISTANCE_SHOT: i32 = 4;
pub const DISTANCE_RUN: i32 = 2;
pub const DISTANCE_TACKLE: i32 = 1;

/// Chance (in %) that a player who tackled takes the ball.
pub const ODDS_TACKLE: u8 = 80;
/// Chance (in %) that a player who ran onto the ball takes it. A player
/// with no move stays put and counts as running.
pub const ODDS_RUN: u8 = 30;
/// Taken off the odds when the ball is a shot.
pub const SHOT_MALUS: u8 = 10;

/// Stands in for the missing side's player in a [`Clash`] record of an
/// interception (only one player was on the cell).
pub const NO_PLAYER: u8 = 15;

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Side {
    Team1,
    Team2,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Team1 => Side::Team2,
            Side::Team2 => Side::Team1,
        }
    }
}

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MoveType {
    Pass,
    Tackle,
    Run,
    Shot,
}

impl MoveType {
    /// Reach when no role applies.
    pub fn distance(self) -> i32 {
        match self {
            MoveType::Pass => DISTANCE_PASS,
            MoveType::Shot => DISTANCE_SHOT,
            MoveType::Run => DISTANCE_RUN,
            MoveType::Tackle => DISTANCE_TACKLE,
        }
    }

    /// Pass and shot move the ball, not the player.
    pub fn moves_ball(self) -> bool {
        matches!(self, MoveType::Pass | MoveType::Shot)
    }
}

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Role {
    Keeper,
    Defender,
    Midfielder,
    Forward,
}

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Pos {
    pub x: u8,
    pub y: u8,
}

impl Pos {
    pub const fn new(x: u8, y: u8) -> Self {
        Pos { x, y }
    }
}

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Move {
    pub player_id: u8,
    pub move_type: MoveType,
    pub from: Pos,
    pub to: Pos,
}

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Board {
    pub team1: Vec<Pos>,
    pub team2: Vec<Pos>,
    pub ball: Pos,
    pub ball_owner: Option<Side>,
    /// Set while a penalty kick is the next turn: the side that shoots. See
    /// `crate::penalty`.
    #[serde(default)]
    pub penalty: Option<Side>,
    /// Formation ids, which give each player's role; `None` means 0.
    #[serde(default)]
    pub formation1: Option<u8>,
    #[serde(default)]
    pub formation2: Option<u8>,
    /// Players who may not tackle this turn: bit `id` for team 1, bit
    /// `8 + id` for team 2. `None` when nobody is off balance.
    #[serde(default)]
    pub off_balance: Option<u16>,
}

#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum FrameKind {
    StartPositions,
    Move,
    /// Team 1 scored.
    GoalTeam1,
    /// Team 2 scored.
    GoalTeam2,
    /// A team ended the turn with 3+ players in a line; the board shows the line.
    Foul,
    /// Players moved to the penalty formation; the next turn is the kick.
    PenaltyPositions,
}

/// One rendered step of a turn, used by the frontend to animate it.
#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Frame {
    pub kind: FrameKind,
    pub board: Board,
}

/// A contest for the ball and its result, recorded so a turn can be replayed
/// under any later rules. Either a duel (players of both teams on the ball's
/// cell) or an interception (one defender in the path of a pass or shot;
/// the other side's player is `NO_PLAYER`).
#[cfg_attr(feature = "candid", derive(candid::CandidType))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Clash {
    /// Index of the resolution step (loop iteration) the clash happened in.
    pub step: u8,
    pub team1_player: u8,
    pub team2_player: u8,
    pub winner: Side,
    /// The roll (0..=99) that decided it: the challenger wins when
    /// `roll < chance`, otherwise the other side does. 0 when not recorded.
    pub roll: u8,
    /// The chance (in %) the challenger needed. 0 means "not recorded" (turns
    /// stored before rolls were kept, or a contest replayed with no record);
    /// every real contest has at least 20. A penalty save is recorded as
    /// chance 100, roll 0: the keeper always wins.
    pub chance: u8,
}

/// Where clash results come from.
pub enum ClashSource<'a> {
    /// Live play: a roll 0..=99 against the odds decides each contest.
    Roll(&'a mut dyn FnMut() -> u8),
    /// Replay of a stored turn: recorded winners, matched by
    /// (step, team 1 player, team 2 player). A contest with no record (the
    /// rules changed since) goes to the side that held the ball before it in
    /// a duel, and to the defender in an interception.
    Replay(&'a [Clash]),
}

pub struct ResolveOptions<'a> {
    pub clashes: ClashSource<'a>,
    /// Build `TurnOutcome::frames`; live resolution skips them.
    pub collect_frames: bool,
    /// Formation ids, used for the kick-off after a goal.
    pub formation1: u8,
    pub formation2: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnOutcome {
    /// Every intermediate state; the last one is the new board. Empty when
    /// frames were not collected.
    pub frames: Vec<Frame>,
    pub board: Board,
    /// The team that scored this turn, if any.
    pub goal: Option<Side>,
    /// Every contest of the turn, in order, with its winner.
    pub clashes: Vec<Clash>,
    /// The side that ended the turn with 3+ players in a line, so the other
    /// side takes a penalty next turn (`board.penalty` is then set).
    pub foul: Option<Side>,
    /// Player ids of the fouling side that formed the line.
    pub foul_players: Vec<u8>,
    /// True when this turn was a penalty kick.
    pub was_penalty: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MoveError {
    pub side: Side,
    pub player_id: Option<u8>,
    pub message: String,
}

impl core::fmt::Display for MoveError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self.player_id {
            Some(id) => write!(f, "{:?} player {}: {}", self.side, id, self.message),
            None => write!(f, "{:?}: {}", self.side, self.message),
        }
    }
}

fn err(side: Side, player_id: Option<u8>, message: impl Into<String>) -> MoveError {
    MoveError { side, player_id, message: message.into() }
}

// ---------------------------------------------------------------- formations

/// Number of known formations; ids from `0..FORMATIONS` are defined, any other
/// id falls back to 0.
pub const FORMATIONS: u8 = 4;

/// Formation names, by id: 2-2-1 Balanced, 3-1-1 Wall, 1-3-1 Diamond,
/// 2-1-2 Twin strikers.
pub const FORMATION_NAMES: [&str; FORMATIONS as usize] = ["2-2-1", "3-1-1", "1-3-1", "2-1-2"];

fn formation_id(formation: u8) -> usize {
    if formation < FORMATIONS {
        formation as usize
    } else {
        0
    }
}

/// Role of every slot. Slot 0 is always the keeper and slot 5 always a
/// forward (the kick-off taker and penalty kicker).
pub fn formation_roles(formation: u8) -> [Role; PLAYERS_PER_TEAM] {
    use Role::*;
    match formation_id(formation) {
        1 => [Keeper, Defender, Defender, Defender, Midfielder, Forward],
        2 => [Keeper, Defender, Midfielder, Midfielder, Midfielder, Forward],
        3 => [Keeper, Defender, Defender, Midfielder, Forward, Forward],
        _ => [Keeper, Defender, Defender, Midfielder, Midfielder, Forward],
    }
}

/// Team 1's kick-off cells by slot; team 2 mirrors them (x -> 16 - x). Every
/// role stands on its own column, and players sharing a column have a gap
/// between them, so no kick-off has 3 players on adjacent cells.
fn formation_cells(has_ball: bool, formation: u8) -> [(u8, u8); PLAYERS_PER_TEAM] {
    match (formation_id(formation), has_ball) {
        (1, true) => [(1, 5), (4, 2), (4, 5), (4, 8), (6, 5), (8, 5)],
        (1, false) => [(1, 5), (3, 2), (3, 5), (3, 8), (5, 5), (6, 5)],
        (2, true) => [(1, 5), (4, 5), (6, 2), (6, 5), (6, 8), (8, 5)],
        (2, false) => [(1, 5), (3, 5), (5, 2), (5, 5), (5, 8), (6, 5)],
        (3, true) => [(1, 5), (4, 2), (4, 8), (6, 5), (8, 2), (8, 5)],
        (3, false) => [(1, 5), (3, 2), (3, 8), (5, 5), (6, 3), (6, 7)],
        (_, true) => [(1, 5), (4, 2), (4, 8), (6, 3), (6, 7), (8, 5)],
        (_, false) => [(1, 5), (3, 2), (3, 8), (5, 3), (5, 7), (6, 5)],
    }
}

/// One team's kick-off positions in a formation. The team with the ball has
/// slot 5 on the centre spot (8, 5).
fn formation_positions(side: Side, has_ball: bool, formation: u8) -> Vec<Pos> {
    formation_cells(has_ball, formation)
        .iter()
        .map(|&(x, y)| match side {
            Side::Team1 => Pos::new(x, y),
            Side::Team2 => Pos::new((FIELD_WIDTH + 1) as u8 - x, y),
        })
        .collect()
}

/// Kick-off positions with each team's formation.
pub fn start_positions_for(team_with_ball: Side, formation1: u8, formation2: u8) -> Board {
    Board {
        team1: formation_positions(Side::Team1, team_with_ball == Side::Team1, formation1),
        team2: formation_positions(Side::Team2, team_with_ball == Side::Team2, formation2),
        ball: Pos::new(8, 5),
        ball_owner: Some(team_with_ball),
        penalty: None,
        formation1: Some(formation_id(formation1) as u8),
        formation2: Some(formation_id(formation2) as u8),
        off_balance: None,
    }
}

/// Kick-off positions in the default formation.
pub fn start_positions(team_with_ball: Side) -> Board {
    start_positions_for(team_with_ball, 0, 0)
}

/// A new game starts with team 1 (the side that sent the invite) on the ball,
/// as in the v1 contract.
pub fn new_game_board_for(formation1: u8, formation2: u8) -> Board {
    start_positions_for(Side::Team1, formation1, formation2)
}

pub fn new_game_board() -> Board {
    new_game_board_for(0, 0)
}

// --------------------------------------------------------------------- roles

pub fn formation_of(board: &Board, side: Side) -> u8 {
    match side {
        Side::Team1 => board.formation1.unwrap_or(0),
        Side::Team2 => board.formation2.unwrap_or(0),
    }
}

/// The role of a player on this board.
pub fn role_of(board: &Board, side: Side, player_id: u8) -> Role {
    formation_roles(formation_of(board, side))[(player_id as usize).min(PLAYERS_PER_TEAM - 1)]
}

/// How far a role reaches with a move; 0 means the role cannot make it.
pub fn reach(role: Role, move_type: MoveType) -> i32 {
    use Role::*;
    match (move_type, role) {
        (MoveType::Run, _) => DISTANCE_RUN,
        (MoveType::Shot, Forward) => 5,
        (MoveType::Shot, Midfielder) => 4,
        (MoveType::Shot, Defender) => 2,
        (MoveType::Shot, Keeper) => 0,
        (MoveType::Pass, Forward) => 3,
        (MoveType::Pass, Midfielder) => 5,
        (MoveType::Pass, Defender) => 3,
        (MoveType::Pass, Keeper) => 2,
        (MoveType::Tackle, Forward) => 0,
        (MoveType::Tackle, Midfielder) => 1,
        (MoveType::Tackle, Defender) => 2,
        (MoveType::Tackle, Keeper) => 2,
    }
}

/// The column of a team's own goal line.
pub fn goal_line_x(side: Side) -> u8 {
    match side {
        Side::Team1 => 1,
        Side::Team2 => FIELD_WIDTH as u8,
    }
}

/// Whether a tackle from `from` may end on `to` (a straight or diagonal line
/// is assumed). `to == from` is a "tackle here": the player stays and contests
/// the cell with tackle odds. A keeper's 2-cell tackle only runs along its own
/// goal line.
pub fn tackle_reaches(role: Role, side: Side, from: Pos, to: Pos) -> bool {
    let dx = to.x as i32 - from.x as i32;
    let dy = to.y as i32 - from.y as i32;
    let steps = dx.abs().max(dy.abs());
    let max = reach(role, MoveType::Tackle);
    if max < 1 || steps > max {
        return false;
    }
    if role == Role::Keeper && steps == 2 {
        let line = goal_line_x(side);
        return dx == 0 && from.x == line;
    }
    true
}

/// A midfielder is off balance after any moving tackle, a defender after a
/// 2-cell one. A tackle here (0 steps) never unbalances.
pub fn tackle_unbalances(role: Role, steps: i32) -> bool {
    match role {
        Role::Midfielder => steps >= 1, // a tackle here (0) does not
        Role::Defender => steps >= 2,
        _ => false,
    }
}

fn off_bit(side: Side, player_id: u8) -> u16 {
    1u16 << (player_id as u16 + if side == Side::Team2 { 8 } else { 0 })
}

/// Whether the player may not tackle this turn.
pub fn is_off_balance(board: &Board, side: Side, player_id: u8) -> bool {
    board.off_balance.unwrap_or(0) & off_bit(side, player_id) != 0
}

/// The chance (in %) that a player takes the ball, given the move it made.
/// A player with no move stays put and counts as running.
pub fn win_chance(_role: Role, move_type: Option<MoveType>) -> u8 {
    match move_type {
        Some(MoveType::Tackle) => ODDS_TACKLE,
        _ => ODDS_RUN,
    }
}

/// Whether `pos` is a cell of the net `side` shoots at (the opponent's goal).
pub fn is_opponent_net(side: Side, pos: Pos) -> bool {
    gate_at(pos) == Some(side.other())
}

// ---------------------------------------------------------------- geometry

pub fn is_in_gates(x: i32, y: i32) -> bool {
    (x == 0 || x == FIELD_WIDTH + 1) && (3..=7).contains(&y)
}

fn in_field(x: i32, y: i32) -> bool {
    (1..=FIELD_WIDTH).contains(&x) && (0..FIELD_HEIGHT).contains(&y)
}

/// The gate the ball is in: `Team1` means team 1's own gate (x = 0), so team 2 scores.
pub fn gate_at(pos: Pos) -> Option<Side> {
    let (x, y) = (pos.x as i32, pos.y as i32);
    if !is_in_gates(x, y) {
        return None;
    }
    if x == 0 {
        Some(Side::Team1)
    } else {
        Some(Side::Team2)
    }
}

/// All cells from `from` (exclusive) towards `to` (inclusive) along a straight
/// or diagonal line, stopping at the field edge. Only a shot may enter a gate.
pub fn path(from: Pos, to: Pos, move_type: MoveType) -> Vec<Pos> {
    path_to(from, to.x as i32, to.y as i32, move_type)
}

pub(crate) fn path_to(from: Pos, tx: i32, ty: i32, move_type: MoveType) -> Vec<Pos> {
    let (fx, fy) = (from.x as i32, from.y as i32);
    let dx = tx - fx;
    let dy = ty - fy;
    let step_x = dx.signum();
    let step_y = dy.signum();
    let steps = dx.abs().max(dy.abs());
    let mut cells = Vec::new();
    for i in 1..=steps {
        let x = fx + step_x * i;
        let y = fy + step_y * i;
        if in_field(x, y) || (move_type == MoveType::Shot && is_in_gates(x, y)) {
            cells.push(Pos::new(x as u8, y as u8));
        } else {
            break;
        }
    }
    cells
}

/// Every cell a player could end a move of this type on, ignoring other
/// players: reach by role, the keeper's goal-line rule, field edges. The
/// player's own cell is a target only for a tackle (a "tackle here", for roles
/// that can tackle) and for the penalty keeper's save; a shot only ends in the
/// opponent's net.
pub fn move_targets(board: &Board, side: Side, player_id: u8, move_type: MoveType) -> Vec<Pos> {
    let team = team_of(board, side);
    let Some(&current) = team.get(player_id as usize) else {
        return Vec::new();
    };
    if let Some(shooter) = board.penalty {
        let allowed = if side == shooter { crate::penalty::penalty_targets(shooter) } else { crate::penalty::keeper_cells(shooter) };
        return allowed.to_vec();
    }
    let role = role_of(board, side, player_id);
    let d = reach(role, move_type);
    let mut cells = Vec::new();
    if move_type == MoveType::Tackle && tackle_reaches(role, side, current, current) {
        cells.push(current);
    }
    for (sx, sy) in [(0, -1), (1, 0), (0, 1), (-1, 0), (-1, -1), (1, -1), (-1, 1), (1, 1)] {
        for cell in path_to(current, current.x as i32 + sx * d, current.y as i32 + sy * d, move_type) {
            if move_type == MoveType::Tackle && !tackle_reaches(role, side, current, cell) {
                continue;
            }
            if move_type == MoveType::Shot && !is_opponent_net(side, cell) {
                continue;
            }
            if !cells.contains(&cell) {
                cells.push(cell);
            }
        }
    }
    cells
}

pub fn team_of(board: &Board, side: Side) -> &Vec<Pos> {
    match side {
        Side::Team1 => &board.team1,
        Side::Team2 => &board.team2,
    }
}

/// The player currently holding the ball, if the ball sits on a player.
/// When players of both teams share the ball's cell (after a clash), the
/// recorded `ball_owner` decides who holds it; without an owner team 2 wins
/// the tie, as in v1 `restoreState`.
pub fn ball_holder(board: &Board) -> Option<(Side, u8)> {
    let t1 = board.team1.iter().position(|p| *p == board.ball).map(|i| (Side::Team1, i as u8));
    let t2 = board.team2.iter().position(|p| *p == board.ball).map(|i| (Side::Team2, i as u8));
    match (t1, t2) {
        (Some(h1), Some(_)) if board.ball_owner == Some(Side::Team1) => Some(h1),
        (_, Some(h2)) => Some(h2),
        (h1, None) => h1,
    }
}

/// Move types a player may choose: the ball holder can run, pass or shoot (if
/// the role can); everyone else can run or tackle (if the role can and the
/// player is not off balance). A player with no move stays put.
pub fn modes_for(board: &Board, side: Side, player_id: u8) -> Vec<MoveType> {
    // Penalty kick: only the kicker shoots and the defending keeper tackles
    // to one of the three goal-line cells (staying put is a tackle too).
    if let Some(shooter) = board.penalty {
        return match (side == shooter, player_id) {
            (true, crate::penalty::PENALTY_KICKER) => vec![MoveType::Shot],
            (false, crate::penalty::PENALTY_KEEPER) => vec![MoveType::Tackle],
            _ => Vec::new(),
        };
    }
    let role = role_of(board, side, player_id);
    let mut modes = vec![MoveType::Run];
    if ball_holder(board) == Some((side, player_id)) && board.ball_owner == Some(side) {
        modes.push(MoveType::Pass);
        if reach(role, MoveType::Shot) > 0 {
            modes.push(MoveType::Shot);
        }
    } else if reach(role, MoveType::Tackle) > 0 && !is_off_balance(board, side, player_id) {
        modes.push(MoveType::Tackle);
    }
    modes
}

/// Validates one team's moves for a turn against the current board.
///
/// The move must start where the player stands, be one the player may make
/// (role and off balance), end on a cell its role reaches along a straight or
/// diagonal line, and only the ball holder may pass or shoot.
pub fn validate_moves(board: &Board, side: Side, moves: &[Move]) -> Result<(), MoveError> {
    if let Some(shooter) = board.penalty {
        return crate::penalty::validate_penalty_moves(board, shooter, side, moves);
    }
    if moves.len() > PLAYERS_PER_TEAM {
        return Err(err(side, None, "at most one move per player"));
    }
    let team = team_of(board, side);
    if team.len() != PLAYERS_PER_TEAM {
        return Err(err(side, None, "board is corrupt"));
    }
    let holder = ball_holder(board);
    let mut seen = [false; PLAYERS_PER_TEAM];
    let mut ball_moves = 0;
    let mut destinations: Vec<Pos> = Vec::new();

    for m in moves {
        let id = m.player_id;
        let pid = Some(id);
        if id as usize >= PLAYERS_PER_TEAM {
            return Err(err(side, pid, "unknown player"));
        }
        if seen[id as usize] {
            return Err(err(side, pid, "player already made a move"));
        }
        seen[id as usize] = true;
        if team[id as usize] != m.from {
            return Err(err(side, pid, "move does not start at the player's position"));
        }

        if m.move_type.moves_ball() {
            if holder != Some((side, id)) || board.ball_owner != Some(side) {
                return Err(err(side, pid, "only the player with the ball can pass or shoot"));
            }
            ball_moves += 1;
        }
        if !modes_for(board, side, id).contains(&m.move_type) {
            let why = if m.move_type == MoveType::Tackle && is_off_balance(board, side, id) {
                "player is off balance and cannot tackle this turn".to_string()
            } else {
                format!("a {:?} cannot {:?}", role_of(board, side, id), m.move_type)
            };
            return Err(err(side, pid, why));
        }

        let dx = m.to.x as i32 - m.from.x as i32;
        let dy = m.to.y as i32 - m.from.y as i32;
        let steps = dx.abs().max(dy.abs());
        if !(dx == 0 || dy == 0 || dx.abs() == dy.abs()) {
            return Err(err(side, pid, "moves must be straight or diagonal"));
        }
        let max = reach(role_of(board, side, id), m.move_type);
        let min = if m.move_type == MoveType::Tackle { 0 } else { 1 };
        if steps < min || steps > max {
            let why = if m.move_type == MoveType::Tackle {
                format!("Tackle distance must be 0..={} (0 tackles in place)", max)
            } else {
                format!("{:?} distance must be 1..={} (only a tackle may target the player's own cell)", m.move_type, max)
            };
            return Err(err(side, pid, why));
        }
        // A tackle here has an empty path and stays on its own (in-field) cell.
        if steps > 0 && path(m.from, m.to, m.move_type).last() != Some(&m.to) {
            return Err(err(side, pid, "target is outside the field"));
        }
        if m.move_type == MoveType::Tackle && !tackle_reaches(role_of(board, side, id), side, m.from, m.to) {
            return Err(err(side, pid, "a keeper's 2-cell tackle only runs along its goal line"));
        }
        if m.move_type == MoveType::Shot && !is_opponent_net(side, m.to) {
            return Err(err(side, pid, "a shot must end in the opponent's net"));
        }

        if !m.move_type.moves_ball() {
            if destinations.contains(&m.to) {
                return Err(err(side, pid, "two players cannot move to the same cell"));
            }
            destinations.push(m.to);
        }
    }
    if ball_moves > 1 {
        return Err(err(side, None, "only one pass or shot per turn"));
    }

    // A run or tackle may not end on a teammate who stays where they are.
    for m in moves.iter().filter(|m| !m.move_type.moves_ball()) {
        if m.to == m.from {
            continue;
        }
        for (i, p) in team.iter().enumerate() {
            let moving_away = moves.iter().any(|o| o.player_id as usize == i && !o.move_type.moves_ball() && o.to != o.from);
            if *p == m.to && !moving_away {
                return Err(err(side, Some(m.player_id), "cell is taken by a teammate"));
            }
        }
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PathKey {
    Player(Side, u8),
}

/// Decides one contest: `side` wins when the roll is below `chance` (in %).
/// `fallback` is used when replaying a turn that has no record of it.
/// Returns the clash as it is recorded: a replay keeps the stored roll and
/// chance (0 when the record has none).
fn decide(clashes: &mut ClashSource<'_>, step: u8, p1: u8, p2: u8, side: Side, chance: u8, fallback: Side) -> Clash {
    match clashes {
        ClashSource::Roll(next_roll) => {
            let roll = next_roll() % 100;
            let winner = if roll < chance { side } else { side.other() };
            Clash { step, team1_player: p1, team2_player: p2, winner, roll, chance }
        }
        ClashSource::Replay(recorded) => recorded
            .iter()
            .find(|c| c.step == step && c.team1_player == p1 && c.team2_player == p2)
            .copied()
            .unwrap_or(Clash { step, team1_player: p1, team2_player: p2, winner: fallback, roll: 0, chance: 0 }),
    }
}

/// Resolves one simultaneous turn. Moves must already be validated.
///
/// Every player moves one cell per step at the same time, then the ball. A
/// contest for the ball is decided by `options.clashes`: live play rolls (the
/// backend derives the rolls from the IC's `raw_rand`), a replay reuses the
/// recorded winners. A replay does not validate the moves either.
///
/// - Duel: players of both teams on the ball's cell. Against a holder who
///   (running, passing or staying put: all count as running), the other
///   player takes the ball with its `win_chance`. For a loose ball two equal
///   moves are 50/50 and a tackle beats a run 80/20. The winner carries on
///   with the ball, the loser stays. Every roll is recorded on the [`Clash`].
/// - Interception: a pass or shot reaches a cell with only an opponent on it.
///   The opponent takes it with its `win_chance` (10 less against a shot);
///   otherwise the ball carries on, one cell past its target if it was going
///   to stop there.
pub fn resolve_turn(board: &Board, team1_moves: &[Move], team2_moves: &[Move], mut options: ResolveOptions<'_>) -> TurnOutcome {
    let collect = options.collect_frames;
    let (f1, f2) = (options.formation1, options.formation2);
    let mut b = board.clone();
    let was_penalty = b.penalty.take().is_some();
    // Last turn's off balance only lasts for this turn's planning.
    b.off_balance = None;
    // v1 `restoreState`: the player standing on the ball holds it.
    let mut holder: Option<(Side, u8)> = ball_holder(&b);
    if let Some((side, _)) = holder {
        b.ball_owner = Some(side);
    }

    let mut paths: Vec<(PathKey, Vec<Pos>, MoveType)> = Vec::new();
    // The ball's path, its type and its direction.
    let mut ball: Option<(Vec<Pos>, MoveType, (i32, i32))> = None;
    let mut off_next: u16 = 0;
    for (side, moves) in [(Side::Team1, team1_moves), (Side::Team2, team2_moves)] {
        for m in moves {
            if m.move_type.moves_ball() {
                let dir = ((m.to.x as i32 - m.from.x as i32).signum(), (m.to.y as i32 - m.from.y as i32).signum());
                ball = Some((path(m.from, m.to, m.move_type), m.move_type, dir));
                continue;
            }
            let key = PathKey::Player(side, m.player_id);
            paths.retain(|(k, _, _)| *k != key);
            paths.push((key, path(m.from, m.to, m.move_type), m.move_type));
            if m.move_type == MoveType::Tackle {
                let steps = (m.to.x as i32 - m.from.x as i32).abs().max((m.to.y as i32 - m.from.y as i32).abs());
                if tackle_unbalances(role_of(board, side, m.player_id), steps) {
                    off_next |= off_bit(side, m.player_id);
                }
            }
        }
    }

    let move_type_of = |paths: &Vec<(PathKey, Vec<Pos>, MoveType)>, side: Side, id: u8| {
        paths.iter().find(|(k, _, _)| *k == PathKey::Player(side, id)).map(|(_, _, t)| *t)
    };

    let mut frames: Vec<Frame> = Vec::new();
    let mut clashes: Vec<Clash> = Vec::new();
    let mut goal = None;
    let mut ball_path_active = true;

    let mut i = 0usize;
    'steps: loop {
        let players_len = paths.iter().map(|(_, p, _)| p.len()).max().unwrap_or(0);
        let ball_len = if ball_path_active { ball.as_ref().map_or(0, |(p, _, _)| p.len()) } else { 0 };
        if i >= players_len.max(ball_len) {
            break;
        }
        let step = i as u8;
        let mut ball_moved = false;
        let mut in_flight = false;
        // Cells players stepped onto this step: reaching a resting ball takes it.
        let mut reached: Vec<Pos> = Vec::new();

        for side in [Side::Team1, Side::Team2] {
            for id in 0..PLAYERS_PER_TEAM as u8 {
                if let Some((_, p, _)) = paths.iter().find(|(k, _, _)| *k == PathKey::Player(side, id)) {
                    if let Some(&cell) = p.get(i) {
                        match side {
                            Side::Team1 => b.team1[id as usize] = cell,
                            Side::Team2 => b.team2[id as usize] = cell,
                        }
                        reached.push(cell);
                        if holder == Some((side, id)) {
                            b.ball = cell;
                            ball_moved = true;
                        }
                    }
                }
            }
        }

        if ball_path_active {
            if let Some((p, _, _)) = &ball {
                if let Some(&cell) = p.get(i) {
                    b.ball = cell;
                    ball_moved = true;
                    in_flight = true;

                    if let Some(gate) = gate_at(cell) {
                        let scorer = gate.other();
                        if collect {
                            frames.push(Frame {
                                kind: if scorer == Side::Team1 { FrameKind::GoalTeam1 } else { FrameKind::GoalTeam2 },
                                board: b.clone(),
                            });
                        }
                        goal = Some(scorer);
                        // The team that conceded kicks off.
                        b = start_positions_for(gate, f1, f2);
                        if collect {
                            frames.push(Frame { kind: FrameKind::StartPositions, board: b.clone() });
                        }
                        break 'steps;
                    }
                }
            }
        }

        if ball_moved || reached.contains(&b.ball) {
            let t1 = b.team1.iter().position(|p| *p == b.ball).map(|i| i as u8);
            let t2 = b.team2.iter().position(|p| *p == b.ball).map(|i| i as u8);
            let previous_owner = b.ball_owner;
            match (t1, t2) {
                (Some(p1), Some(p2)) => {
                    let c1 = win_chance(role_of(&b, Side::Team1, p1), move_type_of(&paths, Side::Team1, p1));
                    let c2 = win_chance(role_of(&b, Side::Team2, p2), move_type_of(&paths, Side::Team2, p2));
                    // The challenger and its chance: against the holder, the
                    // other player; for a loose ball, the stronger move.
                    // A holder who stays put defends like a runner.
                    let (challenger, chance) = if holder == Some((Side::Team1, p1)) {
                        (Side::Team2, c2)
                    } else if holder == Some((Side::Team2, p2)) {
                        (Side::Team1, c1)
                    } else if c1 == c2 {
                        (Side::Team1, 50)
                    } else if c1 > c2 {
                        (Side::Team1, ODDS_TACKLE)
                    } else {
                        (Side::Team2, ODDS_TACKLE)
                    };
                    let fallback = holder.map_or(Side::Team1, |(side, _)| side);
                    let clash = decide(&mut options.clashes, step, p1, p2, challenger, chance, fallback);
                    let winner = clash.winner;
                    clashes.push(clash);
                    holder = Some(match winner {
                        Side::Team1 => (Side::Team1, p1),
                        Side::Team2 => (Side::Team2, p2),
                    });
                    b.ball_owner = Some(winner);
                    ball_path_active = false;
                }
                (Some(_), None) | (None, Some(_)) => {
                    let (side, id) = match (t1, t2) {
                        (Some(p1), None) => (Side::Team1, p1),
                        (None, Some(p2)) => (Side::Team2, p2),
                        _ => unreachable!(),
                    };
                    let mut takes = true;
                    if in_flight && previous_owner == Some(side.other()) {
                        // An interception. If the ball would stop on this
                        // cell, a miss lets it roll one cell further; with no
                        // cell left, the defender simply takes it.
                        let (p, kind, dir) = ball.as_mut().expect("in flight");
                        let mut can_pass = p.len() > i + 1;
                        if !can_pass {
                            let (nx, ny) = (b.ball.x as i32 + dir.0, b.ball.y as i32 + dir.1);
                            if in_field(nx, ny) || (*kind == MoveType::Shot && is_in_gates(nx, ny)) {
                                p.push(Pos::new(nx as u8, ny as u8));
                                can_pass = true;
                            }
                        }
                        let (p1, p2) = match side {
                            Side::Team1 => (id, NO_PLAYER),
                            Side::Team2 => (NO_PLAYER, id),
                        };
                        if can_pass && was_penalty {
                            // A penalty save is certain: no roll, recorded as chance 100.
                            clashes.push(Clash { step, team1_player: p1, team2_player: p2, winner: side, roll: 0, chance: 100 });
                        } else if can_pass {
                            let malus = if *kind == MoveType::Shot { SHOT_MALUS } else { 0 };
                            let chance = win_chance(role_of(&b, side, id), move_type_of(&paths, side, id)).saturating_sub(malus);
                            let clash = decide(&mut options.clashes, step, p1, p2, side, chance, side);
                            takes = clash.winner == side;
                            clashes.push(clash);
                        }
                    }
                    if takes {
                        holder = Some((side, id));
                        b.ball_owner = Some(side);
                        if previous_owner == Some(side.other()) {
                            ball_path_active = false;
                        }
                    }
                }
                (None, None) => {}
            }
        }

        if collect {
            frames.push(Frame { kind: FrameKind::Move, board: b.clone() });
        }
        i += 1;
    }

    if collect && frames.is_empty() {
        // Nobody moved: nothing moves, but the turn still counts.
        frames.push(Frame { kind: FrameKind::Move, board: b.clone() });
    }
    if goal.is_none() && off_next != 0 {
        b.off_balance = Some(off_next);
        if let Some(last) = frames.last_mut() {
            last.board.off_balance = b.off_balance;
        }
    }

    // Line-up foul: checked on the final board of a normal turn. A goal has
    // already reset the board, and the penalty formation has no lines.
    let mut foul = None;
    let mut foul_players = Vec::new();
    if goal.is_none() && !was_penalty {
        if let Some((side, ids)) = crate::penalty::line_foul(&b) {
            if collect {
                frames.push(Frame { kind: FrameKind::Foul, board: b.clone() });
            }
            b = crate::penalty::penalty_board_for(side.other(), b.formation1, b.formation2);
            if collect {
                frames.push(Frame { kind: FrameKind::PenaltyPositions, board: b.clone() });
            }
            foul = Some(side);
            foul_players = ids;
        }
    }
    TurnOutcome { frames, board: b, goal, clashes, foul, foul_players, was_penalty }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mv(player_id: u8, move_type: MoveType, from: (u8, u8), to: (u8, u8)) -> Move {
        Move { player_id, move_type, from: Pos::new(from.0, from.1), to: Pos::new(to.0, to.1) }
    }

    fn live(roll: &mut dyn FnMut() -> u8) -> ResolveOptions<'_> {
        ResolveOptions { clashes: ClashSource::Roll(roll), collect_frames: true, formation1: 0, formation2: 0 }
    }

    fn replay(clashes: &[Clash], collect_frames: bool) -> ResolveOptions<'_> {
        ResolveOptions { clashes: ClashSource::Replay(clashes), collect_frames, formation1: 0, formation2: 0 }
    }

    fn no_rolls() -> impl FnMut() -> u8 {
        || panic!("no roll expected")
    }

    /// Rolls the given values in order.
    fn rolls(values: &[u8]) -> impl FnMut() -> u8 + '_ {
        let mut i = 0;
        move || {
            let v = values[i];
            i += 1;
            v
        }
    }

    // Formation 0 kick-off, team 1 on the ball:
    // team 1: GK 1,5  DF 4,2 4,8  MF 6,3 6,7  FW 8,5 (ball)
    // team 2: GK 15,5 DF 13,2 13,8 MF 11,3 11,7 FW 10,5

    #[test]
    fn start_board_has_forward_on_ball() {
        let b = new_game_board();
        assert_eq!(ball_holder(&b), Some((Side::Team1, 5)));
        assert_eq!(b.ball_owner, Some(Side::Team1));
        assert_eq!(role_of(&b, Side::Team1, 5), Role::Forward);
        assert_eq!(role_of(&b, Side::Team2, 0), Role::Keeper);
    }

    #[test]
    fn every_formation_kicks_off_cleanly() {
        for f in 0..FORMATIONS {
            let roles = formation_roles(f);
            assert_eq!(roles[0], Role::Keeper);
            assert_eq!(roles[5], Role::Forward);
            for side in [Side::Team1, Side::Team2] {
                let b = start_positions_for(side, f, f);
                assert_eq!(ball_holder(&b), Some((side, 5)), "formation {f}");
                for team in [&b.team1, &b.team2] {
                    // Every role on its own column.
                    for (i, p) in team.iter().enumerate() {
                        for (j, q) in team.iter().enumerate() {
                            if i != j {
                                assert_ne!(p, q);
                            }
                            if i != j && p.x == q.x {
                                assert_eq!(roles[i], roles[j], "formation {f}: roles share a column");
                            }
                        }
                    }
                    // No 3 players on adjacent cells in a row or column.
                    for p in team.iter() {
                        let has = |dx: i32, dy: i32| team.iter().any(|q| q.x as i32 == p.x as i32 + dx && q.y as i32 == p.y as i32 + dy);
                        assert!(!(has(1, 0) && has(2, 0)), "formation {f}: row of 3");
                        assert!(!(has(0, 1) && has(0, 2)), "formation {f}: column of 3");
                    }
                }
                // The team without the ball stays in its own half.
                let away = team_of(&b, side.other());
                assert!(away.iter().all(|p| (p.x as i32 - 8).abs() >= 2));
            }
        }
        // Unknown ids fall back to formation 0.
        assert_eq!(start_positions_for(Side::Team1, 9, 200), start_positions(Side::Team1));
    }

    #[test]
    fn path_stops_at_edge_and_only_a_shot_enters_the_gate() {
        assert_eq!(path(Pos::new(2, 5), Pos::new(0, 5), MoveType::Run), vec![Pos::new(1, 5)]);
        assert_eq!(path(Pos::new(2, 5), Pos::new(0, 5), MoveType::Shot), vec![Pos::new(1, 5), Pos::new(0, 5)]);
        assert_eq!(path(Pos::new(2, 5), Pos::new(0, 5), MoveType::Pass), vec![Pos::new(1, 5)]);
        // Outside gate posts the ball stops too.
        assert_eq!(path(Pos::new(2, 1), Pos::new(0, 1), MoveType::Shot), vec![Pos::new(1, 1)]);
    }

    #[test]
    fn validation_rejects_bad_moves() {
        let b = new_game_board();
        // Wrong start cell.
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Run, (5, 2), (6, 2))]).is_err());
        // Too far.
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Run, (4, 2), (7, 2))]).is_err());
        // Knight-like move.
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Run, (4, 2), (5, 4))]).is_err());
        // Pass without the ball.
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Pass, (4, 2), (6, 2))]).is_err());
        // Team 2 has no ball either.
        assert!(validate_moves(&b, Side::Team2, &[mv(5, MoveType::Shot, (10, 5), (6, 5))]).is_err());
        // Same player twice.
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Run, (4, 2), (5, 2)), mv(1, MoveType::Run, (4, 2), (4, 3))]).is_err());
        // Onto a teammate who stays.
        assert!(validate_moves(&b, Side::Team1, &[mv(3, MoveType::Run, (6, 3), (6, 5))]).is_ok());
        assert!(validate_moves(&b, Side::Team1, &[mv(4, MoveType::Run, (6, 7), (8, 5))]).is_err());
        // Two players to one cell.
        assert!(validate_moves(&b, Side::Team1, &[mv(3, MoveType::Run, (6, 3), (6, 5)), mv(4, MoveType::Run, (6, 7), (6, 5))]).is_err());
        // Only a tackle may target the player's own cell (tackle here); a run must move.
        assert!(validate_moves(&b, Side::Team1, &[mv(0, MoveType::Tackle, (1, 5), (1, 5))]).is_ok());
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Tackle, (4, 2), (4, 2))]).is_ok());
        assert!(validate_moves(&b, Side::Team1, &[mv(3, MoveType::Tackle, (6, 3), (6, 3))]).is_ok());
        assert!(validate_moves(&b, Side::Team2, &[mv(5, MoveType::Tackle, (10, 5), (10, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(1, MoveType::Run, (4, 2), (4, 2))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Pass, (8, 5), (8, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Shot, (8, 5), (8, 5))]).is_err());
        // Valid: forward passes, defender runs, the others have no move and stay.
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Pass, (8, 5), (8, 2)), mv(1, MoveType::Run, (4, 2), (6, 4))]).is_ok());
        // A turn with no moves at all is fine: everyone stays.
        assert!(validate_moves(&b, Side::Team1, &[]).is_ok());
    }

    #[test]
    fn reach_depends_on_the_role() {
        let b = new_game_board();
        let ok = |side, m: Move| validate_moves(&b, side, &[m]).is_ok();
        // Forward: shot 5, pass 3, no tackle.
        assert!(!ok(Side::Team1, mv(5, MoveType::Pass, (8, 5), (12, 5))));
        assert!(ok(Side::Team1, mv(5, MoveType::Pass, (8, 5), (11, 5))));
        assert!(!ok(Side::Team2, mv(5, MoveType::Tackle, (10, 5), (9, 5))));
        // Midfielder: tackle 1 only.
        assert!(ok(Side::Team2, mv(3, MoveType::Tackle, (11, 3), (10, 3))));
        assert!(!ok(Side::Team2, mv(3, MoveType::Tackle, (11, 3), (9, 3))));
        // Defender: tackle 2.
        assert!(ok(Side::Team2, mv(1, MoveType::Tackle, (13, 2), (11, 2))));
        // Keeper: 2-cell tackle only straight along its goal line.
        assert!(ok(Side::Team2, mv(0, MoveType::Tackle, (15, 5), (15, 3))));
        assert!(ok(Side::Team2, mv(0, MoveType::Tackle, (15, 5), (14, 4))));
        assert!(!ok(Side::Team2, mv(0, MoveType::Tackle, (15, 5), (13, 5))));
        assert!(!ok(Side::Team2, mv(0, MoveType::Tackle, (15, 5), (13, 3))));
        let mut off_line = b.clone();
        off_line.team2[0] = Pos::new(14, 5);
        assert!(validate_moves(&off_line, Side::Team2, &[mv(0, MoveType::Tackle, (14, 5), (14, 3))]).is_err());

        // Ball moves by role: a midfielder passes 5, a defender shoots 2, a keeper never shoots.
        let mut m = b.clone();
        m.ball = m.team1[3];
        assert!(validate_moves(&m, Side::Team1, &[mv(3, MoveType::Pass, (6, 3), (11, 3))]).is_ok());
        // Shots end in the net: a forward 5 away, a defender 2 away.
        let mut f = b.clone();
        f.team1[5] = Pos::new(11, 5);
        f.ball = Pos::new(11, 5);
        assert!(validate_moves(&f, Side::Team1, &[mv(5, MoveType::Shot, (11, 5), (16, 5))]).is_ok());
        f.team1[5] = Pos::new(10, 5);
        f.ball = Pos::new(10, 5);
        assert!(validate_moves(&f, Side::Team1, &[mv(5, MoveType::Shot, (10, 5), (16, 5))]).is_err());
        let mut d = b.clone();
        d.team1[1] = Pos::new(14, 5);
        d.ball = Pos::new(14, 5);
        assert!(validate_moves(&d, Side::Team1, &[mv(1, MoveType::Shot, (14, 5), (16, 5))]).is_ok());
        d.team1[1] = Pos::new(13, 5);
        d.ball = Pos::new(13, 5);
        assert!(validate_moves(&d, Side::Team1, &[mv(1, MoveType::Shot, (13, 5), (16, 5))]).is_err());
        let mut k = b.clone();
        k.ball = k.team1[0];
        assert!(validate_moves(&k, Side::Team1, &[mv(0, MoveType::Shot, (1, 5), (2, 5))]).is_err());
        assert!(validate_moves(&k, Side::Team1, &[mv(0, MoveType::Pass, (1, 5), (3, 5))]).is_ok());
        assert!(validate_moves(&k, Side::Team1, &[mv(0, MoveType::Pass, (1, 5), (4, 5))]).is_err());
    }

    #[test]
    fn a_pass_cannot_score() {
        let mut b = new_game_board();
        b.team1[5] = Pos::new(14, 5);
        b.ball = Pos::new(14, 5);
        b.team2[0] = Pos::new(15, 1);
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Pass, (14, 5), (16, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Shot, (14, 5), (16, 5))]).is_ok());
    }

    #[test]
    fn run_with_ball_carries_it() {
        let b = new_game_board();
        let out = resolve_turn(&b, &[mv(5, MoveType::Run, (8, 5), (8, 3))], &[mv(1, MoveType::Run, (13, 2), (12, 2))], live(&mut no_rolls()));
        assert_eq!(out.board.ball, Pos::new(8, 3));
        assert_eq!(out.board.team1[5], Pos::new(8, 3));
        assert_eq!(out.board.ball_owner, Some(Side::Team1));
        assert_eq!(out.frames.len(), 2);
        assert!(out.goal.is_none());
    }

    #[test]
    fn pass_to_open_cell_leaves_loose_ball_owned_by_passer_team() {
        let b = new_game_board();
        let out = resolve_turn(&b, &[mv(5, MoveType::Pass, (8, 5), (8, 2))], &[mv(1, MoveType::Run, (13, 2), (12, 2))], live(&mut no_rolls()));
        assert_eq!(out.board.ball, Pos::new(8, 2));
        assert_eq!(out.board.ball_owner, Some(Side::Team1));
    }

    #[test]
    fn interception_is_a_roll_on_the_defenders_move() {
        let b = new_game_board();
        // Team 2's forward runs into the lane at (9,5); team 1 passes along the row to (11,5).
        let t1 = [mv(5, MoveType::Pass, (8, 5), (11, 5))];
        let t2 = [mv(5, MoveType::Run, (10, 5), (9, 5))];
        // A run intercepts 30% of the time.
        let out = resolve_turn(&b, &t1, &t2, live(&mut || 29));
        assert_eq!(out.board.ball, Pos::new(9, 5));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
        assert_eq!(out.clashes, vec![Clash { step: 0, team1_player: NO_PLAYER, team2_player: 5, winner: Side::Team2, roll: 29, chance: 30 }]);
        // Otherwise the ball carries on to its target.
        let out = resolve_turn(&b, &t1, &t2, live(&mut || 30));
        assert_eq!(out.board.ball, Pos::new(11, 5));
        assert_eq!(out.board.ball_owner, Some(Side::Team1));
        assert_eq!(out.clashes[0].winner, Side::Team1);
        assert_eq!((out.clashes[0].roll, out.clashes[0].chance), (30, 30));

        // A midfielder who tackles in the lane stops it 80% of the time.
        let mut b = new_game_board();
        b.team2[3] = Pos::new(10, 4);
        let pass = [mv(5, MoveType::Pass, (8, 5), (11, 2)), mv(3, MoveType::Run, (6, 3), (7, 3))];
        let tackle = [mv(3, MoveType::Tackle, (10, 4), (10, 3))];
        let out = resolve_turn(&b, &pass, &tackle, live(&mut || 79));
        assert_eq!(out.board.ball, Pos::new(10, 3));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
        let out = resolve_turn(&b, &pass, &tackle, live(&mut || 80));
        assert_eq!(out.board.ball, Pos::new(11, 2));
    }

    #[test]
    fn a_missed_interception_on_the_target_lets_the_ball_roll_on() {
        let b = new_game_board();
        // Pass aimed at (10,5), where team 2's forward stays (no move counts as a run: 30%); a miss rolls the ball to (11,5).
        let t1 = [mv(5, MoveType::Pass, (8, 5), (10, 5))];
        let out = resolve_turn(&b, &t1, &[], live(&mut || 30));
        assert_eq!(out.board.ball, Pos::new(11, 5));
        assert_eq!(ball_holder(&out.board), None);
        assert_eq!(out.board.ball_owner, Some(Side::Team1));
        let out = resolve_turn(&b, &t1, &[], live(&mut || 29));
        assert_eq!(ball_holder(&out.board), Some((Side::Team2, 5)));
    }

    #[test]
    fn duel_with_the_carrier_uses_the_defenders_odds() {
        let mut b = new_game_board();
        b.team2[3] = Pos::new(9, 4); // a midfielder next to the carrier
        let t1 = [mv(5, MoveType::Run, (8, 5), (10, 5))];
        let t2 = [mv(3, MoveType::Tackle, (9, 4), (9, 5)), mv(5, MoveType::Run, (10, 5), (11, 5))];
        // Tackle wins 80%.
        let out = resolve_turn(&b, &t1, &t2, live(&mut || 79));
        assert_eq!(ball_holder(&out.board), Some((Side::Team2, 3)));
        assert_eq!(out.board.ball, Pos::new(9, 5));
        assert_eq!(out.clashes, vec![Clash { step: 0, team1_player: 5, team2_player: 3, winner: Side::Team2, roll: 79, chance: 80 }]);
        // Otherwise the carrier keeps the ball and runs on past the tackler.
        let out = resolve_turn(&b, &t1, &t2, live(&mut || 80));
        assert_eq!(ball_holder(&out.board), Some((Side::Team1, 5)));
        assert_eq!(out.board.ball, Pos::new(10, 5));

        // A run at the carrier wins 30%.
        let b = new_game_board();
        let t1 = [mv(5, MoveType::Run, (8, 5), (9, 5))];
        let t2 = [mv(5, MoveType::Run, (10, 5), (9, 5))];
        assert_eq!(resolve_turn(&b, &t1, &t2, live(&mut || 29)).board.ball_owner, Some(Side::Team2));
        assert_eq!(resolve_turn(&b, &t1, &t2, live(&mut || 30)).board.ball_owner, Some(Side::Team1));

        // A defender or forward with no move stays put and counts as a runner: 30%.
        let t1 = [mv(5, MoveType::Run, (8, 5), (9, 5))];
        for id in [1usize, 5] {
            let mut b = new_game_board();
            b.team2[id] = Pos::new(9, 5);
            assert_eq!(resolve_turn(&b, &t1, &[], live(&mut || 29)).board.ball_owner, Some(Side::Team2));
            assert_eq!(resolve_turn(&b, &t1, &[], live(&mut || 30)).board.ball_owner, Some(Side::Team1));
        }
    }

    #[test]
    fn loose_ball_duels() {
        let mut b = new_game_board();
        // Loose ball at (9,5) owned by team 1; team 1's forward and team 2's midfielder reach it.
        b.ball = Pos::new(9, 5);
        b.team1[5] = Pos::new(8, 5);
        b.team2[3] = Pos::new(10, 4);
        let run1 = [mv(5, MoveType::Run, (8, 5), (9, 5))];
        // Run vs run: 50/50.
        let run2 = [mv(3, MoveType::Run, (10, 4), (9, 5))];
        assert_eq!(ball_holder(&resolve_turn(&b, &run1, &run2, live(&mut || 49)).board), Some((Side::Team1, 5)));
        assert_eq!(ball_holder(&resolve_turn(&b, &run1, &run2, live(&mut || 50)).board), Some((Side::Team2, 3)));
        // Tackle vs run: the tackle wins 80%.
        let tackle2 = [mv(3, MoveType::Tackle, (10, 4), (9, 5))];
        assert_eq!(ball_holder(&resolve_turn(&b, &run1, &tackle2, live(&mut || 79)).board), Some((Side::Team2, 3)));
        assert_eq!(ball_holder(&resolve_turn(&b, &run1, &tackle2, live(&mut || 80)).board), Some((Side::Team1, 5)));
        // A carrier who stays put is no longer special: it defends like a runner,
        // so a tackle takes the ball 80% and a run 30%.
        let mut b = b.clone();
        b.team1[5] = Pos::new(9, 5);
        let stay: [Move; 0] = [];
        assert_eq!(ball_holder(&resolve_turn(&b, &stay, &tackle2, live(&mut || 79)).board), Some((Side::Team2, 3)));
        assert_eq!(ball_holder(&resolve_turn(&b, &stay, &tackle2, live(&mut || 80)).board), Some((Side::Team1, 5)));
        assert_eq!(ball_holder(&resolve_turn(&b, &stay, &run2, live(&mut || 29)).board), Some((Side::Team2, 3)));
        assert_eq!(ball_holder(&resolve_turn(&b, &stay, &run2, live(&mut || 30)).board), Some((Side::Team1, 5)));
        let out = resolve_turn(&b, &stay, &run2, live(&mut || 29));
        assert_eq!((out.clashes[0].roll, out.clashes[0].chance, out.clashes[0].winner), (29, 30, Side::Team2));
    }

    #[test]
    fn clash_winner_keeps_the_ball_next_turn() {
        // From kick-off both forwards run to (9,5); team 1 keeps it.
        let b = new_game_board();
        let out = resolve_turn(&b, &[mv(5, MoveType::Run, (8, 5), (9, 5))], &[mv(5, MoveType::Run, (10, 5), (9, 5))], live(&mut || 90));
        let b = out.board;
        assert_eq!(b.ball_owner, Some(Side::Team1));
        assert_eq!(ball_holder(&b), Some((Side::Team1, 5)));
        // Team 1 may pass; team 2 may not.
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Pass, (9, 5), (9, 3))]).is_ok());
        assert!(validate_moves(&b, Side::Team2, &[mv(5, MoveType::Pass, (9, 5), (9, 7))]).is_err());
        // Keepers holding don't hand the ball to team 2.
        let out = resolve_turn(&b, &[], &[], live(&mut no_rolls()));
        assert_eq!(out.board.ball_owner, Some(Side::Team1));
        assert_eq!(ball_holder(&out.board), Some((Side::Team1, 5)));
    }

    #[test]
    fn reaching_a_resting_ball_takes_possession() {
        // Team 1 passes to the empty (9,5).
        let b = new_game_board();
        let out = resolve_turn(&b, &[mv(5, MoveType::Pass, (8, 5), (9, 5))], &[], live(&mut no_rolls()));
        let b = out.board;
        assert_eq!(b.ball, Pos::new(9, 5));
        assert_eq!(ball_holder(&b), None);
        // Team 2's forward runs onto it while team 1's keeper waits.
        let out = resolve_turn(&b, &[], &[mv(5, MoveType::Run, (10, 5), (9, 5))], live(&mut no_rolls()));
        let b = out.board;
        assert_eq!(b.ball_owner, Some(Side::Team2));
        assert_eq!(ball_holder(&b), Some((Side::Team2, 5)));
        assert!(validate_moves(&b, Side::Team2, &[mv(5, MoveType::Pass, (9, 5), (9, 3))]).is_ok());
    }

    #[test]
    fn shot_into_gate_scores_and_resets() {
        let mut b = new_game_board();
        b.team1[5] = Pos::new(13, 5);
        b.ball = Pos::new(13, 5);
        b.team2[0] = Pos::new(15, 2); // keeper out of the way
        let out = resolve_turn(&b, &[mv(5, MoveType::Shot, (13, 5), (16, 5))], &[mv(0, MoveType::Run, (15, 2), (15, 1))], live(&mut no_rolls()));
        assert_eq!(out.goal, Some(Side::Team1));
        assert_eq!(out.board, start_positions(Side::Team2));
        let kinds: Vec<_> = out.frames.iter().map(|f| f.kind).collect();
        assert_eq!(kinds, vec![FrameKind::Move, FrameKind::Move, FrameKind::GoalTeam1, FrameKind::StartPositions]);
    }

    #[test]
    fn keeper_saves_a_shot_70_percent_when_it_moves_and_20_when_it_stays() {
        let mut b = new_game_board();
        b.team1[5] = Pos::new(12, 5);
        b.ball = Pos::new(12, 5);
        let shot = [mv(5, MoveType::Shot, (12, 5), (16, 5))];
        // A keeper with no move counts as running: 30% less 10 for a shot.
        let out = resolve_turn(&b, &shot, &[], live(&mut || 19));
        assert_eq!(out.goal, None);
        assert_eq!(out.board.ball, Pos::new(15, 5));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
        assert_eq!((out.clashes[0].roll, out.clashes[0].chance), (19, 20));
        let out = resolve_turn(&b, &shot, &[], live(&mut || 20));
        assert_eq!(out.goal, Some(Side::Team1));
        // A keeper sliding along the line onto the shot's row: same 70%.
        let mut b2 = b.clone();
        b2.team2[0] = Pos::new(15, 3);
        let slide = [mv(0, MoveType::Tackle, (15, 3), (15, 5))];
        let out = resolve_turn(&b2, &shot, &slide, live(&mut || 69));
        assert_eq!(out.goal, None);
        assert_eq!(ball_holder(&out.board), Some((Side::Team2, 0)));
        assert_eq!(out.clashes[0].chance, 70);
        assert_eq!(resolve_turn(&b2, &shot, &slide, live(&mut || 70)).goal, Some(Side::Team1));
        // Two defenders in the way each get a roll.
        let mut b3 = b.clone();
        b3.team2[1] = Pos::new(13, 5);
        let out = resolve_turn(&b3, &shot, &[], live(&mut rolls(&[90, 10])));
        assert_eq!(out.clashes.len(), 2);
        assert_eq!(ball_holder(&out.board), Some((Side::Team2, 0)));
    }

    #[test]
    fn off_balance_after_a_tackle() {
        let b = new_game_board();
        // A midfielder's 1-cell tackle and a defender's 2-cell tackle unbalance; a defender's 1-cell tackle does not.
        let t2 = [mv(3, MoveType::Tackle, (11, 3), (10, 3)), mv(1, MoveType::Tackle, (13, 2), (11, 2)), mv(2, MoveType::Tackle, (13, 8), (12, 8))];
        let out = resolve_turn(&b, &[], &t2, live(&mut no_rolls()));
        let n = out.board;
        assert!(is_off_balance(&n, Side::Team2, 3));
        assert!(is_off_balance(&n, Side::Team2, 1));
        assert!(!is_off_balance(&n, Side::Team2, 2));
        assert!(!is_off_balance(&n, Side::Team1, 3));
        assert_eq!(out.frames.last().unwrap().board, n);
        // They may run but not tackle.
        assert_eq!(modes_for(&n, Side::Team2, 3), vec![MoveType::Run]);
        let e = validate_moves(&n, Side::Team2, &[mv(3, MoveType::Tackle, (10, 3), (9, 3))]).unwrap_err();
        assert!(e.message.contains("off balance"));
        assert!(validate_moves(&n, Side::Team2, &[mv(3, MoveType::Run, (10, 3), (9, 3))]).is_ok());
        // It lasts one turn.
        let out = resolve_turn(&n, &[], &[], live(&mut no_rolls()));
        assert_eq!(out.board.off_balance, None);
        assert!(modes_for(&out.board, Side::Team2, 3).contains(&MoveType::Tackle));
    }

    #[test]
    fn a_turn_with_no_moves_produces_a_frame() {
        let b = new_game_board();
        let out = resolve_turn(&b, &[], &[], live(&mut no_rolls()));
        assert_eq!(out.frames.len(), 1);
        assert_eq!(out.board, b);
    }

    #[test]
    fn move_targets_follow_the_role() {
        let b = new_game_board();
        let cells = move_targets(&b, Side::Team1, 0, MoveType::Run);
        // Keeper at (1,5): cannot go to x=0; up/down/right/diagonals right.
        assert!(cells.contains(&Pos::new(1, 3)));
        assert!(cells.contains(&Pos::new(3, 5)));
        assert!(!cells.iter().any(|c| c.x == 0));
        let mut keeper = move_targets(&b, Side::Team1, 0, MoveType::Tackle);
        keeper.sort_by_key(|p| (p.x, p.y));
        // Keeper tackles also include its own cell (tackle here).
        let expect = [(1, 3), (1, 4), (1, 5), (1, 6), (1, 7), (2, 4), (2, 5), (2, 6)];
        assert_eq!(keeper, expect.iter().map(|&(x, y)| Pos::new(x, y)).collect::<Vec<_>>());
        assert!(move_targets(&b, Side::Team1, 5, MoveType::Tackle).is_empty());
        assert_eq!(move_targets(&b, Side::Team1, 1, MoveType::Tackle).len(), 17);
    }

    #[test]
    fn replay_reproduces_a_live_turn_with_and_without_frames() {
        let b = new_game_board();
        let t1 = [mv(5, MoveType::Run, (8, 5), (9, 5)), mv(1, MoveType::Run, (4, 2), (5, 2))];
        let t2 = [mv(5, MoveType::Run, (10, 5), (9, 5))];
        for roll in [10u8, 77] {
            let live_out = resolve_turn(&b, &t1, &t2, live(&mut || roll));
            assert_eq!(live_out.clashes.len(), 1);
            let with_frames = resolve_turn(&b, &t1, &t2, replay(&live_out.clashes, true));
            assert_eq!(with_frames.board, live_out.board);
            assert_eq!(with_frames.goal, live_out.goal);
            assert_eq!(with_frames.frames, live_out.frames);
            assert_eq!(with_frames.clashes, live_out.clashes);
            let no_frames = resolve_turn(&b, &t1, &t2, replay(&live_out.clashes, false));
            assert!(no_frames.frames.is_empty());
            assert_eq!(no_frames.board, live_out.board);
            assert_eq!(no_frames.goal, live_out.goal);
        }
        // An interception that missed replays too.
        let p1 = [mv(5, MoveType::Pass, (8, 5), (10, 5))];
        let p2: [Move; 0] = [];
        let live_out = resolve_turn(&b, &p1, &p2, live(&mut || 50));
        assert_eq!(resolve_turn(&b, &p1, &p2, replay(&live_out.clashes, true)).board, live_out.board);
        // Frames off in live mode gives the same board too.
        let off = resolve_turn(&b, &t1, &t2, ResolveOptions { clashes: ClashSource::Roll(&mut || 10), collect_frames: false, formation1: 0, formation2: 0 });
        assert!(off.frames.is_empty());
        assert_eq!(off.board, resolve_turn(&b, &t1, &t2, live(&mut || 10)).board);
    }

    #[test]
    fn replay_ignores_the_current_odds_and_falls_back_without_a_record() {
        let b = new_game_board();
        let t1 = [mv(5, MoveType::Run, (8, 5), (9, 5))];
        let t2 = [mv(5, MoveType::Run, (10, 5), (9, 5))];
        // Recorded as won by team 2 although a roll of 90 would give team 1.
        let recorded = [Clash { step: 0, team1_player: 5, team2_player: 5, winner: Side::Team2, roll: 90, chance: 30 }];
        let out = resolve_turn(&b, &t1, &t2, replay(&recorded, true));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
        assert_eq!(out.clashes, recorded.to_vec());
        // No matching record: the ball holder before the duel (team 1) keeps it.
        let out = resolve_turn(&b, &t1, &t2, replay(&[], true));
        assert_eq!(out.board.ball_owner, Some(Side::Team1));
        assert_eq!(out.clashes[0].winner, Side::Team1);
        // A record for another step does not match.
        let other = [Clash { step: 1, team1_player: 5, team2_player: 5, winner: Side::Team2, roll: 0, chance: 0 }];
        assert_eq!(resolve_turn(&b, &t1, &t2, replay(&other, false)).board.ball_owner, Some(Side::Team1));
        // An interception without a record goes to the defender.
        let out = resolve_turn(&b, &[mv(5, MoveType::Pass, (8, 5), (11, 5))], &[mv(5, MoveType::Run, (10, 5), (9, 5))], replay(&[], false));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
    }

    #[test]
    fn replay_after_a_goal_uses_the_formations() {
        let mut b = new_game_board_for(2, 3);
        b.team1[5] = Pos::new(13, 5);
        b.ball = Pos::new(13, 5);
        b.team2[0] = Pos::new(15, 2);
        let t1 = [mv(5, MoveType::Shot, (13, 5), (16, 5))];
        let t2 = [mv(0, MoveType::Run, (15, 2), (15, 1))];
        let opts = ResolveOptions { clashes: ClashSource::Replay(&[]), collect_frames: true, formation1: 2, formation2: 3 };
        let out = resolve_turn(&b, &t1, &t2, opts);
        assert_eq!(out.goal, Some(Side::Team1));
        assert_eq!(out.board, start_positions_for(Side::Team2, 2, 3));
        assert_eq!(role_of(&out.board, Side::Team2, 4), Role::Forward);
        assert_eq!(new_game_board_for(0, 0), new_game_board());
    }

    #[test]
    fn shots_only_target_net_cells() {
        // Every shot target of every player on every cell is a cell of the opponent's net.
        for side in [Side::Team1, Side::Team2] {
            let net_x = if side == Side::Team1 { 16 } else { 0 };
            for f in 0..FORMATIONS {
                let mut b = start_positions_for(side, f, f);
                for id in 0..PLAYERS_PER_TEAM as u8 {
                    for x in 1..=FIELD_WIDTH as u8 {
                        for y in 0..FIELD_HEIGHT as u8 {
                            match side {
                                Side::Team1 => b.team1[id as usize] = Pos::new(x, y),
                                Side::Team2 => b.team2[id as usize] = Pos::new(x, y),
                            }
                            for to in move_targets(&b, side, id, MoveType::Shot) {
                                assert_eq!(to.x, net_x, "{side:?} {id} at ({x},{y}) shoots at {to:?}");
                                assert!(is_in_gates(to.x as i32, to.y as i32));
                            }
                        }
                    }
                }
            }
        }
        // A forward 5 from the net reaches it; further away it has no shot.
        let mut b = new_game_board();
        b.team1[5] = Pos::new(12, 5);
        b.ball = Pos::new(12, 5);
        let t = move_targets(&b, Side::Team1, 5, MoveType::Shot);
        assert!(t.contains(&Pos::new(16, 5)));
        b.team1[5] = Pos::new(8, 5);
        b.ball = Pos::new(8, 5);
        assert!(move_targets(&b, Side::Team1, 5, MoveType::Shot).is_empty());
    }

    #[test]
    fn a_shot_at_a_field_cell_or_the_own_net_is_rejected() {
        let mut b = new_game_board();
        b.team1[5] = Pos::new(13, 5);
        b.ball = Pos::new(13, 5);
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Shot, (13, 5), (15, 5))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Shot, (13, 5), (14, 4))]).is_err());
        assert!(validate_moves(&b, Side::Team1, &[mv(5, MoveType::Shot, (13, 5), (16, 5))]).is_ok());
        let mut diag = b.clone();
        diag.team1[5] = Pos::new(13, 4);
        diag.ball = Pos::new(13, 4);
        assert!(validate_moves(&diag, Side::Team1, &[mv(5, MoveType::Shot, (13, 4), (16, 7))]).is_ok());
        // Not the net behind it either.
        let mut c = new_game_board();
        c.team1[2] = Pos::new(2, 5);
        c.ball = Pos::new(2, 5);
        assert!(validate_moves(&c, Side::Team1, &[mv(2, MoveType::Shot, (2, 5), (0, 5))]).is_err());
        // Team 2 shoots at x = 0.
        let mut d = new_game_board();
        d.team2[5] = Pos::new(3, 5);
        d.ball = Pos::new(3, 5);
        d.ball_owner = Some(Side::Team2);
        assert!(validate_moves(&d, Side::Team2, &[mv(5, MoveType::Shot, (3, 5), (0, 5))]).is_ok());
        assert!(validate_moves(&d, Side::Team2, &[mv(5, MoveType::Shot, (3, 5), (1, 5))]).is_err());
    }

    #[test]
    fn only_a_tackle_may_target_the_players_own_cell() {
        for f in 0..FORMATIONS {
            let b = start_positions_for(Side::Team1, f, f);
            for side in [Side::Team1, Side::Team2] {
                for id in 0..PLAYERS_PER_TEAM as u8 {
                    let at = team_of(&b, side)[id as usize];
                    let can_tackle = reach(role_of(&b, side, id), MoveType::Tackle) > 0;
                    for t in [MoveType::Run, MoveType::Tackle, MoveType::Pass, MoveType::Shot] {
                        let own = t == MoveType::Tackle && can_tackle;
                        assert_eq!(move_targets(&b, side, id, t).contains(&at), own, "{side:?} {id} {t:?}");
                        let here = Move { player_id: id, move_type: t, from: at, to: at };
                        // The ball holder has no tackle; everyone else may tackle here if the role can.
                        assert_eq!(validate_moves(&b, side, &[here]).is_ok(), own && modes_for(&b, side, id).contains(&t), "{side:?} {id} {t:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn off_balance_players_cannot_tackle_here() {
        let b = new_game_board();
        let t2 = [mv(3, MoveType::Tackle, (11, 3), (10, 3))];
        let n = resolve_turn(&b, &[], &t2, live(&mut no_rolls())).board;
        assert!(is_off_balance(&n, Side::Team2, 3));
        assert!(validate_moves(&n, Side::Team2, &[mv(3, MoveType::Tackle, (10, 3), (10, 3))]).is_err());
    }

    #[test]
    fn tackle_here_beats_a_carrier_running_into_the_cell_at_80() {
        let mut b = new_game_board();
        b.team2[3] = Pos::new(9, 5);
        let run = [mv(5, MoveType::Run, (8, 5), (9, 5))];
        let here = [mv(3, MoveType::Tackle, (9, 5), (9, 5))];
        let out = resolve_turn(&b, &run, &here, live(&mut || 79));
        assert_eq!((out.clashes[0].roll, out.clashes[0].chance, out.clashes[0].winner), (79, 80, Side::Team2));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
        let out = resolve_turn(&b, &run, &here, live(&mut || 80));
        assert_eq!((out.clashes[0].chance, out.clashes[0].winner), (80, Side::Team1));
        assert_eq!(out.board.team2[3], Pos::new(9, 5));
        // Tackling here never unbalances, win or lose.
        assert_eq!(out.board.off_balance, None);
        // Idle, the same defender only has 30%.
        let out = resolve_turn(&b, &run, &[], live(&mut || 30));
        assert_eq!(out.clashes[0].chance, 30);
        assert_eq!(out.clashes[0].winner, Side::Team1);
    }

    #[test]
    fn tackle_here_intercepts_a_pass_through_its_cell() {
        let mut b = new_game_board();
        b.team2[3] = Pos::new(9, 5);
        let pass = [mv(5, MoveType::Pass, (8, 5), (11, 5))];
        let here = [mv(3, MoveType::Tackle, (9, 5), (9, 5))];
        let out = resolve_turn(&b, &pass, &here, live(&mut || 79));
        assert_eq!(out.board.ball, Pos::new(9, 5));
        assert_eq!(out.board.ball_owner, Some(Side::Team2));
        assert_eq!((out.clashes[0].chance, out.clashes[0].winner), (80, Side::Team2));
        let out = resolve_turn(&b, &pass, &here, live(&mut || 80));
        assert_eq!(out.board.ball, Pos::new(11, 5));
        // A shot has the usual -10 on top.
        let mut s = new_game_board();
        s.team1[5] = Pos::new(12, 5);
        s.ball = Pos::new(12, 5);
        s.team2[4] = Pos::new(14, 5);
        let shot = [mv(5, MoveType::Shot, (12, 5), (16, 5))];
        let here = [mv(4, MoveType::Tackle, (14, 5), (14, 5))];
        let out = resolve_turn(&s, &shot, &here, live(&mut || 0));
        assert_eq!(out.clashes[0].chance, ODDS_TACKLE - SHOT_MALUS);
    }

    #[test]
    fn tackle_here_with_nobody_arriving_changes_nothing() {
        let b = new_game_board();
        let here = [mv(3, MoveType::Tackle, (11, 3), (11, 3)), mv(1, MoveType::Tackle, (13, 2), (13, 2)), mv(0, MoveType::Tackle, (15, 5), (15, 5))];
        let out = resolve_turn(&b, &[], &here, live(&mut no_rolls()));
        assert_eq!(out.board, b);
        assert!(out.clashes.is_empty());
        assert_eq!(out.board.off_balance, None);
        // A teammate cannot run onto a cell where a teammate tackles here.
        let clash = [mv(3, MoveType::Tackle, (11, 3), (11, 3)), mv(4, MoveType::Run, (11, 7), (11, 3))];
        assert!(validate_moves(&b, Side::Team2, &clash).is_err());
        assert!(!tackle_unbalances(Role::Midfielder, 0) && !tackle_unbalances(Role::Defender, 0));
    }

    #[test]
    fn every_clash_records_its_roll_and_chance() {
        let b = new_game_board();
        // Loose-ball duels: equal moves are 50/50, a tackle against a run is 80.
        let mut l = b.clone();
        l.ball = Pos::new(9, 5);
        l.team1[5] = Pos::new(8, 5);
        l.team2[3] = Pos::new(10, 4);
        let run1 = [mv(5, MoveType::Run, (8, 5), (9, 5))];
        let run2 = [mv(3, MoveType::Run, (10, 4), (9, 5))];
        let tackle2 = [mv(3, MoveType::Tackle, (10, 4), (9, 5))];
        let c = resolve_turn(&l, &run1, &run2, live(&mut || 49)).clashes[0];
        assert_eq!((c.roll, c.chance, c.winner), (49, 50, Side::Team1));
        let c = resolve_turn(&l, &run1, &run2, live(&mut || 50)).clashes[0];
        assert_eq!((c.roll, c.chance, c.winner), (50, 50, Side::Team2));
        let c = resolve_turn(&l, &run1, &tackle2, live(&mut || 79)).clashes[0];
        assert_eq!((c.roll, c.chance, c.winner), (79, 80, Side::Team2));
        // Rolls are taken mod 100 and the winner follows `roll < chance` for the challenger.
        let c = resolve_turn(&l, &run1, &tackle2, live(&mut || 179)).clashes[0];
        assert_eq!((c.roll, c.chance, c.winner), (79, 80, Side::Team2));
        // A shot interception: 80 less 10.
        let mut s = b.clone();
        s.team1[5] = Pos::new(12, 5);
        s.ball = Pos::new(12, 5);
        s.team2[1] = Pos::new(14, 4);
        let c = resolve_turn(&s, &[mv(5, MoveType::Shot, (12, 5), (16, 5))], &[mv(1, MoveType::Tackle, (14, 4), (14, 5))], live(&mut || 69)).clashes[0];
        assert_eq!((c.team1_player, c.team2_player, c.roll, c.chance, c.winner), (NO_PLAYER, 1, 69, 70, Side::Team2));
        // A replay keeps the recorded roll and chance.
        let live_out = resolve_turn(&l, &run1, &tackle2, live(&mut || 12));
        let again = resolve_turn(&l, &run1, &tackle2, replay(&live_out.clashes, true));
        assert_eq!(again.clashes, live_out.clashes);
        assert_eq!(again.clashes[0].roll, 12);
    }

    #[test]
    fn a_penalty_save_is_recorded_without_a_roll() {
        let b = crate::penalty::penalty_board(Side::Team2);
        let shot = [mv(5, MoveType::Shot, (b.team2[5].x, b.team2[5].y), (0, 5))];
        let save = [mv(0, MoveType::Tackle, (b.team1[0].x, b.team1[0].y), (1, 5))];
        let out = resolve_turn(&b, &save, &shot, live(&mut no_rolls()));
        assert_eq!(out.goal, None);
        assert_eq!(out.clashes.len(), 1);
        let c = out.clashes[0];
        assert_eq!((c.team1_player, c.team2_player, c.winner, c.roll, c.chance), (0, NO_PLAYER, Side::Team1, 0, 100));
    }
}
