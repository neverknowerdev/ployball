// The game rules in the browser: the same Rust engine the canister runs
// (crates/engine), compiled to WASM by scripts/build-engine-wasm.sh. The UI
// asks it which moves a player may make, so it only offers plans the
// canister will accept.

import init, * as wasm from './pkg/engine';
import { MoveType, Side, type Board, type Clash, type Move, type Pos } from '@/lib/backend';

let ready: Promise<unknown> | null = null;

/**
 * Loads the WASM module once; call before any other function here. A failed
 * load is forgotten, so the next call tries again.
 */
export function loadEngine(): Promise<unknown> {
  ready ??= init().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export const FIELD_WIDTH = 15;
export const FIELD_HEIGHT = 11;

/** The default kick-off board (formation 0 for both, team 1 on the ball). */
export function newGameBoard(): Board {
  return wasm.newGameBoard();
}

/** The kick-off board of a game with these formation ids. */
export function newGameBoardFor(formation1: number, formation2: number): Board {
  return wasm.newGameBoardFor(formation1, formation2);
}

/** What a replay frame shows. Not part of the canister API: frames only exist in the browser. */
export enum FrameKind {
  StartPositions = 'StartPositions',
  Move = 'Move',
  /** Team 1 scored. */
  GoalTeam1 = 'GoalTeam1',
  /** Team 2 scored. */
  GoalTeam2 = 'GoalTeam2',
  /** A team ended the turn with 3+ players in a line; the board shows the line. */
  Foul = 'Foul',
  /** Everyone moved to the penalty formation; the next turn is the kick. */
  PenaltyPositions = 'PenaltyPositions',
}

/** One rendered step of a turn, used to animate it. */
export interface Frame {
  kind: FrameKind;
  board: Board;
}

/**
 * A clash as `replayTurn` returns it: `roll` and `chance` are plain numbers
 * (the canister's `Clash` has them as Candid options, `[] | [number]`).
 * `chance` is the percentage the challenger needed and `roll` (0 to 99) the
 * value compared: the challenger wins when `roll < chance`, otherwise the
 * other side does. `chance === 0` means the turn was stored without a roll.
 * A penalty save is `chance: 100, roll: 0`. In an interception the missing
 * side's player id is 15.
 */
export interface ReplayClash {
  step: number;
  team1_player: number;
  team2_player: number;
  winner: Side;
  roll: number;
  chance: number;
}

export interface ReplayedTurn {
  frames: Frame[];
  board: Board;
  goal?: Side;
  clashes: ReplayClash[];
  /** The side that lined up 3+ players this turn; the other side gets a penalty. */
  foul?: Side;
  /** Player ids of the fouling side that form the line. */
  foul_players: number[];
  /** Both teams lined up 3+ players and the fouls cancelled: `[team 1 ids, team 2 ids]`; null otherwise. */
  cancelled_lines: [number[], number[]] | null;
  /** True when this turn was the penalty kick. */
  was_penalty: boolean;
}

/**
 * Replays a resolved turn from the board it started on, using the recorded
 * clash results (the canister's `Clash[]` or a previous replay's), and returns
 * the animation frames and the board after it.
 */
export function replayTurn(board: Board, team1Moves: Move[], team2Moves: Move[], clashes: (Clash | ReplayClash)[], formation1 = 0, formation2 = 0): ReplayedTurn {
  return wasm.replayTurn(board, team1Moves, team2Moves, clashes, formation1, formation2);
}

export const samePos = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
export const isGate = (x: number, y: number): boolean => wasm.isInGates(x, y);
export const team = (board: Board, side: Side): Pos[] => (side === Side.Team1 ? board.team1 : board.team2);

export function ballHolder(board: Board): { side: Side; id: number } | undefined {
  return wasm.ballHolder(board) ?? undefined;
}

export type Role = 'Keeper' | 'Defender' | 'Midfielder' | 'Forward';

export function roleOf(board: Board, side: Side, playerId: number): Role {
  return wasm.roleOf(board, side, playerId);
}

/** The player may not tackle this turn (after a tackle last turn). */
export function isOffBalance(board: Board, side: Side, playerId: number): boolean {
  return wasm.isOffBalance(board, side, playerId);
}

/** Tackling to `to` would leave the player off balance next turn. */
export function tackleUnbalances(board: Board, side: Side, playerId: number, to: Pos): boolean {
  return wasm.tackleUnbalances(board, side, playerId, to);
}

export function modesFor(board: Board, side: Side, playerId: number): MoveType[] {
  return wasm.modesFor(board, side, playerId);
}

export function availableCells(board: Board, side: Side, playerId: number, moveType: MoveType, planned: Move[]): Pos[] {
  return wasm.availableCells(board, side, playerId, moveType, planned);
}

/** Adds or replaces the player's move. Throws if the cell isn't reachable. */
export function planMove(board: Board, side: Side, planned: Move[], playerId: number, moveType: MoveType, to: Pos): Move[] {
  return wasm.planMove(board, side, planned, playerId, moveType, to);
}

export function previewBoard(board: Board, side: Side, planned: Move[]): Board {
  return wasm.previewBoard(board, side, planned);
}

/** `undefined` when the canister would accept these moves, else why not. */
export function validateMoves(board: Board, side: Side, moves: Move[]): string | undefined {
  return wasm.validateMoves(board, side, moves) ?? undefined;
}

/** A turn resolved in the browser by `resolveTurn`. */
export interface ResolvedTurn {
  board: Board;
  goal?: Side;
  clashes: ReplayClash[];
  foul?: Side;
  was_penalty: boolean;
}

/**
 * Resolves a turn in the browser, for practice games and lessons that never
 * reach the canister. Rolls (0 to 99) are taken from `rolls` in order, then
 * from a generator seeded with `seed`: 0 makes the challenger win a contest,
 * 99 makes it lose. Throws if either side's moves are not allowed.
 */
export function resolveTurn(board: Board, team1Moves: Move[], team2Moves: Move[], rolls: number[], seed: number, formation1 = 0, formation2 = 0): ResolvedTurn {
  const r = wasm.resolveTurn(board, team1Moves, team2Moves, Uint8Array.from(rolls), seed >>> 0, formation1, formation2);
  return { ...r, goal: r.goal ?? undefined, foul: r.foul ?? undefined };
}

/** Bot levels, matching the canister's `bot_level` (0 Easy, 1 Medium, 2 Hard). */
export const BOT_LEVELS = ['Easy', 'Medium', 'Hard'] as const;
export type BotLevel = 0 | 1 | 2;

/**
 * The bot's moves for `side` at `level`: the same Rust brain the bot worker
 * runs. Equal inputs give equal moves; online games use `botSeed`.
 */
export function botMoves(board: Board, side: Side, level: BotLevel, seed: bigint): Move[] {
  return wasm.botMoves(board, side, level, seed);
}

/** The seed the bot uses for a game's turn. */
export function botSeed(gameId: bigint, turn: number, side: Side): bigint {
  return wasm.botSeed(gameId, turn, side);
}
