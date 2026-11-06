// Teach-once tips of the match page. A tip floats at the bottom of the pitch,
// one at a time. It stays at least until the turn after the one it appeared
// in, then until the player does what it teaches, closes it, or it has been
// seen on 3 turns (1 for the "shown once" tips). Done tips never come back on
// this device. No percentages anywhere while planning.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MoveType, Side, type Board, type Move } from '@/lib/backend';
import { isOffBalance } from '@/lib/engine';
import type { Act } from '@/lib/match';

export type TipId = 'select' | 'tackle-here' | 'cycle' | 'tap-switch' | 'undo' | 'stay' | 'off-balance' | 'tackle-cost' | 'shoot' | 'history';

export interface Tip {
    id: TipId;
    text: string;
}

export interface TipContext {
    /** The turn's board before any planned move. */
    board: Board;
    side: Side;
    numbers: Record<Side, number[]>;
    planned: Move[];
    selected: { id: number; act: Act } | null;
    usable: Act[][];
    /** Our moves are sent and we wait for the opponent. */
    waiting: boolean;
    /** A played turn had a contest (the Turn chip has dots). */
    contestSeen: boolean;
    /** Times the action was switched with the buttons in this match. */
    buttonSwitches: number;
}

/** Tips seen on one turn only, then done. */
const ONCE: ReadonlySet<TipId> = new Set<TipId>(['stay', 'off-balance', 'tackle-cost']);
const MAX_TURNS = 3;

/** The tips that apply now, highest priority first. */
export function dueTips(c: TipContext): Tip[] {
    const { board, side, numbers, planned, selected, usable, waiting } = c;
    const mine = numbers[side];
    const out: Tip[] = [];
    if (!waiting) {
        if (!selected && planned.length === 0) out.push({ id: 'select', text: 'Tap one of your players to see where it can move' });
        if (selected?.act === 'tackle') out.push({ id: 'tackle-here', text: 'Stay and tackle: the player stays on its cell and tackles anyone who comes in' });
        if (selected && (usable[selected.id] ?? []).length > 1) {
            out.push({ id: 'cycle', text: 'Tap the player again to switch action' });
            if (c.buttonSwitches >= 2) out.push({ id: 'tap-switch', text: 'You can also switch the action by tapping the selected player again' });
        }
        if (planned.length > 0) out.push({ id: 'undo', text: 'Tap a moved player to undo its move' });
    }
    if (waiting && planned.length < mine.length) out.push({ id: 'stay', text: 'Players you don’t move stay where they are' });
    const anyOff = [Side.Team1, Side.Team2].some((s) => (s === Side.Team1 ? board.team1 : board.team2).some((_, id) => isOffBalance(board, s, id)));
    if (anyOff) out.push({ id: 'off-balance', text: 'A red dot means off balance: that player can’t tackle this turn' });
    if (planned.some((m) => m.move_type === MoveType.Tackle && (m.from.x !== m.to.x || m.from.y !== m.to.y))) out.push({ id: 'tackle-cost', text: 'After a tackle the player is off balance next turn and can’t tackle' });
    if (!waiting && !planned.some((m) => m.move_type === MoveType.Shot)) {
        const shooter = mine.findIndex((_, id) => (usable[id] ?? []).includes('shot'));
        if (shooter >= 0) out.push({ id: 'shoot', text: `Your #${mine[shooter]} can shoot: tap it, then tap again until Shot` });
    }
    if (c.contestSeen) out.push({ id: 'history', text: 'Tap the Turn chip to see the odds and rolls, and replay that turn' });
    return out;
}

// ------------------------------------------------------------------ storage

const TIPS_KEY = 'ployball.tips';
const TIPS_ON_KEY = 'ployball.tipsOn';

type Progress = Partial<Record<TipId, { seen: number; done: boolean }>>;

function readProgress(): Progress {
    try {
        const v = JSON.parse(localStorage.getItem(TIPS_KEY) ?? '{}');
        return v && typeof v === 'object' ? v : {};
    } catch {
        return {};
    }
}

function writeProgress(p: Progress) {
    try {
        localStorage.setItem(TIPS_KEY, JSON.stringify(p));
    } catch {
        // lasts until reload
    }
}

/** Tips on or off for this device (on by default). */
export function useTipsOn(): [boolean, (on: boolean) => void] {
    const [on, setOn] = useState(true);
    useEffect(() => {
        try {
            if (localStorage.getItem(TIPS_ON_KEY) === 'off') setOn(false);
        } catch {
            // keep the default
        }
    }, []);
    const choose = useCallback((v: boolean) => {
        setOn(v);
        try {
            localStorage.setItem(TIPS_ON_KEY, v ? 'on' : 'off');
        } catch {
            // lasts until reload
        }
    }, []);
    return [on, choose];
}

export interface TeachingTips {
    tip: Tip | null;
    /** The player did what the tip teaches (or closed it): never show it again. */
    done: (id: TipId) => void;
}

/**
 * The tip to show now. `turn` counts played turns (it changes when a turn ends);
 * `context` is null while no tip may show (playback, replay, watching, tips off).
 */
export function useTeachingTips(turn: number | null, context: TipContext | null): TeachingTips {
    const [progress, setProgress] = useState<Progress>({});
    useEffect(() => setProgress(readProgress()), []);
    const [cur, setCur] = useState<{ tip: Tip; since: number } | null>(null);

    const done = useCallback((id: TipId) => {
        setProgress((p) => {
            if (p[id]?.done) return p;
            const next = { ...p, [id]: { seen: p[id]?.seen ?? 0, done: true } };
            writeProgress(next);
            return next;
        });
    }, []);

    // A turn ended: the tip that was up counts one more turn seen.
    const shownThisTurn = useRef<TipId | null>(null);
    const lastTurn = useRef<number | null>(turn);
    useEffect(() => {
        if (turn === lastTurn.current) return;
        lastTurn.current = turn;
        const id = shownThisTurn.current;
        shownThisTurn.current = null;
        if (!id) return;
        setProgress((p) => {
            const seen = (p[id]?.seen ?? 0) + 1;
            const next = { ...p, [id]: { seen, done: !!p[id]?.done || seen >= (ONCE.has(id) ? 1 : MAX_TURNS) } };
            writeProgress(next);
            return next;
        });
    }, [turn]);

    const due = useMemo(() => (context ? dueTips(context).filter((t) => !progress[t.id]?.done) : []), [context, progress]);

    let tip: Tip | null = null;
    if (context && turn !== null) {
        const still = cur && !progress[cur.tip.id]?.done ? cur : null;
        const fresh = still ? due.find((t) => t.id === still.tip.id) : undefined;
        // A shown tip keeps its place through the turn it appeared in, and after that while it still applies.
        if (still && (fresh || still.since === turn)) tip = fresh ?? still.tip;
        else tip = due[0] ?? null;
    }

    useEffect(() => {
        if (!tip || turn === null) return;
        shownThisTurn.current = tip.id;
        if (!cur || cur.tip.id !== tip.id || cur.tip.text !== tip.text) setCur({ tip, since: cur?.tip.id === tip.id ? cur.since : turn });
    }, [tip, turn, cur]);

    return { tip, done };
}
