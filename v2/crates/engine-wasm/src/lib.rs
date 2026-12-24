//! The PloyBall engine for the browser.
//!
//! Values cross the boundary as plain JS objects with the same shape as the
//! canister's Candid types in the generated TS bindings: `Board`, `Move` and
//! `Pos` records, and `Side` / `MoveType` / `FrameKind` as strings such as
//! `"Team1"` or `"Run"`. A missing `ball_owner` is `undefined`.

use ployball_engine::{
    self as engine, Board, Clash, ClashSource, Move, MoveType, Pos, ResolveOptions, Side,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

fn from_js<T: serde::de::DeserializeOwned>(v: JsValue, what: &str) -> Result<T, JsError> {
    serde_wasm_bindgen::from_value(v).map_err(|e| JsError::new(&format!("invalid {what}: {e}")))
}

fn to_js<T: Serialize>(v: &T) -> Result<JsValue, JsError> {
    v.serialize(&serde_wasm_bindgen::Serializer::new())
        .map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen(js_name = fieldWidth)]
pub fn field_width() -> i32 {
    engine::FIELD_WIDTH
}

#[wasm_bindgen(js_name = fieldHeight)]
pub fn field_height() -> i32 {
    engine::FIELD_HEIGHT
}

/// The kick-off board of a new game.
#[wasm_bindgen(js_name = newGameBoard)]
pub fn new_game_board() -> Result<JsValue, JsError> {
    to_js(&engine::new_game_board())
}

/// The kick-off board for the given formation ids (unknown ids use formation 0).
#[wasm_bindgen(js_name = newGameBoardFor)]
pub fn new_game_board_for(formation1: u8, formation2: u8) -> Result<JsValue, JsError> {
    to_js(&engine::new_game_board_for(formation1, formation2))
}

/// A number, or a Candid `opt nat8` (`[]` / `[n]`), or missing.
#[derive(Deserialize)]
#[serde(untagged)]
enum OptU8 {
    Num(u8),
    Opt(Vec<u8>),
}

impl OptU8 {
    fn get(o: Option<OptU8>) -> u8 {
        match o {
            Some(OptU8::Num(n)) => n,
            Some(OptU8::Opt(v)) => v.first().copied().unwrap_or(0),
            None => 0,
        }
    }
}

/// A recorded clash as the canister returns it (`roll` and `chance` are
/// Candid options there) or as `replayTurn` returns it (plain numbers).
#[derive(Deserialize)]
struct RecordedClash {
    step: u8,
    team1_player: u8,
    team2_player: u8,
    winner: Side,
    #[serde(default)]
    roll: Option<OptU8>,
    #[serde(default)]
    chance: Option<OptU8>,
}

impl From<RecordedClash> for Clash {
    fn from(c: RecordedClash) -> Clash {
        Clash {
            step: c.step,
            team1_player: c.team1_player,
            team2_player: c.team2_player,
            winner: c.winner,
            roll: OptU8::get(c.roll),
            chance: OptU8::get(c.chance),
        }
    }
}

/// Replays a resolved turn from the board it started on and the recorded
/// clash results (no validation). Returns `{ frames, board, goal, clashes, foul, foul_players, cancelled_lines, was_penalty }`;
/// `cancelled_lines` is `[team1 ids, team2 ids]` when both teams lined up 3+ players and the fouls cancelled, else null;
/// `formation1`/`formation2` (default 0) decide the kick-off after a goal.
/// Each returned clash has `roll` and `chance` as plain numbers (`chance` 0
/// means the turn was stored without a roll); the challenger wins when
/// `roll < chance`, otherwise the other side does.
#[wasm_bindgen(js_name = replayTurn)]
pub fn replay_turn(
    board: JsValue,
    team1_moves: JsValue,
    team2_moves: JsValue,
    clashes: JsValue,
    formation1: Option<u8>,
    formation2: Option<u8>,
) -> Result<JsValue, JsError> {
    #[derive(Serialize)]
    struct Replayed {
        frames: Vec<engine::Frame>,
        board: Board,
        goal: Option<Side>,
        clashes: Vec<Clash>,
        foul: Option<Side>,
        foul_players: Vec<u8>,
        cancelled_lines: Option<(Vec<u8>, Vec<u8>)>,
        was_penalty: bool,
    }
    let board: Board = from_js(board, "board")?;
    let m1: Vec<Move> = from_js(team1_moves, "team 1 moves")?;
    let m2: Vec<Move> = from_js(team2_moves, "team 2 moves")?;
    let recorded: Vec<Clash> = from_js::<Vec<RecordedClash>>(clashes, "clashes")?
        .into_iter()
        .map(Into::into)
        .collect();
    let out = engine::resolve_turn(
        &board,
        &m1,
        &m2,
        ResolveOptions {
            clashes: ClashSource::Replay(&recorded),
            collect_frames: true,
            formation1: formation1.unwrap_or(0),
            formation2: formation2.unwrap_or(0),
        },
    );
    // Both teams in a line: the engine cancels the fouls; the page still shows both lines.
    let cancelled_lines = if out.goal.is_none() && !out.was_penalty && out.foul.is_none() {
        let (l1, l2) = (
            engine::penalty::line_players(&out.board.team1),
            engine::penalty::line_players(&out.board.team2),
        );
        (!l1.is_empty() && !l2.is_empty()).then_some((l1, l2))
    } else {
        None
    };
    to_js(&Replayed {
        frames: out.frames,
        board: out.board,
        goal: out.goal,
        clashes: out.clashes,
        foul: out.foul,
        foul_players: out.foul_players,
        cancelled_lines,
        was_penalty: out.was_penalty,
    })
}

/// Resolves a turn in the browser, for practice games and lessons that never
/// reach the canister. Rolls (0..=99) come from `rolls` in order and, once
/// those run out, from a small generator seeded with `seed`. A roll of 0 makes
/// the challenger win every contest, 99 makes it lose. Returns the same shape
/// as `replayTurn`; its `clashes` can be passed back to `replayTurn`.
#[wasm_bindgen(js_name = resolveTurn)]
pub fn resolve_turn_live(
    board: JsValue,
    team1_moves: JsValue,
    team2_moves: JsValue,
    rolls: Vec<u8>,
    seed: u32,
    formation1: Option<u8>,
    formation2: Option<u8>,
) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let m1: Vec<Move> = from_js(team1_moves, "team 1 moves")?;
    let m2: Vec<Move> = from_js(team2_moves, "team 2 moves")?;
    for (side, moves) in [(Side::Team1, &m1), (Side::Team2, &m2)] {
        engine::validate_moves(&board, side, moves).map_err(|e| JsError::new(&e.to_string()))?;
    }
    let mut fixed = rolls.into_iter();
    // xorshift32; 0 would stay 0 forever.
    let mut state = if seed == 0 { 0x9E37_79B9 } else { seed };
    let mut roll = move || {
        fixed.next().map(|r| r.min(99)).unwrap_or_else(|| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            (state % 100) as u8
        })
    };
    let out = engine::resolve_turn(
        &board,
        &m1,
        &m2,
        ResolveOptions {
            clashes: ClashSource::Roll(&mut roll),
            collect_frames: false,
            formation1: formation1.unwrap_or(0),
            formation2: formation2.unwrap_or(0),
        },
    );
    #[derive(Serialize)]
    struct Resolved {
        board: Board,
        goal: Option<Side>,
        clashes: Vec<Clash>,
        foul: Option<Side>,
        was_penalty: bool,
    }
    to_js(&Resolved {
        board: out.board,
        goal: out.goal,
        clashes: out.clashes,
        foul: out.foul,
        was_penalty: out.was_penalty,
    })
}

#[wasm_bindgen(js_name = isInGates)]
pub fn is_in_gates(x: i32, y: i32) -> bool {
    engine::is_in_gates(x, y)
}

/// `{ side, id }` of the player standing on the ball, or `undefined`.
#[wasm_bindgen(js_name = ballHolder)]
pub fn ball_holder(board: JsValue) -> Result<JsValue, JsError> {
    #[derive(Serialize)]
    struct Holder {
        side: Side,
        id: u8,
    }
    let board: Board = from_js(board, "board")?;
    to_js(&engine::ball_holder(&board).map(|(side, id)| Holder { side, id }))
}

/// Move types the player may choose, e.g. `["Run", "Pass", "Shot"]`.
#[wasm_bindgen(js_name = modesFor)]
pub fn modes_for(board: JsValue, side: JsValue, player_id: u8) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    to_js(&engine::modes_for(&board, side, player_id))
}

/// The player's role: `"Keeper"`, `"Defender"`, `"Midfielder"` or `"Forward"`.
#[wasm_bindgen(js_name = roleOf)]
pub fn role_of(board: JsValue, side: JsValue, player_id: u8) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    to_js(&engine::role_of(&board, side, player_id))
}

/// Whether the player is off balance (may not tackle this turn).
#[wasm_bindgen(js_name = isOffBalance)]
pub fn is_off_balance(board: JsValue, side: JsValue, player_id: u8) -> Result<bool, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    Ok(engine::is_off_balance(&board, side, player_id))
}

/// Whether this tackle would leave the player off balance next turn.
#[wasm_bindgen(js_name = tackleUnbalances)]
pub fn tackle_unbalances(
    board: JsValue,
    side: JsValue,
    player_id: u8,
    to: JsValue,
) -> Result<bool, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    let to: Pos = from_js(to, "position")?;
    let Some(from) = engine::team_of(&board, side)
        .get(player_id as usize)
        .copied()
    else {
        return Ok(false);
    };
    let steps = (to.x as i32 - from.x as i32)
        .abs()
        .max((to.y as i32 - from.y as i32).abs());
    Ok(engine::tackle_unbalances(
        engine::role_of(&board, side, player_id),
        steps,
    ))
}

/// Cells the player can reach with `move_type`, given the team's planned moves.
#[wasm_bindgen(js_name = availableCells)]
pub fn available_cells(
    board: JsValue,
    side: JsValue,
    player_id: u8,
    move_type: JsValue,
    planned: JsValue,
) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    let move_type: MoveType = from_js(move_type, "move type")?;
    let planned: Vec<Move> = from_js(planned, "planned moves")?;
    to_js(&engine::available_cells_planned(
        &board, side, player_id, move_type, &planned,
    ))
}

/// Adds or replaces a player's move; throws if the target is not reachable.
#[wasm_bindgen(js_name = planMove)]
pub fn plan_move(
    board: JsValue,
    side: JsValue,
    planned: JsValue,
    player_id: u8,
    move_type: JsValue,
    to: JsValue,
) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    let planned: Vec<Move> = from_js(planned, "planned moves")?;
    let move_type: MoveType = from_js(move_type, "move type")?;
    let to: Pos = from_js(to, "position")?;
    let next = engine::plan_move(&board, side, &planned, player_id, move_type, to)
        .map_err(|e| JsError::new(&e))?;
    to_js(&next)
}

/// The board with the team's planned moves applied, for display.
#[wasm_bindgen(js_name = previewBoard)]
pub fn preview_board(board: JsValue, side: JsValue, planned: JsValue) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    let planned: Vec<Move> = from_js(planned, "planned moves")?;
    to_js(&engine::preview_board(&board, side, &planned))
}

/// The canister's own check: `undefined` if the moves are valid, else the reason.
#[wasm_bindgen(js_name = validateMoves)]
pub fn validate_moves(
    board: JsValue,
    side: JsValue,
    moves: JsValue,
) -> Result<Option<String>, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    let moves: Vec<Move> = from_js(moves, "moves")?;
    Ok(engine::validate_moves(&board, side, &moves)
        .err()
        .map(|e| e.to_string()))
}

/// Chance (0 to 1) that team 1 beats team 2, from their ratings and rating
/// deviations on the 1500 scale. A draw counts as half.
#[wasm_bindgen(js_name = winProbability)]
pub fn win_probability(rating1: f64, deviation1: f64, rating2: f64, deviation2: f64) -> f64 {
    use engine::rating::{Rating, DEFAULT_VOLATILITY};
    let r = |rating, deviation| Rating {
        rating,
        deviation,
        volatility: DEFAULT_VOLATILITY,
    };
    engine::rating::win_probability(r(rating1, deviation1), r(rating2, deviation2))
}

/// The bot's moves for `side` (`"Team1"` / `"Team2"`) on `board` at `level`
/// (0 Easy, 1 Medium, 2 Hard). The same seed gives the same moves; real
/// games derive it from the game id and turn (`botSeed`). Always a legal
/// plan for the turn.
#[wasm_bindgen(js_name = botMoves)]
pub fn bot_moves(board: JsValue, side: JsValue, level: u8, seed: u64) -> Result<JsValue, JsError> {
    let board: Board = from_js(board, "board")?;
    let side: Side = from_js(side, "side")?;
    let level = ployball_bot::Level::from_index(level).ok_or_else(|| JsError::new("level must be 0, 1 or 2"))?;
    to_js(&ployball_bot::choose_moves(&board, side, level, seed))
}

/// The seed the bot uses for a game's turn.
#[wasm_bindgen(js_name = botSeed)]
pub fn bot_seed(game_id: u64, turn: u32, side: JsValue) -> Result<u64, JsError> {
    let side: Side = from_js(side, "side")?;
    Ok(ployball_bot::turn_seed(game_id, turn, side))
}
