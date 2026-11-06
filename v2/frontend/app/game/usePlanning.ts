'use client';

// Planning a turn: which of our players is selected, which action it is on,
// what a tap on a player, a target or the empty pitch does, and the keyboard
// shortcuts. The rules (targets, modes, validation) come from the engine; this
// only decides what the taps mean. The planned moves live in the caller.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Side, type Board, type Move, type Pos } from '@/lib/backend';
import { availableCells, modesFor, planMove, samePos, validateMoves } from '@/lib/engine';
import { ACT_MOVE, ACT_ORDER, type Act } from '@/lib/match';

/** The moves from `moves` the canister would still accept together: moves are
 * added back pass by pass, so a move that needs another one is kept once that
 * one is in. */
export function keepValidMoves(board: Board, side: Side, moves: Move[]): Move[] {
    if (moves.length === 0 || !validateMoves(board, side, moves)) return moves;
    let kept: Move[] = [];
    for (let changed = true; changed; ) {
        changed = false;
        for (const m of moves) {
            if (kept.includes(m)) continue;
            if (!validateMoves(board, side, [...kept, m])) {
                kept = [...kept, m];
                changed = true;
            }
        }
    }
    return moves.filter((m) => kept.includes(m));
}

export interface ActAvailability {
    /** The engine offers this action to the player and it has at least one target. */
    ok: boolean;
    /** Why not, in a few words. */
    why: string;
}

export interface UsePlanning {
    selected: { id: number; act: Act } | null;
    popup: number | null;
    detail: { opponent: boolean; id: number } | null;
    flashUndo: number | null;
    note: string;
    /** Actions of the selected player. */
    availability: Record<Act, ActAvailability> | null;
    targets: Pos[];
    /** What every one of our players can do right now, by player id. */
    usable: Act[][];
    tapPlayer: (id: number) => void;
    tapOpponent: (id: number) => void;
    tapTarget: (pos: Pos) => void;
    tapBackground: () => void;
    pickAct: (act: Act) => void;
    /** The selected player can tackle on its own cell. */
    hereOk: boolean;
    /** Plan a tackle on the selected player's own cell. */
    tackleHere: () => void;
    cycle: () => void;
    select: (id: number) => void;
    /** Select from outside the pitch (keys, details sheet); reverts a planned player first. */
    pick: (id: number) => void;
    undo: (id: number) => void;
    setDetail: (d: { opponent: boolean; id: number } | null) => void;
    clear: () => void;
    /** A planned move was undone by tapping its player (the "how to undo" tip is no longer needed). */
    undoneByTap: boolean;
}

interface Args {
    /** The board of this turn, before any planned move. */
    board: Board | undefined;
    side: Side | undefined;
    enabled: boolean;
    planned: Move[];
    setPlanned: (m: Move[]) => void;
    /** Keyboard shortcuts on (desktop). */
    keys: boolean;
    onReady: () => void;
}

const WHY: Record<Act, string> = {
    run: 'Not available this turn',
    tackle: 'Only players without the ball can tackle',
    pass: 'Only the player with the ball can pass',
    shot: 'Only the player with the ball can shoot, and only into the net',
};

export function usePlanning({ board, side, enabled, planned, setPlanned, keys, onReady }: Args): UsePlanning {
    const [selected, setSelected] = useState<{ id: number; act: Act } | null>(null);
    const [popup, setPopup] = useState<number | null>(null);
    const [detail, setDetail] = useState<{ opponent: boolean; id: number } | null>(null);
    const [flashUndo, setFlashUndo] = useState<number | null>(null);
    const [note, setNote] = useState('');
    const [undoneByTap, setUndone] = useState(false);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const say = useCallback((text: string) => {
        setNote(text);
        if (noteTimer.current) clearTimeout(noteTimer.current);
        noteTimer.current = setTimeout(() => setNote(''), 3200);
    }, []);
    useEffect(() => () => {
        if (flashTimer.current) clearTimeout(flashTimer.current);
        if (noteTimer.current) clearTimeout(noteTimer.current);
    }, []);

    // Everything is dropped when planning stops (committed, resolving, a new turn).
    useEffect(() => {
        if (!enabled) {
            setSelected(null);
            setPopup(null);
        }
    }, [enabled]);

    /** Cells by action for a player; the engine decides, empty means unavailable. */
    const actionsOf = useCallback(
        (id: number): Record<Act, ActAvailability> | null => {
            if (!board || side === undefined) return null;
            const modes = modesFor(board, side, id);
            const out = {} as Record<Act, ActAvailability>;
            for (const act of ACT_ORDER) {
                if (!modes.includes(ACT_MOVE[act])) { out[act] = { ok: false, why: WHY[act] }; continue; }
                const n = availableCells(board, side, id, ACT_MOVE[act], planned).length;
                out[act] = { ok: n > 0, why: n > 0 ? '' : act === 'shot' ? 'Too far from goal' : 'No cell in reach' };
            }
            return out;
        },
        [board, side, planned],
    );

    const usable = useMemo(
        () => (board && side !== undefined ? Array.from({ length: 6 }, (_, id) => {
            const a = actionsOf(id);
            return a ? ACT_ORDER.filter((act) => a[act].ok) : [];
        }) : []),
        [board, side, actionsOf],
    );

    const availability = useMemo(() => (selected ? actionsOf(selected.id) : null), [selected, actionsOf]);
    const targets = useMemo(() => {
        if (!enabled || !selected || !board || side === undefined) return [];
        return availableCells(board, side, selected.id, ACT_MOVE[selected.act], planned);
    }, [enabled, selected, board, side, planned]);

    const select = useCallback((id: number) => {
        const list = usable[id] ?? [];
        if (!list.length) {
            say('No move for this player this turn');
            return;
        }
        setPopup(null);
        setSelected({ id, act: list[0] });
    }, [usable, say]);

    const cycle = useCallback(() => {
        setSelected((s) => {
            if (!s) return s;
            const list = usable[s.id] ?? [];
            if (list.length < 2) return s;
            return { id: s.id, act: list[(list.indexOf(s.act) + 1) % list.length] };
        });
    }, [usable]);

    const revert = useCallback((id: number) => {
        if (!board || side === undefined) return;
        const rest = planned.filter((m) => m.player_id !== id);
        const kept = keepValidMoves(board, side, rest);
        if (kept.length < rest.length) say('Also undid a move that depended on this one');
        setPlanned(kept);
        setSelected(null);
        setUndone(true);
    }, [board, side, planned, setPlanned, say]);

    /** Select a player from outside the pitch (keys, details sheet): a planned one is reverted first, with moves that depended on it. */
    const pick = useCallback((id: number) => {
        if (!enabled || selected?.id === id) return;
        if (planned.some((m) => m.player_id === id)) revert(id);
        select(id);
    }, [enabled, selected, planned, revert, select]);

    const tapPlayer = useCallback((id: number) => {
        if (!enabled) return;
        if (selected?.id === id) { cycle(); return; }
        if (planned.some((m) => m.player_id === id)) { revert(id); return; }
        select(id);
    }, [enabled, selected, cycle, planned, revert, select]);

    const tapOpponent = useCallback((id: number) => {
        if (!enabled) return;
        setSelected(null);
        setPopup((p) => (p === id ? null : id));
    }, [enabled]);

    const tapTarget = useCallback((pos: Pos) => {
        if (!enabled || !selected || !board || side === undefined) return;
        if (!targets.some((c) => samePos(c, pos))) return;
        const move = ACT_MOVE[selected.act];
        setPlanned(planMove(board, side, planned, selected.id, move, pos));
        // On touch there is no hover: show the undo badge for a moment.
        setFlashUndo(selected.id);
        if (flashTimer.current) clearTimeout(flashTimer.current);
        const id = selected.id;
        flashTimer.current = setTimeout(() => setFlashUndo((f) => (f === id ? null : f)), 2500);
        setSelected(null);
    }, [enabled, selected, board, side, targets, planned, setPlanned]);

    const tapBackground = useCallback(() => {
        setSelected(null);
        setPopup(null);
    }, []);

    const pickAct = useCallback((act: Act) => {
        if (!selected || !availability) { say('Tap a player first'); return; }
        if (!availability[act].ok) { say(availability[act].why); return; }
        setSelected({ id: selected.id, act });
    }, [selected, availability, say]);

    const selCell = selected && board && side !== undefined ? (side === Side.Team1 ? board.team1 : board.team2)[selected.id] : undefined;
    const hereOk = useMemo(() => {
        if (!enabled || !selected || !selCell || !board || side === undefined) return false;
        if (!(usable[selected.id] ?? []).includes('tackle')) return false;
        return availableCells(board, side, selected.id, ACT_MOVE.tackle, planned).some((c) => samePos(c, selCell));
    }, [enabled, selected, selCell, board, side, usable, planned]);
    const tackleHere = useCallback(() => {
        if (!hereOk || !selected || !selCell || !board || side === undefined) return;
        setPlanned(planMove(board, side, planned, selected.id, ACT_MOVE.tackle, selCell));
        setSelected(null);
    }, [hereOk, selected, selCell, board, side, planned, setPlanned]);

    const undo = useCallback((id: number) => revert(id), [revert]);
    const clear = useCallback(() => { setSelected(null); setPopup(null); }, []);

    // Keyboard (desktop): 1-6 select the cards left to right, R/T/P/S action, H tackle here, Space cycle, Enter ready, Esc cancel.
    useEffect(() => {
        if (!keys || !enabled) return;
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement | null;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const k = e.key.toLowerCase();
            if (k >= '1' && k <= '6') {
                pick(Number(k) - 1);
                e.preventDefault();
            } else if (k === ' ') {
                if (selected) { cycle(); e.preventDefault(); }
            } else if (k === 'enter') {
                if ((e.target as HTMLElement | null)?.tagName === 'BUTTON') return;
                onReady();
                e.preventDefault();
            } else if (k === 'escape') {
                if (selected || popup !== null || detail) { clear(); setDetail(null); e.preventDefault(); }
            } else if (k === 'h') {
                tackleHere();
                e.preventDefault();
            } else if (k === 'r' || k === 't' || k === 'p' || k === 's') {
                const act = { r: 'run', t: 'tackle', p: 'pass', s: 'shot' }[k] as Act;
                pickAct(act);
                e.preventDefault();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [keys, enabled, selected, popup, detail, pick, cycle, pickAct, clear, onReady, tackleHere]);

    // A move may have been planned for a player that later is no longer valid (a poll replaced the board).
    useEffect(() => {
        if (selected && usable.length && !(usable[selected.id] ?? []).includes(selected.act)) {
            const list = usable[selected.id] ?? [];
            setSelected(list.length ? { id: selected.id, act: list[0] } : null);
        }
    }, [usable, selected]);

    return { selected, popup, detail, flashUndo, note, availability, targets, usable, tapPlayer, tapOpponent, tapTarget, tapBackground, pickAct, hereOk, tackleHere, cycle, select, pick, undo, setDetail, clear, undoneByTap };
}
