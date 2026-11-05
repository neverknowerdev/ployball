'use client';

// What the pitch shows while a turn resolves or replays: the clash card over the
// cell of a contest (both sides, action, chance, an odds bar with the roll), the
// goal flash and banner, the step counter; plus the replay controls and the
// after-turn toast.

import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { Side } from '@/lib/backend';
import { ACT_SHORT } from '@/lib/match';
import { KIND_TITLE, interceptorOf, toastLines, type Contest, type Numbers, type TurnEvent } from '@/lib/turns';
import type { PitchCtx } from './MatchPitch';
import type { Playback, TurnView } from './useTurnPlayback';

const ME = '#a78bfa';
const OPP = '#fb7185';
const WIN = '#4ade80';

/** The roll's position on a bar that has our chance on the left: the challenger wins when `roll < chance`. */
function markerPct(c: Contest, mine: Side): number {
    return c.challenger === mine ? c.roll : 100 - c.roll;
}

function PartyBlock({ c, side, mine, numbers, done }: { c: Contest; side: Side; mine: boolean; numbers: Numbers; done: boolean }) {
    const p = c.parties[side];
    const won = done && c.winner === side;
    const lost = done && c.winner !== side;
    const color = mine ? ME : OPP;
    const num = p.id !== undefined ? numbers[side][p.id] : undefined;
    return (
        <div
            data-testid={`clash-${mine ? 'me' : 'opp'}`}
            data-winner={won ? 'true' : undefined}
            style={{
                flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '5px 6px', borderRadius: 8,
                border: `1.5px solid ${won ? WIN : `${color}66`}`, background: won ? 'rgba(74,222,128,0.16)' : `${color}1f`,
                opacity: lost ? 0.5 : 1, transition: 'opacity .25s, border-color .25s, background-color .25s',
                display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start',
            }}
        >
            <span style={{ font: '700 11px/1.1 var(--mf)', color: mine ? '#ddd6fe' : '#fecdd3', whiteSpace: 'nowrap' }}>
                {mine ? 'Your ' : 'Their '}{num !== undefined ? `#${num} ` : ''}{c.kind === 'save' ? 'SAVE' : ACT_SHORT[p.act]}
            </span>
            <span style={{ font: '800 16px/1 var(--mf)', color: '#fff' }}>{p.pct !== undefined ? `${Math.round(p.pct)}%` : '–'}</span>
        </div>
    );
}

export function ClashCard({ ctx, c, sub, mine, numbers }: { ctx: PitchCtx; c: Contest; sub: 0 | 1 | 2; mine: Side; numbers: Numbers }) {
    const opp = mine === Side.Team1 ? Side.Team2 : Side.Team1;
    const done = sub >= 2;
    const w = 206;
    const h = c.known && c.kind !== 'save' ? 118 : 92;
    const { x, y } = ctx.center(c.cell);
    const S = ctx.S;
    let top = y - S / 2 - h - 10;
    let below = false;
    if (top < 4) { top = y + S / 2 + 10; below = true; }
    const left = Math.max(4, Math.min(ctx.fieldW - w - 4, x - w / 2));
    const ax = Math.max(12, Math.min(w - 24, x - left - 6));
    const myPct = c.parties[mine].pct ?? 0;
    const winnerMine = c.winner === mine;
    const interceptor = c.kind === 'intercept' ? interceptorOf(c) : undefined;
    const title = `${KIND_TITLE[c.kind].toUpperCase()} · STEP ${c.step + 1}`;
    const resultText = (() => {
        const who = winnerMine ? 'You win' : 'They win';
        if (c.kind === 'save') return 'Saved';
        if (c.kind === 'intercept') return interceptor === c.winner ? (winnerMine ? 'You intercept it' : 'Intercepted') : winnerMine ? 'Ball carried on' : 'Ball carried on';
        return who;
    })();
    const box: CSSProperties = {
        position: 'absolute', zIndex: 12, left, top, width: w, height: h, boxSizing: 'border-box', padding: 8, borderRadius: 12,
        background: 'rgba(17,17,17,0.96)', border: '1px solid #4a4a52', boxShadow: '0 6px 18px rgba(0,0,0,0.6)',
        display: 'flex', flexDirection: 'column', gap: 5, pointerEvents: 'none',
    };
    return (
        <>
            <div aria-hidden="true" className="mp-clash-ring" style={{ left: x - S * 0.6, top: y - S * 0.6, width: S * 1.2, height: S * 1.2 }} />
            <div data-testid="clash-card" data-kind={c.kind} data-known={c.known ? 'true' : 'false'} data-sub={sub} style={box} role="status">
                <span style={{ font: '700 10px/1 var(--mf)', letterSpacing: '0.06em', color: '#c8c8d1' }}>{title}</span>
                <div style={{ display: 'flex', gap: 6, width: '100%' }}>
                    <PartyBlock c={c} side={mine} mine numbers={numbers} done={done} />
                    <PartyBlock c={c} side={opp} mine={false} numbers={numbers} done={done} />
                </div>
                {c.known && c.kind !== 'save' && (
                    <div data-testid="clash-bar" style={{ position: 'relative', display: 'flex', width: '100%', height: 8, borderRadius: 4, background: '#2e2e2e', flex: 'none' }}>
                        <div style={{ width: `${myPct}%`, background: ME, borderRadius: '4px 0 0 4px' }} />
                        <div style={{ flex: 1, background: OPP, borderRadius: '0 4px 4px 0' }} />
                        <div
                            data-testid="clash-marker"
                            style={{
                                position: 'absolute', top: -3, height: 14, width: 3, marginLeft: -1.5, borderRadius: 2, background: '#fff', boxShadow: '0 0 6px #fff',
                                left: sub === 0 ? '0%' : `${Math.min(100, Math.max(0, markerPct(c, mine)))}%`, opacity: sub === 0 ? 0 : 1,
                                transition: 'left 1s cubic-bezier(.2,.75,.25,1.05), opacity .15s',
                            }}
                        />
                    </div>
                )}
                <span data-testid="clash-result" style={{ font: '700 11px/1.2 var(--mf)', color: done ? (winnerMine ? WIN : '#fecdd3') : '#8d8d99', minHeight: 13 }}>
                    {done ? `${resultText}${c.known && c.kind !== 'save' ? ` · roll ${c.roll}` : ''}` : c.known ? 'Rolling…' : ''}
                    {done && c.known && c.kind === 'intercept' && c.shot ? ' · shot −10' : ''}
                    {done && !c.known ? ' · roll not recorded' : ''}
                </span>
                <span aria-hidden="true" style={{ position: 'absolute', width: 10, height: 10, left: ax, background: 'rgba(17,17,17,0.96)', transform: 'rotate(45deg)', ...(below ? { top: -6, borderLeft: '1px solid #4a4a52', borderTop: '1px solid #4a4a52' } : { bottom: -6, borderRight: '1px solid #4a4a52', borderBottom: '1px solid #4a4a52' }) }} />
            </div>
        </>
    );
}

export function GoalBurst({ ctx, scorer, mine, text }: { ctx: PitchCtx; scorer: Side; mine: Side; text: string }) {
    // The scored net is the far end for our goals and our own end for theirs.
    const farEnd = scorer === mine;
    const v = ctx.view.vertical;
    const depth = (v ? ctx.fieldH : ctx.fieldW) * 0.3;
    const edge = v ? (farEnd ? { top: 0, left: 0, width: '100%', height: depth } : { bottom: 0, left: 0, width: '100%', height: depth })
        : (farEnd ? { right: 0, top: 0, height: '100%', width: depth } : { left: 0, top: 0, height: '100%', width: depth });
    const toward = v ? (farEnd ? 'to bottom' : 'to top') : (farEnd ? 'to left' : 'to right');
    return (
        <>
            <div data-testid="goal-flash" aria-hidden="true" className="mp-goal-flash" style={{ position: 'absolute', zIndex: 11, pointerEvents: 'none', background: `linear-gradient(${toward}, rgba(255,255,255,0.75), rgba(255,255,255,0))`, ...edge }} />
            <div style={{ position: 'absolute', zIndex: 13, left: 0, right: 0, top: '42%', display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
                <span data-testid="goal-banner" className="mp-goal-banner" style={{ padding: '8px 16px', borderRadius: 999, background: scorer === mine ? '#16a34a' : '#dc2626', color: '#fff', font: '800 20px/1 var(--mf)', letterSpacing: '0.04em', boxShadow: '0 6px 18px rgba(0,0,0,0.5)', whiteSpace: 'nowrap' }}>
                    GOAL! <span style={{ font: '600 12px var(--mf)', letterSpacing: 0, marginLeft: 4 }}>{text}</span>
                </span>
            </div>
        </>
    );
}

/** Everything a turn playback draws inside the field. */
export function TurnOverlay({ ctx, view, mine, numbers, goalText }: { ctx: PitchCtx; view: TurnView; mine: Side; numbers: Numbers; goalText: string }) {
    return (
        <>
            <div style={{ position: 'absolute', zIndex: 12, left: 0, right: 0, top: 6, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
                <span data-testid="step-label" style={{ padding: '3px 10px', borderRadius: 999, background: 'rgba(17,17,17,0.85)', border: '1px solid #4a4a52', font: '700 11px/1 var(--mf)', color: '#fff' }}>{view.stepLabel}</span>
            </div>
            {view.contest && <ClashCard key={view.contest.index} ctx={ctx} c={view.contest} sub={view.sub} mine={mine} numbers={numbers} />}
            {view.goal !== undefined && <GoalBurst ctx={ctx} scorer={view.goal} mine={mine} text={goalText} />}
        </>
    );
}

// ------------------------------------------------------------ replay bar

const barBtn: CSSProperties = { height: 36, minWidth: 40, padding: '0 10px', borderRadius: 10, border: '1px solid #3a3a3a', background: '#1e1e1e', color: '#fff', font: '700 13px var(--mf)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' };

/** Step back / forward, replay and 1x/2x, in the place of the action strip. */
export function ReplayBar({ pb, height }: { pb: Playback; height: number }) {
    return (
        <div data-testid="replay-bar" style={{ height, display: 'flex', gap: 6, alignItems: 'center', boxSizing: 'border-box', padding: '1px 0' }}>
            <button type="button" data-testid="replay-prev" aria-label="Step back" onClick={pb.prev} disabled={pb.atStart} style={{ ...barBtn, opacity: pb.atStart ? 0.4 : 1 }}>◀</button>
            <button type="button" data-testid="replay-next" aria-label="Step forward" onClick={pb.next} disabled={pb.atEnd} style={{ ...barBtn, opacity: pb.atEnd ? 0.4 : 1 }}>▶</button>
            <button type="button" data-testid="replay-play" onClick={pb.play} style={{ ...barBtn, flex: 1 }}>{pb.playing ? 'Restart' : 'Play again'}</button>
            <button type="button" data-testid="replay-speed" aria-label="Playback speed" onClick={pb.toggleSpeed} style={{ ...barBtn, minWidth: 48 }}>{pb.speed}x</button>
        </div>
    );
}

// ----------------------------------------------------------------- toast

const TOAST_MS = 7000;

/** The result of the turn that just played, over the bottom of the pitch for 7 seconds. */
export function TurnToast({ events, onReplay, onDetails, onClose }: { events: TurnEvent[]; onReplay: () => void; onDetails: () => void; onClose: () => void }): ReactNode {
    useEffect(() => {
        const t = setTimeout(onClose, TOAST_MS);
        return () => clearTimeout(t);
    }, [onClose]);
    const { lines, more } = toastLines(events);
    return (
        <div data-testid="turn-toast" role="status" style={{ position: 'absolute', zIndex: 14, left: 8, width: 'min(560px, calc(100% - 16px))', bottom: 8, boxSizing: 'border-box', borderRadius: 12, background: 'rgba(17,17,17,0.94)', border: '1px solid #4a4a52', boxShadow: '0 6px 18px rgba(0,0,0,0.6)', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '8px 4px 8px 12px' }}>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {lines.map((t, i) => <span key={i} data-testid="toast-line" style={{ font: '600 12px/1.3 var(--mf)', color: '#fff' }}>{t}</span>)}
                    <span style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        {more > 0 && <span style={{ font: '500 11px/1 var(--mf)', color: '#a1a1aa' }}>+{more} more</span>}
                        <button type="button" data-testid="toast-replay" onClick={onReplay} style={{ padding: '4px 0', border: 0, background: 'transparent', color: '#93b4ff', font: '700 12px/1 var(--mf)' }}>Replay</button>
                        <button type="button" data-testid="toast-details" onClick={onDetails} style={{ padding: '4px 0', border: 0, background: 'transparent', color: '#93b4ff', font: '600 12px/1 var(--mf)' }}>Details in History</button>
                    </span>
                </div>
                <button type="button" data-testid="toast-close" aria-label="Close result" onClick={onClose} style={{ flex: 'none', width: 32, height: 32, padding: 0, border: 0, background: 'transparent', color: '#c8c8d1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
            </div>
            <div className="mp-toastbar" style={{ height: 3, background: '#93b4ff', animationDuration: `${TOAST_MS}ms` }} />
        </div>
    );
}
