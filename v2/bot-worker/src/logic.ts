// What the runner should do with the canister's `bot_turns`, with no network,
// clock or WASM of its own.

/** The fields of the canister's `BotTurn` that decide what to do. Times are IC nanoseconds. */
export interface TurnInfo {
  game_id: bigint;
  turn: number;
  level: number;
  turn_started_at: bigint;
  turn_deadline: bigint;
  committed: boolean;
  claimable: boolean;
}

/** Think time in milliseconds, [min, max], for Easy, Medium and Hard. */
export const THINK_MS: readonly (readonly [number, number])[] = [
  [2000, 4000],
  [3000, 6000],
  [4000, 8000],
];

/** The bot never plans to commit later than this before the deadline. */
export const DEADLINE_MARGIN_MS = 5000;

const nsToMs = (ns: bigint) => Number(ns / 1_000_000n);

/** How long the bot "thinks" about a turn: the same seed gives the same time. */
export function thinkTimeMs(level: number, seed: bigint): number {
  const [min, max] = THINK_MS[level] ?? THINK_MS[THINK_MS.length - 1];
  return min + Number(seed % BigInt(max - min + 1));
}

/** When (Unix milliseconds) the bot should commit its moves for a turn. */
export function commitAtMs(t: TurnInfo, seed: bigint): number {
  return Math.min(
    nsToMs(t.turn_started_at) + thinkTimeMs(t.level, seed),
    nsToMs(t.turn_deadline) - DEADLINE_MARGIN_MS,
  );
}

export type Action<T extends TurnInfo> =
  | { kind: 'commit'; key: string; turn: T; seed: bigint }
  | { kind: 'claim'; key: string; turn: T };

export const commitKey = (t: TurnInfo) => `commit:${t.game_id}:${t.turn}`;
export const claimKey = (t: TurnInfo) => `claim:${t.game_id}:${t.turn}`;

/**
 * The calls that are due at `nowMs`. `skip` holds the keys of calls that are
 * in flight or already succeeded. A turn whose seed can't be computed is
 * reported to `onError` and doesn't affect the others.
 */
export function plan<T extends TurnInfo>(
  turns: readonly T[],
  nowMs: number,
  seedFor: (t: T) => bigint,
  skip: ReadonlySet<string> = new Set(),
  onError: (t: T, e: unknown) => void = () => {},
): Action<T>[] {
  const actions: Action<T>[] = [];
  for (const t of turns) {
    try {
      if (t.claimable) {
        const key = claimKey(t);
        if (!skip.has(key)) actions.push({ kind: 'claim', key, turn: t });
      } else if (!t.committed) {
        const key = commitKey(t);
        if (skip.has(key)) continue;
        const seed = seedFor(t);
        if (nowMs >= commitAtMs(t, seed)) actions.push({ kind: 'commit', key, turn: t, seed });
      }
    } catch (e) {
      onError(t, e);
    }
  }
  return actions;
}

/** The runner stops after this long without an active bot game. */
export const IDLE_MS = 2 * 60 * 1000;
export const TICK_MS = 1500;
export const MAX_BACKOFF_MS = 15000;

export const isIdle = (idleSinceMs: number, nowMs: number) => nowMs - idleSinceMs >= IDLE_MS;

/** The pause before the next tick, longer while `bot_turns` keeps failing. */
export function nextDelayMs(failures: number): number {
  return Math.min(TICK_MS * 2 ** Math.min(failures, 10), MAX_BACKOFF_MS);
}
