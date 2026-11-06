'use client';

// History of the turns played: newest first, a row per turn with chips for what
// happened, expandable to every contest with its odds and roll, and a Replay
// button per turn. On a phone it opens as a sheet; on a desktop it is a panel.

import { useEffect, useRef, type CSSProperties } from 'react';
import { Side } from '@/lib/backend';
import { eventsOf, type Numbers, type PlayedTurn, type Tone } from '@/lib/turns';

const TONE: Record<Tone, { fg: string; bg: string }> = {
    good: { fg: '#86efac', bg: 'rgba(74,222,128,0.14)' },
    bad: { fg: '#fca5a5', bg: 'rgba(248,113,113,0.14)' },
    neutral: { fg: '#c8c8d1', bg: '#2a2a2a' },
};

const chip = (tone: Tone): CSSProperties => ({ padding: '3px 7px', borderRadius: 999, background: TONE[tone].bg, color: TONE[tone].fg, font: '600 11px/1 var(--mf)', whiteSpace: 'nowrap' });

export interface HistoryListProps {
    turns: PlayedTurn[];
    mine: Side;
    numbers: Numbers;
    /** The turn that is open. */
    expanded: number | null;
    onToggle: (turn: number) => void;
    onReplay: (turn: PlayedTurn) => void;
    /** The turn being replayed right now. */
    replaying?: number | null;
    disabled?: boolean;
}

export function HistoryList({ turns, mine, numbers, expanded, onToggle, onReplay, replaying, disabled }: HistoryListProps) {
    const openRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        openRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, [expanded]);
    if (!turns.length) {
        return <div data-testid="history-empty" style={{ padding: '12px 4px', font: '500 12px/1.4 var(--mf)', color: '#8d8d99' }}>No turns played yet. Every turn shows up here with its rolls.</div>;
    }
    return (
        <div data-testid="history-list" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {[...turns].reverse().map((t) => {
                const events = eventsOf(t, mine, numbers);
                const open = expanded === t.turn;
                return (
                    <div key={t.turn} ref={open ? openRef : undefined} data-testid={`history-turn-${t.turn}`} data-open={open ? 'true' : undefined} style={{ borderRadius: 10, border: `1px solid ${open ? '#4a4a52' : '#2e2e2e'}`, background: open ? '#202020' : '#171717', overflow: 'hidden' }}>
                        <button
                            type="button"
                            data-testid={`history-toggle-${t.turn}`}
                            aria-expanded={open}
                            onClick={() => onToggle(t.turn)}
                            style={{ width: '100%', minHeight: 44, padding: '8px 10px', border: 0, background: 'transparent', color: '#fff', display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left' }}
                        >
                            <span style={{ font: '700 13px var(--mf)', flex: 'none' }}>Turn {t.turn}</span>
                            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                {events.length === 0 ? <span style={{ font: '500 11px var(--mf)', color: '#8d8d99' }}>No contests</span> : events.slice(0, 4).map((e, i) => <span key={i} style={chip(e.tone)}>{e.chip}</span>)}
                                {events.length > 4 && <span style={{ font: '500 11px/1.6 var(--mf)', color: '#a1a1aa' }}>+{events.length - 4}</span>}
                            </span>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#c8c8d1" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }}><path d="M6 9l6 6 6-6" /></svg>
                        </button>
                        {open && (
                            <div data-testid={`history-events-${t.turn}`} style={{ padding: '0 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {events.length === 0 && <span style={{ font: '500 12px/1.4 var(--mf)', color: '#a1a1aa' }}>Nothing was contested this turn.</span>}
                                {events.map((e, i) => (
                                    <div key={i} data-testid="history-event" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', font: '500 12px/1.35 var(--mf)', color: '#e4e4e7' }}>
                                        <span style={{ flex: 'none', minWidth: 38, padding: '2px 0', borderRadius: 6, background: TONE[e.tone].bg, color: TONE[e.tone].fg, font: '700 10px/1.2 var(--mf)', textAlign: 'center' }}>{e.kind === 'goal' ? 'GOAL' : e.kind === 'foul' ? 'FOUL' : `STEP ${e.step + 1}`}</span>
                                        <span style={{ flex: 1, minWidth: 0 }}>{e.text}</span>
                                    </div>
                                ))}
                                <button
                                    type="button"
                                    data-testid={`history-replay-${t.turn}`}
                                    disabled={disabled}
                                    onClick={() => onReplay(t)}
                                    style={{ alignSelf: 'flex-start', height: 36, padding: '0 14px', borderRadius: 10, border: '1px solid #3a3a3a', background: replaying === t.turn ? '#0052ff' : '#1e1e1e', color: '#fff', font: '700 13px var(--mf)', opacity: disabled ? 0.5 : 1 }}
                                >
                                    Replay turn {t.turn}
                                </button>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

/** The phone's History: a sheet from the bottom. */
export function HistorySheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <div data-testid="history-sheet-wrap" style={{ position: 'fixed', inset: 0, zIndex: 60 }}>
            <div data-testid="history-backdrop" onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.55)' }} />
            <div data-testid="history-panel" role="dialog" aria-label="History" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '82vh', display: 'flex', flexDirection: 'column', background: '#171717', borderTop: '1px solid #3a3a3a', borderRadius: '16px 16px 0 0', boxShadow: '0 -8px 24px rgba(0,0,0,0.5)', maxWidth: 480, margin: '0 auto' }}>
                <div style={{ height: 52, flex: 'none', padding: '0 8px 0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #2e2e2e', font: '700 16px var(--mf)' }}>
                    <span>History</span>
                    <button type="button" data-testid="history-close" aria-label="Close history" onClick={onClose} style={{ width: 44, height: 44, border: 0, background: 'transparent', color: '#fff', font: '500 22px var(--mf)' }}>×</button>
                </div>
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12 }}>{children}</div>
            </div>
        </div>
    );
}
