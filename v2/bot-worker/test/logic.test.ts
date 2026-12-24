import { describe, expect, it } from 'vitest';
import {
  claimKey,
  commitAtMs,
  commitKey,
  IDLE_MS,
  isIdle,
  MAX_BACKOFF_MS,
  nextDelayMs,
  plan,
  THINK_MS,
  thinkTimeMs,
  TICK_MS,
  type TurnInfo,
} from '../src/logic';

const START = 1_800_000_000_000;
const ns = (ms: number) => BigInt(ms) * 1_000_000n;

function turn(over: Partial<TurnInfo> = {}): TurnInfo {
  return {
    game_id: 1n,
    turn: 3,
    level: 0,
    turn_started_at: ns(START),
    turn_deadline: ns(START + 60_000),
    committed: false,
    claimable: false,
    ...over,
  };
}

// With seed 0 the think time is the level's minimum.
const zero = () => 0n;

describe('thinkTimeMs', () => {
  it('stays in the level range and reaches both ends', () => {
    THINK_MS.forEach(([min, max], level) => {
      expect(thinkTimeMs(level, 0n)).toBe(min);
      expect(thinkTimeMs(level, BigInt(max - min))).toBe(max);
      for (const seed of [1n, 12345n, 2n ** 64n - 1n]) {
        const t = thinkTimeMs(level, seed);
        expect(t).toBeGreaterThanOrEqual(min);
        expect(t).toBeLessThanOrEqual(max);
      }
    });
  });
});

describe('commitAtMs', () => {
  it('counts from the start of the turn', () => {
    expect(commitAtMs(turn({ level: 2 }), 0n)).toBe(START + 4000);
  });
  it('is never later than 5 s before the deadline', () => {
    expect(commitAtMs(turn({ level: 2, turn_deadline: ns(START + 7000) }), 0n)).toBe(START + 2000);
  });
});

describe('plan', () => {
  it('commits only once the bot has thought long enough', () => {
    expect(plan([turn()], START + 1999, zero)).toEqual([]);
    expect(plan([turn()], START + 2000, zero)).toMatchObject([{ kind: 'commit', seed: 0n }]);
  });

  it('claims a claimable turn and ignores a committed one', () => {
    const waiting = turn({ game_id: 2n, committed: true });
    const late = turn({ game_id: 3n, committed: true, claimable: true });
    expect(plan([waiting, late], START + 90_000, zero)).toMatchObject([{ kind: 'claim', turn: { game_id: 3n } }]);
  });

  it('skips calls in flight or done, but not the next turn', () => {
    const t = turn();
    const late = turn({ game_id: 2n, committed: true, claimable: true });
    const skip = new Set([commitKey(t), claimKey(late)]);
    expect(plan([t, late], START + 9000, zero, skip)).toEqual([]);
    expect(plan([turn({ turn: 4 })], START + 9000, zero, skip)).toHaveLength(1);
  });

  it('keeps going when one game fails', () => {
    const failed: bigint[] = [];
    const actions = plan(
      [turn({ game_id: 1n }), turn({ game_id: 2n })],
      START + 9000,
      (t) => {
        if (t.game_id === 1n) throw new Error('boom');
        return 0n;
      },
      new Set(),
      (t) => failed.push(t.game_id),
    );
    expect(failed).toEqual([1n]);
    expect(actions.map((a) => a.turn.game_id)).toEqual([2n]);
  });
});

describe('loop timing', () => {
  it('goes idle after the window', () => {
    expect(isIdle(START, START + IDLE_MS - 1)).toBe(false);
    expect(isIdle(START, START + IDLE_MS)).toBe(true);
  });
  it('backs off after failures, up to a cap', () => {
    expect(nextDelayMs(0)).toBe(TICK_MS);
    expect(nextDelayMs(1)).toBe(TICK_MS * 2);
    expect(nextDelayMs(100)).toBe(MAX_BACKOFF_MS);
  });
});
