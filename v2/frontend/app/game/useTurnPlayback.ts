'use client';

// Plays a resolved turn beat by beat: the trails of both plans, each step of the
// engine's frames (~500ms), and a pause at every contest for its card (~2s).
// Used for the live resolution (autoplay, then back to planning) and for the
// replay of a past turn (autoplay, then step back and forward, 1x/2x).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Side, type Board, type Move } from '@/lib/backend';
import { beatsOf, stepCount, type Beat, type Contest, type PlayedTurn } from '@/lib/turns';

export const REVEAL_MS = 1200;
export const STEP_MS = 500;
export const GOAL_MS = 2200;
export const FOUL_MS = 1600;
export const CANCEL_MS = 2400;
export const SNAP_MS = 900;
/** The clash card: appears, the marker sweeps (sub 1), the result lands (sub 2), moves on. */
export const CLASH_SWEEP_AT = 150;
export const CLASH_RESULT_AT = 1250;
export const CLASH_END_AT = 2150;

export type Speed = 1 | 2;

interface State {
    turn: PlayedTurn | null;
    idx: number;
    /** Phase inside a clash beat: 0 card in, 1 marker sweeping, 2 result shown. */
    sub: 0 | 1 | 2;
    playing: boolean;
    speed: Speed;
}

/** What the pitch shows right now. */
export interface TurnView {
    board: Board;
    origin: Board;
    /** Trails of our plan and theirs (only at the start of a turn). */
    mine: Move[];
    theirs: Move[];
    /** Players glide between boards (not when the board jumps to kick-off or the penalty spot). */
    animate: boolean;
    contest?: Contest;
    sub: 0 | 1 | 2;
    goal?: Side;
    /** Lined-up players to mark (both teams' when the penalties cancel). */
    fouls: { side: Side; players: number[] }[];
    /** The banner over the pitch: a penalty, or both teams lined up so it is cancelled. */
    foulBanner?: { kind: 'penalty'; side: Side; players: number[] } | { kind: 'cancel' };
    /** "Start" or "Step 2/5". */
    stepLabel: string;
    beat: Beat;
}

export interface Playback {
    view: TurnView | null;
    idx: number;
    beats: Beat[];
    playing: boolean;
    speed: Speed;
    /** Index of the goal beat, -1 when the turn has none. */
    goalAt: number;
    atEnd: boolean;
    atStart: boolean;
    play: () => void;
    next: () => void;
    prev: () => void;
    skip: () => void;
    toggleSpeed: () => void;
}

const fresh = (turn: PlayedTurn | null, speed: Speed): State => ({ turn, idx: 0, sub: 0, playing: !!turn, speed });

export function useTurnPlayback(turn: PlayedTurn | null, mine: Side, onEnd: (turn: PlayedTurn) => void): Playback {
    const [st, setSt] = useState<State>(() => fresh(turn, 1));
    const onEndRef = useRef(onEnd);
    onEndRef.current = onEnd;
    const beats = useMemo(() => (turn ? beatsOf(turn, mine) : []), [turn, mine]);

    // A new turn restarts the playback (derived first so no stale frame is drawn).
    const cur: State = st.turn === turn ? st : fresh(turn, st.speed);
    useEffect(() => {
        if (st.turn !== turn) setSt(fresh(turn, st.speed));
    }, [st.turn, st.speed, turn]);

    const { idx, playing, speed } = cur;
    useEffect(() => {
        if (!turn || st.turn !== turn || !playing) return;
        const beat = beats[idx];
        if (!beat) return;
        const timers: ReturnType<typeof setTimeout>[] = [];
        const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
        const advance = () => setSt((s) => (s.turn === turn && s.idx === idx ? { ...s, idx: idx + 1, sub: 0 } : s));
        const sub = (n: 1 | 2) => setSt((s) => (s.turn === turn && s.idx === idx ? { ...s, sub: n } : s));
        if (beat.k === 'end') {
            setSt((s) => (s.turn === turn ? { ...s, playing: false, sub: 2 } : s));
            onEndRef.current(turn);
            return;
        }
        if (beat.k === 'clash') {
            at(CLASH_SWEEP_AT, () => sub(1));
            at(CLASH_RESULT_AT / speed, () => sub(2));
            at(CLASH_END_AT / speed, advance);
        } else {
            const ms = beat.k === 'reveal' ? REVEAL_MS : beat.k === 'goal' ? GOAL_MS : beat.k === 'foul' ? FOUL_MS : beat.k === 'cancel' ? CANCEL_MS : beat.k === 'frame' && beat.snap ? SNAP_MS : STEP_MS;
            at(ms / speed, advance);
        }
        return () => timers.forEach(clearTimeout);
    }, [turn, st.turn, beats, idx, playing, speed]);

    const goto = useCallback((to: number) => {
        setSt((s) => ({ ...(s.turn === turn ? s : fresh(turn, s.speed)), idx: Math.max(0, Math.min(beats.length - 1, to)), sub: 2, playing: false }));
    }, [turn, beats.length]);

    const view = useMemo((): TurnView | null => {
        if (!turn) return null;
        const beat = beats[Math.min(idx, beats.length - 1)];
        if (!beat) return null;
        const total = stepCount(turn);
        const f = beat.k === 'reveal' ? -1 : beat.k === 'end' ? turn.frames.length - 1 : beat.f;
        const frame = f >= 0 ? turn.frames[f] : undefined;
        // step number: frames before f that are steps
        const stepsDone = f < 0 ? 0 : Math.min(total, turn.frames.slice(0, f + 1).filter((x) => x.kind === 'Move' || x.kind === 'GoalTeam1' || x.kind === 'GoalTeam2').length);
        const opp = mine === Side.Team1 ? Side.Team2 : Side.Team1;
        return {
            board: frame ? frame.board : turn.start,
            origin: turn.start,
            mine: beat.k === 'reveal' ? turn.moves[mine] : [],
            theirs: beat.k === 'reveal' ? turn.moves[opp] : [],
            animate: beat.k !== 'reveal' && !(beat.k === 'frame' && beat.snap),
            contest: beat.k === 'clash' ? beat.contest : undefined,
            sub: beat.k === 'clash' ? cur.sub : 2,
            goal: beat.k === 'goal' ? beat.scorer : undefined,
            fouls: beat.k === 'foul' ? [{ side: beat.side, players: beat.players }]
                : beat.k === 'cancel' && turn.cancelledLines ? [Side.Team1, Side.Team2].map((s) => ({ side: s, players: turn.cancelledLines![s] })) : [],
            foulBanner: beat.k === 'foul' ? { kind: 'penalty', side: beat.side, players: beat.players } : beat.k === 'cancel' ? { kind: 'cancel' } : undefined,
            stepLabel: stepsDone === 0 ? 'Start' : `Step ${stepsDone}/${total}`,
            beat,
        };
    }, [turn, beats, idx, cur.sub, mine]);

    const goalAt = beats.findIndex((b) => b.k === 'goal');
    return {
        view,
        idx,
        beats,
        playing,
        speed,
        goalAt,
        atEnd: idx >= beats.length - 1,
        atStart: idx === 0,
        play: () => setSt((s) => ({ ...fresh(turn, s.speed), speed: s.speed })),
        next: () => goto(idx + 1),
        prev: () => goto(idx - 1),
        skip: () => {
            if (!turn) return;
            setSt((s) => ({ ...(s.turn === turn ? s : fresh(turn, s.speed)), idx: beats.length - 1, sub: 2, playing: false }));
            onEndRef.current(turn);
        },
        toggleSpeed: () => setSt((s) => ({ ...(s.turn === turn ? s : fresh(turn, s.speed)), speed: s.speed === 2 ? 1 : 2 })),
    };
}
