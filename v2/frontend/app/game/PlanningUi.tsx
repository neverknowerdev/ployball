'use client';

// The controls around the pitch while planning: player cards, the action strip,
// the status line, the floating tip, the details sheet and the style menu.

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Side, type Board, type Move } from '@/lib/backend';
import { isOffBalance, roleOf as engineRoleOf } from '@/lib/engine';
import { Role, type TeamKit } from '@/lib/kits';
import { PlayerFigure } from './PlayerFigure';
import { PITCH_THEMES, PitchTheme } from '@/lib/pitchTheme';
import {
    ACT_COLOR, ACT_ICON, ACT_NAME, ACT_ORDER, OFF_BALANCE_COLOR, REACH, ROLE_FULL, TRAIL_STYLES, TrailStyle,
    actOf, toKitRole, type Act,
} from '@/lib/match';
import type { ActAvailability } from './usePlanning';

const dimColor = (act: Act) => `${ACT_COLOR[act]}73`;

// ------------------------------------------------------------------- cards

export interface CardsProps {
    /** The turn's board before any planned move. */
    board: Board;
    side: Side;
    numbers: number[];
    planned: Move[];
    selected: { id: number; act: Act } | null;
    usable: Act[][];
    holderId?: number;
    desktop: boolean;
    /** Our kit: on desktop each card shows the player's figure on its left. */
    kit?: TeamKit;
    onSelect: (id: number) => void;
    onInfo: (id: number) => void;
}

function Dot({ act, role, usable, off, ringed }: { act: Act; role: Role; usable: boolean; off: boolean; ringed: boolean }) {
    const has = REACH[role][act] > 0;
    const c = ACT_COLOR[act];
    if (ringed && has) {
        return <span style={{ width: 10, height: 10, margin: -1.5, boxSizing: 'border-box', borderRadius: '50%', flex: 'none', border: `1px solid ${c}`, background: `radial-gradient(circle, ${c} 2.4px, transparent 2.6px)` }} />;
    }
    if (act === 'tackle' && off && has) {
        // off balance: a slashed red ring
        return <span data-testid="dot-tackle-off" style={{ width: 7, height: 7, boxSizing: 'border-box', borderRadius: '50%', flex: 'none', border: `1.5px solid ${OFF_BALANCE_COLOR}`, background: `linear-gradient(to top right, transparent 42%, ${OFF_BALANCE_COLOR} 42%, ${OFF_BALANCE_COLOR} 58%, transparent 58%)` }} />;
    }
    if (!has) return <span style={{ width: 7, height: 7, flex: 'none' }} />;
    if (usable) return <span data-usable="true" style={{ width: 7, height: 7, borderRadius: '50%', flex: 'none', background: c, boxShadow: `0 0 4px ${c}` }} />;
    return <span style={{ width: 6, height: 6, margin: 0.5, boxSizing: 'border-box', borderRadius: '50%', flex: 'none', border: `1.5px solid ${dimColor(act)}`, background: 'transparent' }} />;
}

export function PlayerCards({ board, side, numbers, planned, selected, usable, holderId, desktop, kit, onSelect, onInfo }: CardsProps) {
    const h = desktop ? 56 : 42;
    const figure = desktop && !!kit;
    return (
        <div data-testid="cards" style={{ height: desktop ? 84 : 57, flex: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'flex-start', gap: desktop ? 10 : 4 }}>
            {numbers.map((num, id) => {
                const role = toKitRole(engineRoleOf(board, side, id));
                const plan = planned.find((m) => m.player_id === id);
                const planAct = plan ? actOf(plan.move_type) : undefined;
                const sel = selected?.id === id;
                const off = isOffBalance(board, side, id);
                const tabAct = sel ? selected!.act : planAct;
                const done = !!planAct && !sel;
                const ringAct = sel ? selected!.act : planAct;
                const bg = done ? `linear-gradient(${ACT_COLOR[planAct!]}1a, ${ACT_COLOR[planAct!]}1a), #1e1e1e` : '#1e1e1e';
                const cardStyle: CSSProperties = {
                    width: '100%', height: h, position: 'relative', boxSizing: 'border-box', padding: '6px 3px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: desktop ? 6 : 3,
                    borderRadius: 9, background: bg, color: '#fff', border: done ? `2px solid ${ACT_COLOR[planAct!]}` : '1px solid #2e2e2e', boxShadow: sel ? '0 0 0 2px #fff' : undefined,
                };
                return (
                    <div key={id} style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative' }}>
                        <button
                            type="button"
                            aria-label={`Details for #${num} ${ROLE_FULL[role]}`}
                            data-testid={`card-info-${id}`}
                            onClick={() => onInfo(id)}
                            style={{ position: 'absolute', zIndex: 2, top: -2, right: -3, width: 24, height: 24, padding: 0, border: 0, background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9a9aa6' }}
                        >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 11v6M12 7.2v.1" /></svg>
                        </button>
                        <button
                            type="button"
                            data-testid={`card-${id}`}
                            data-selected={sel ? 'true' : undefined}
                            data-planned={planAct}
                            data-off-balance={off ? 'true' : undefined}
                            data-ball={holderId === id ? 'true' : undefined}
                            aria-label={`#${num} ${ROLE_FULL[role]}${holderId === id ? ' with ball' : ''}${off ? ', off balance' : ''}${planAct ? `, planned ${ACT_NAME[planAct]}` : ''}`}
                            aria-pressed={sel}
                            onClick={() => onSelect(id)}
                            style={figure ? { ...cardStyle, flexDirection: 'row', gap: 10, padding: '4px 10px 4px 6px' } : cardStyle}
                        >
                            {figure && (
                                <PlayerFigure uid={`card-fig-${id}`} role={role} kit={kit!} facing="right" noBase style={{ height: h - 10, width: 'auto', flex: 'none' }} />
                            )}
                            <span style={{ display: 'flex', flexDirection: 'column', alignItems: figure ? 'flex-start' : 'center', gap: desktop ? 6 : 3 }}>
                            <span style={{ display: 'flex', alignItems: 'baseline', gap: 3 }}>
                                <span style={{ font: `800 ${desktop ? 22 : 16}px/1 var(--mf)`, color: '#fff' }}>{num}</span>
                                <span style={{ font: `700 ${desktop ? 11 : 9}px/1 var(--mf)`, color: '#c8c8d1' }}>{role}</span>
                                {holderId === id && (
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Has the ball" style={{ position: 'absolute', left: 4, top: 4 }}>
                                        <circle cx="12" cy="12" r="9" /><path d="M12 8l3.5 2.5-1.3 4h-4.4l-1.3-4z" />
                                    </svg>
                                )}
                            </span>
                            <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, height: 7 }}>
                                {ACT_ORDER.map((a) => (
                                    <Dot key={a} act={a} role={role} usable={(usable[id] ?? []).includes(a)} off={off} ringed={ringAct === a} />
                                ))}
                            </span>
                            </span>
                            {done && (
                                <svg width="12" height="12" viewBox="0 0 12 12" role="img" aria-label="Planned" style={{ position: 'absolute', top: -4, left: -4 }}>
                                    <circle cx="6" cy="6" r="6" fill={ACT_COLOR[planAct!]} />
                                    <path d="M3.2 6.2l1.9 1.9 3.7-3.9" fill="none" stroke="#111" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                            )}
                        </button>
                        <div style={{ height: 13, width: '100%', flex: 'none', display: 'flex', justifyContent: 'center' }}>
                            {tabAct ? (
                                <span
                                    data-testid={`card-tab-${id}`}
                                    style={{ display: 'block', width: '88%', height: 13, borderRadius: '0 0 6px 6px', background: ACT_COLOR[tabAct], color: '#111', font: '800 9px/13px var(--mf)', letterSpacing: '0.08em', textTransform: 'uppercase', textAlign: 'center', whiteSpace: 'nowrap', opacity: sel && planAct !== selected!.act ? 0.7 : 1 }}
                                >
                                    {ACT_NAME[tabAct]}
                                </span>
                            ) : off ? (
                                <span data-testid={`card-offbar-${id}`} style={{ display: 'block', width: '70%', height: 3, borderRadius: '0 0 3px 3px', background: OFF_BALANCE_COLOR }} />
                            ) : null}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

// ------------------------------------------------------------------- strip

export interface StripProps {
    availability: Record<Act, ActAvailability> | null;
    current?: Act;
    role?: Role;
    offBalance: boolean;
    saveLabel: boolean;
    height: number;
    onPick: (act: Act) => void;
    /** Tackle on the own cell from the strip: 'slot' a fifth HOLD button, 'split' a HERE pill inside the active Tackle button. */
    here?: { variant: 'slot' | 'split'; ok: boolean; onHere: () => void };
}



export function ActionStrip({ availability, current, role, offBalance, saveLabel, height, onPick, here }: StripProps) {
    const idx = current ? ACT_ORDER.indexOf(current) : -1;
    const slots = here?.variant === 'slot' ? 5 : 4;
    return (
        <div data-testid="strip" style={{ position: 'relative', display: 'flex', height, borderRadius: 10, background: '#1e1e1e', border: '1px solid #2e2e2e', boxSizing: 'content-box', margin: -1 }}>
            {idx >= 0 && (
                <div aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, borderRadius: 10, pointerEvents: 'none', transition: 'left .18s ease-out, background-color .18s ease-out', left: `${(idx * 100) / slots}%`, width: `${100 / slots}%`, backgroundColor: ACT_COLOR[current!] }} />
            )}
            {ACT_ORDER.map((act) => {
                const a = availability?.[act];
                const ok = !!a?.ok;
                const on = current === act;
                const locked = act === 'tackle' && offBalance;
                const reach = role ? REACH[role][act] : 0;
                const sub = locked || (role && reach === 0) ? '' : role ? `${reach} ${reach === 1 ? 'cell' : 'cells'}` : '';
                const label = act === 'tackle' && saveLabel ? 'SAVE' : ACT_NAME[act].toUpperCase();
                const col = on ? '#111' : ok ? '#fff' : '#9a9aa3';
                return (
                    <button
                        key={act}
                        type="button"
                        data-testid={`strip-${act}`}
                        data-active={on ? 'true' : undefined}
                        aria-label={`${ACT_NAME[act]}${ok ? '' : ' (not available)'}`}
                        aria-disabled={!ok}
                        onClick={() => onPick(act)}
                        style={{ position: 'relative', zIndex: 1, flex: '1 1 0', minWidth: 0, height, padding: 0, border: 0, background: 'transparent', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, transition: 'color .18s', color: col, opacity: availability ? (ok ? 1 : 0.85) : 0.6 }}
                    >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 5, font: '700 14px/1 var(--mf)' }}>
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={on ? '#111' : ok ? ACT_COLOR[act] : '#9a9aa3'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ACT_ICON[act]} /></svg>
                            {label}
                        </span>
                        {here?.variant === 'split' && act === 'tackle' && on && here.ok ? (
                            <span
                                role="button"
                                tabIndex={0}
                                data-testid="strip-here"
                                aria-label="Tackle here, on the player's own cell"
                                onClick={(e) => { e.stopPropagation(); here.onHere(); }}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); here.onHere(); } }}
                                style={{ font: '800 10.5px/1 var(--mf)', letterSpacing: '0.05em', height: 17, padding: '0 9px', borderRadius: 9, background: '#fff', color: ACT_COLOR.tackle, display: 'flex', alignItems: 'center', gap: 3, cursor: 'pointer', boxShadow: '0 1px 2px rgba(0,0,0,.35)' }}
                            >
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8" strokeDasharray="4 3" /><circle cx="12" cy="12" r="2" fill="currentColor" /></svg>
                                HERE
                            </span>
                        ) : (
                        <span style={{ font: '600 11.5px/1 var(--mf)', height: 12, display: sub || locked ? 'flex' : 'none', alignItems: 'center', gap: 3, color: on ? '#111' : ok ? '#c8c8d1' : '#9a9aa3' }}>
                            {sub}
                            {locked && (
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-label="Off balance"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>
                            )}
                        </span>
                        )}
                    </button>
                );
            })}
            {here?.variant === 'slot' && (() => {
                const ok = here.ok;
                const col = ok ? '#fff' : '#9a9aa3';
                return (
                    <button
                        type="button"
                        data-testid="strip-here"
                        aria-label={`Hold: tackle on the player's own cell${ok ? '' : ' (not available)'}`}
                        aria-disabled={!ok}
                        onClick={() => ok && here.onHere()}
                        style={{ position: 'relative', zIndex: 1, flex: '1 1 0', minWidth: 0, height, padding: 0, border: 0, borderLeft: '1px solid #2e2e2e', background: 'transparent', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, color: col, opacity: availability ? (ok ? 1 : 0.85) : 0.6 }}
                    >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 5, font: '700 14px/1 var(--mf)' }}>
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={ok ? ACT_COLOR.tackle : '#9a9aa3'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" strokeDasharray="4 3" /><circle cx="12" cy="12" r="2.5" fill={ok ? ACT_COLOR.tackle : '#9a9aa3'} /></svg>
                            HOLD
                        </span>
                        <span style={{ font: '600 11.5px/1 var(--mf)', height: 12, color: ok ? '#c8c8d1' : '#9a9aa3' }}>tackle here</span>
                    </button>
                );
            })()}
        </div>
    );
}

// ------------------------------------------------------------- status line

export type StatusTone = 'neutral' | 'warn' | 'error' | 'replay' | 'live';

const TONE_COLOR: Record<StatusTone, string> = { neutral: '#c8c8d1', warn: '#fb923c', error: '#f87171', replay: '#fde68a', live: '#c8c8d1' };

export interface TurnChip {
    turn: number;
    /** One dot per contest: true when we won it. */
    dots: boolean[];
}

/**
 * One line above the Ready row: a divider when there is nothing to say, else
 * one message (error, state, quick feedback, last-turn summary). The chip on the
 * right opens the last turn in History, or steps between turns in a replay.
 */
export function StatusLine({ text, tone = 'neutral', onText, onClose, chip, onChip, step }: {
    text?: ReactNode;
    tone?: StatusTone;
    onText?: () => void;
    onClose?: () => void;
    chip?: TurnChip | null;
    onChip?: () => void;
    /** Replay: "Turn N of M" with previous / next. */
    step?: { turn: number; of: number; onPrev?: () => void; onNext?: () => void };
}) {
    const color = TONE_COLOR[tone];
    const pill: CSSProperties = { flex: 'none', height: 24, padding: '0 9px', boxSizing: 'border-box', borderRadius: 12, background: '#1d1d22', border: '1px solid #33333b', color: '#c8c8d1', font: '600 11px/1 var(--mf)', display: 'flex', alignItems: 'center', gap: 3 };
    const arrow: CSSProperties = { border: 0, background: 'transparent', color: '#c8c8d1', font: '700 13px/1 var(--mf)', padding: '0 4px', height: 22 };
    return (
        <div data-testid="status-line" data-tone={text ? tone : 'empty'} style={{ height: 32, flex: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>
            {text ? (
                <>
                    {(tone === 'warn' || tone === 'error') && <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: color, flex: 'none' }} />}
                    {tone === 'live' && <span style={{ flex: 'none', height: 18, padding: '0 6px', borderRadius: 9, background: '#dc2626', color: '#fff', font: '800 10px/18px var(--mf)', letterSpacing: '0.06em' }}>LIVE</span>}
                    {onText ? (
                        <button type="button" data-testid="status-text" onClick={onText} style={{ flex: 1, minWidth: 0, padding: 0, border: 0, background: 'transparent', textAlign: 'left', font: '500 12.5px/1.2 var(--mf)', color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</button>
                    ) : (
                        <span data-testid="status-text" role="status" style={{ flex: 1, minWidth: 0, font: '500 12.5px/1.2 var(--mf)', color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</span>
                    )}
                    {onClose && <button type="button" aria-label="Close message" data-testid="status-close" onClick={onClose} style={{ flex: 'none', width: 28, height: 28, border: 0, background: 'transparent', color: '#8d8d99', font: '400 16px var(--mf)' }}>×</button>}
                </>
            ) : (
                <span aria-hidden="true" style={{ flex: 1, height: 1, background: '#2c2c33' }} />
            )}
            {step ? (
                <span data-testid="turn-step" style={{ ...pill, padding: '0 2px' }}>
                    <button type="button" aria-label="Previous turn" data-testid="turn-prev" disabled={!step.onPrev} onClick={step.onPrev} style={{ ...arrow, opacity: step.onPrev ? 1 : 0.35 }}>‹</button>
                    Turn {step.turn} of {step.of}
                    <button type="button" aria-label="Next turn" data-testid="turn-next" disabled={!step.onNext} onClick={step.onNext} style={{ ...arrow, opacity: step.onNext ? 1 : 0.35 }}>›</button>
                </span>
            ) : chip ? (
                <button type="button" data-testid="turn-chip" aria-label={`Turn ${chip.turn} in History`} onClick={onChip} style={{ ...pill, cursor: 'pointer' }}>
                    Turn {chip.turn}
                    {chip.dots.map((w, i) => <span key={i} aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: w ? '#4ade80' : '#f87171' }} />)}
                    <span aria-hidden="true" style={{ marginLeft: 1 }}>›</span>
                </button>
            ) : null}
        </div>
    );
}

// ---------------------------------------------------------------- tips

/** A teach-once tip floating at the bottom of the pitch, over our own net. Taps go through it to the pitch, except on ⋯. */
export function FloatingTip({ id, text, onDone, onHideAll }: { id: string; text: string; onDone: () => void; onHideAll: () => void }) {
    const [menu, setMenu] = useState(false);
    const item: CSSProperties = { display: 'block', width: '100%', padding: '10px 12px', border: 0, borderRadius: 8, background: 'transparent', color: '#e4e4ea', font: '500 13px var(--mf)', textAlign: 'left' };
    return (
        <div style={{ position: 'absolute', zIndex: 12, left: 10, right: 10, bottom: 4, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
            <div data-testid="tip" data-tip={id} role="status" className="mp-tip" style={{ position: 'relative', maxWidth: '100%', height: 30, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 8, padding: '0 3px 0 11px', borderRadius: 15, background: 'rgba(17,24,39,0.92)', border: '1px solid rgba(96,165,250,0.45)', boxShadow: '0 4px 14px rgba(0,0,0,.5)' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" style={{ flex: 'none' }}><circle cx="12" cy="12" r="10" /><path d="M12 11v6M12 7.2v.1" /></svg>
                <span style={{ minWidth: 0, font: '500 12.5px/1 var(--mf)', color: '#e0ecff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</span>
                <button type="button" aria-label="Tip options" aria-expanded={menu} data-testid="tip-menu" onClick={() => setMenu((m) => !m)} style={{ pointerEvents: 'auto', flex: 'none', width: 30, height: 24, padding: 0, border: 0, borderRadius: 12, background: menu ? 'rgba(255,255,255,0.12)' : 'transparent', color: menu ? '#fff' : '#a1a1aa', font: '700 15px/1 var(--mf)' }}>⋯</button>
                {menu && (
                    <div role="menu" style={{ pointerEvents: 'auto', position: 'absolute', right: 0, bottom: 36, width: 220, padding: 4, borderRadius: 12, background: '#1d1d22', border: '1px solid #33333b', boxShadow: '0 10px 30px rgba(0,0,0,.6)' }}>
                        <button type="button" role="menuitem" data-testid="tip-done" onClick={() => { setMenu(false); onDone(); }} style={item}>Got it, don&apos;t show again</button>
                        <button type="button" role="menuitem" data-testid="tip-hide-all" onClick={() => { setMenu(false); onHideAll(); }} style={item}>Hide all tips</button>
                        <div style={{ padding: '6px 12px 8px', font: '500 11px var(--mf)', color: '#8d8d99' }}>Turn tips back on in Style</div>
                    </div>
                )}
            </div>
        </div>
    );
}

// ------------------------------------------------------------------ sheets

export interface DetailProps {
    open: boolean;
    opponent: boolean;
    number: number;
    role: Role;
    hasBall: boolean;
    off: boolean;
    onClose: () => void;
    onSelect?: () => void;
}

const RULE: Record<Role, string> = {
    [Role.Midfielder]: 'Midfielders are off balance after any tackle.',
    [Role.Defender]: 'Defenders are off balance after a 2-cell tackle.',
    [Role.Goalkeeper]: 'Goalkeepers are never off balance. Their 2-cell tackle only works along their own goal line.',
    [Role.Forward]: 'Forwards are never off balance (they cannot tackle).',
};

const ODDS: Record<Act, (role: Role) => string> = {
    run: () => '30% in duels',
    tackle: (r) => (REACH[r].tackle ? '80%' : 'Forwards cannot tackle'),
    pass: () => 'Needs the ball',
    shot: (r) => (REACH[r].shot ? '10% less than the defenders’ odds' : 'Goalkeepers cannot shoot'),
};

export function DetailSheet({ open, opponent, number, role, hasBall, off, onClose, onSelect }: DetailProps) {
    if (!open) return null;
    const cells = (n: number) => `${n} ${n === 1 ? 'cell' : 'cells'}`;
    return (
        <div className="mp-sheet-back" onClick={onClose} data-testid="detail-backdrop">
            <div className="mp-sheet" role="dialog" aria-label="Player details" data-testid="detail-sheet" onClick={(e) => e.stopPropagation()}>
                <button type="button" aria-label="Close player details" onClick={onClose} style={{ width: '100%', height: 24, padding: 0, border: 0, background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <span style={{ width: 40, height: 5, borderRadius: 3, background: '#6b6b75' }} />
                </button>
                <div style={{ font: '700 18px/1.2 var(--mf)' }}>#{number} · {ROLE_FULL[role]}{opponent ? ' (opponent)' : ''}</div>
                <div style={{ font: '500 13px/1.4 var(--mf)', color: '#c8c8d1', marginBottom: 10 }}>{opponent ? (off ? 'Off balance: can’t tackle this turn' : 'Opponent') : hasBall ? 'Has the ball' : 'No ball'}</div>
                {off && (
                    <div data-testid="detail-off-balance" style={{ margin: '0 0 12px', padding: '10px 12px', borderRadius: 10, border: `2px solid ${OFF_BALANCE_COLOR}`, background: '#1a1a1f' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: '700 13px/1 var(--mf)', color: OFF_BALANCE_COLOR }}>
                            <span style={{ width: 10, height: 10, borderRadius: '50%', background: OFF_BALANCE_COLOR }} /> Off balance
                        </div>
                        <div style={{ font: '500 13px/1.4 var(--mf)', color: '#e4e4ea', marginTop: 6 }}>
                            {opponent ? 'Tackled last turn: can’t tackle you this turn. Back to normal next turn.' : `Tackled ${role === Role.Defender ? '2 cells' : '1 cell'} last turn: can’t tackle this turn. Back to normal next turn.`}
                        </div>
                    </div>
                )}
                <table style={{ width: '100%', borderCollapse: 'collapse', font: '500 13px/1.3 var(--mf)' }}>
                    <tbody>
                        {ACT_ORDER.map((a) => (
                            <tr key={a} style={{ borderTop: '1px solid #2e2e2e' }}>
                                <td style={{ padding: '8px 0', width: 62, font: '700 13px var(--mf)', color: ACT_COLOR[a] }}>{ACT_NAME[a]}</td>
                                <td style={{ padding: '8px 6px' }}>{REACH[role][a] ? cells(REACH[role][a]) + (a === 'shot' ? ', net only' : '') + (a === 'tackle' && role === Role.Goalkeeper ? ', own goal line only' : '') : 'Not available'}</td>
                                <td style={{ padding: '8px 0', color: '#c8c8d1', textAlign: 'right' }}>{ODDS[a](role)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <div style={{ font: '500 12px/1.4 var(--mf)', color: '#c8c8d1', marginTop: 10 }}>{RULE[role]} Players you don’t move stay put and defend like a run.</div>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                    {!opponent && onSelect && (
                        <button type="button" data-testid="detail-select" onClick={onSelect} style={{ flex: 1, height: 44, borderRadius: 12, border: 0, background: '#fff', color: '#111', font: '700 14px var(--mf)' }}>Select on pitch</button>
                    )}
                    <button type="button" onClick={onClose} style={{ flex: 1, height: 44, borderRadius: 12, border: '1px solid #3a3a3a', background: '#1e1e1e', color: '#fff', font: '600 14px var(--mf)' }}>Close</button>
                </div>
            </div>
        </div>
    );
}

// ------------------------------------------------------------- style menu

export interface StyleMenuProps {
    theme: PitchTheme;
    onTheme: (t: PitchTheme) => void;
    trail: TrailStyle;
    onTrail: (t: TrailStyle) => void;
    soundOff: boolean;
    onSound: () => void;
    podiums?: boolean;
    onPodiums?: (on: boolean) => void;
    tipsOn?: boolean;
    onTips?: (on: boolean) => void;
    style?: CSSProperties;
}

function Choice({ on, children, onClick, testId }: { on: boolean; children: ReactNode; onClick: () => void; testId: string }) {
    return (
        <button type="button" data-testid={testId} aria-pressed={on} onClick={onClick} style={{ flex: 1, height: 36, padding: '0 4px', borderRadius: 9, border: on ? '2px solid #fff' : '1px solid #3a3a3a', background: on ? '#2a2a2a' : '#1e1e1e', color: '#fff', font: '600 12px var(--mf)' }}>
            {children}
        </button>
    );
}

export function StyleMenu({ theme, onTheme, trail, onTrail, soundOff, onSound, podiums, onPodiums, tipsOn, onTips, style }: StyleMenuProps) {
    const label: CSSProperties = { font: '600 11px var(--mf)', color: '#c8c8d1', letterSpacing: '0.05em' };
    return (
        <div data-testid="style-menu" role="dialog" aria-label="Style" style={{ position: 'absolute', zIndex: 20, width: 330, maxWidth: 'calc(100vw - 12px)', boxSizing: 'border-box', padding: 10, borderRadius: 14, background: '#1e1e1e', border: '1px solid #4a4a52', boxShadow: '0 8px 24px rgba(0,0,0,.6)', ...style }}>
            <div style={{ ...label, marginBottom: 8 }}>PLAYER STYLE</div>
            <div style={{ display: 'flex', gap: 6 }}>
                {PITCH_THEMES.map((t) => <Choice key={t.id} testId={`style-theme-${t.id}`} on={theme === t.id} onClick={() => onTheme(t.id)}>{t.label}</Choice>)}
            </div>
            {theme === PitchTheme.Figures && onPodiums && (
                <>
                    <div style={{ ...label, margin: '12px 0 8px' }}>PODIUMS</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                        <Choice testId="style-podiums-on" on={podiums !== false} onClick={() => onPodiums(true)}>On</Choice>
                        <Choice testId="style-podiums-off" on={podiums === false} onClick={() => onPodiums(false)}>Off</Choice>
                    </div>
                </>
            )}
            <div style={{ ...label, margin: '12px 0 8px' }}>TRAIL</div>
            <div style={{ display: 'flex', gap: 6 }}>
                {TRAIL_STYLES.map((t) => <Choice key={t.id} testId={`style-trail-${t.id}`} on={trail === t.id} onClick={() => onTrail(t.id)}>{t.label}</Choice>)}
            </div>
            <div style={{ ...label, margin: '12px 0 8px' }}>SOUND</div>
            <div style={{ display: 'flex', gap: 6 }}>
                <Choice testId="style-sound-on" on={!soundOff} onClick={() => soundOff && onSound()}>On</Choice>
                <Choice testId="style-sound-off" on={soundOff} onClick={() => !soundOff && onSound()}>Off</Choice>
            </div>
            {onTips && (
                <>
                    <div style={{ ...label, margin: '12px 0 8px' }}>TIPS</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                        <Choice testId="style-tips-on" on={tipsOn !== false} onClick={() => onTips(true)}>On</Choice>
                        <Choice testId="style-tips-off" on={tipsOn === false} onClick={() => onTips(false)}>Off</Choice>
                    </div>
                </>
            )}
        </div>
    );
}
