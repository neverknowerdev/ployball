'use client';

// The match pitch: any board plus overlays. It draws the field (vertical on a
// phone, horizontal on a desktop, the viewer's goal at the bottom / left), the
// dynamic goal nets, both teams, the ball, planned-move trails, target cells,
// off-balance dots, undo badges and the opponent popup. It owns no game
// state: the planning UI, a turn resolution animation or a replay all drive it
// by passing a board (and, for the animation, `animate` and `overlay`).

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Side, type Board, type Move, type Pos } from '@/lib/backend';
import { roleOf as engineRoleOf, team } from '@/lib/engine';
import { type TeamKit } from '@/lib/kits';
import { PitchTheme } from '@/lib/pitchTheme';
import {
    ACT_COLOR, ACT_NAME, FIELD_BREADTH, FIELD_LEN, NET_Y_FROM, NET_Y_TO, OFF_BALANCE_COLOR, REACH, ROLE_FULL, TrailStyle,
    actOf, along, cellOf, threatenedNet, toKitRole, type Act, type View,
} from '@/lib/match';
import { PlayerFigure } from './PlayerFigure';
import { TokenPlayer } from './TokenPlayer';
import { TopDownPlayer } from './TopDownPlayer';
import './game.css';

const MAX_CELL = 58;
const NET_FLAT = 8;
const OPP_TRAIL = '#fb7185';

export interface PlayerRef {
    side: Side;
    id: number;
}

/** What an overlay (a resolution animation) needs to place things on the pitch. */
export interface PitchCtx {
    /** Cell size in px. */
    S: number;
    view: View;
    /** Centre of a position, in px inside the field box (net cells fall outside it). */
    center: (p: Pos) => { x: number; y: number };
    fieldW: number;
    fieldH: number;
}

export interface MatchPitchProps {
    /** Podiums under figures (Players style); default on. */
    podiums?: boolean;
    /** The board that is drawn: the plan preview, an animation frame or a replay state. */
    board: Board;
    /** The board the planned moves start from (trails, ball ghost, nets). Defaults to `board`. */
    origin?: Board;
    kits: Record<Side, TeamKit>;
    theme: PitchTheme;
    view: View;
    /** Shirt numbers by side and slot. */
    numbers: Record<Side, number[]>;
    /** Our planned moves: dimmed players, trails. */
    planned?: Move[];
    /** The opponent's revealed moves, drawn as rose trails. */
    opponentMoves?: Move[];
    trail: TrailStyle;
    selected?: PlayerRef | null;
    selectedAct?: Act;
    /** Cells our selected player can act on, and their action. */
    targets?: Pos[];
    targetAct?: Act;
    /** How the pitch offers a tackle on the player's own cell in Tackle mode: a HERE chip on the cell edge,
     * a "Stay and tackle" pill above the topmost tackle target, or not at all. */
    hereMode?: 'chip' | 'above' | 'off';
    /** Taps on our players and targets work. */
    interactive?: boolean;
    /** Taps on opponents open the info popup. */
    inspectable?: boolean;
    offBalance?: (side: Side, id: number) => boolean;
    fouled?: (side: Side, id: number) => boolean;
    /** The opponent whose popup is open. */
    popup?: number | null;
    /** Player ids whose undo badge shows right now (after planning, on touch). */
    flashUndo?: number | null;
    /** Players move smoothly between boards (animation); off while planning. */
    animate?: boolean;
    /** The side whose net is expanded; computed from the boards when omitted. */
    threatened?: Side | null;
    onPlayerTap?: (id: number) => void;
    onOpponentTap?: (id: number) => void;
    onTargetTap?: (pos: Pos) => void;
    onBackgroundTap?: () => void;
    onUndo?: (id: number) => void;
    onPopupTap?: (id: number) => void;
    /** Extra layer inside the field, above the figures (clash cards, goal flash...). */
    overlay?: (ctx: PitchCtx) => ReactNode;
    idPrefix?: string;
}

interface Occupant {
    side: Side;
    id: number;
}

const key = (p: Pos) => `${p.x},${p.y}`;
const samePosXY = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;

/** Figures: where each occupant of a cell stands, as % of the cell: [left, width]. */
function slot(index: number, count: number): [number, number] {
    if (count <= 1) return [0, 100];
    const width = count === 2 ? 84 : 62;
    const from = count === 2 ? -16 : -14;
    const to = 100 + (count === 2 ? 16 : 14) - width;
    return [from + (index * (to - from)) / (count - 1), width];
}

function squareStyle(index: number, count: number): CSSProperties {
    if (count <= 1) return { left: '3%', top: '50%', width: '94%' };
    if (count === 2) return index === 0 ? { left: '-12%', top: '28%', width: '76%' } : { left: '36%', top: '72%', width: '76%' };
    const step = 60 / (count - 1);
    return { left: `${-6 + index * step}%`, top: `${30 + index * step * 0.8}%`, width: '56%' };
}

/** Podium under a figure: white for the viewer's team, near-black for the opponent, so sides read at a glance. */
const PODIUM = { mine: { fill: '#f8fafc', stroke: undefined }, theirs: { fill: '#17171b', stroke: 'rgba(255,255,255,0.45)' } } as const;

// ---------------------------------------------------------------- the field

/** Stripes and markings, drawn for a vertical pitch (own goal at the bottom) and rotated for a horizontal one. */
function FieldSvg({ vertical, S }: { vertical: boolean; S: number }) {
    const W = FIELD_BREADTH;
    const H = FIELD_LEN;
    const line = 'rgba(255,255,255,0.55)';
    const stripes = Array.from({ length: H }, (_, i) => <rect key={i} x={0} y={i} width={W} height={1} fill={i % 2 ? '#1d5230' : '#1a4a2b'} />);
    const grid = [
        ...Array.from({ length: W + 1 }, (_, i) => <line key={`c${i}`} x1={i} y1={0} x2={i} y2={H} vectorEffect="non-scaling-stroke" />),
        ...Array.from({ length: H + 1 }, (_, i) => <line key={`r${i}`} x1={0} y1={i} x2={W} y2={i} vectorEffect="non-scaling-stroke" />),
    ];
    const drawing = (
        <>
            {stripes}
            <g stroke="rgba(255,255,255,0.07)" strokeWidth={1}>
                {grid}
            </g>
            <g stroke={line} strokeWidth={1.5} fill="none">
                <line x1={0} y1={7.5} x2={W} y2={7.5} vectorEffect="non-scaling-stroke" />
                <circle cx={5.5} cy={7.5} r={2.5} vectorEffect="non-scaling-stroke" />
                <rect x={2} y={12} width={7} height={3} vectorEffect="non-scaling-stroke" />
                <rect x={2} y={0} width={7} height={3} vectorEffect="non-scaling-stroke" />
                <rect x={3} y={14} width={5} height={1} vectorEffect="non-scaling-stroke" />
                <rect x={3} y={0} width={5} height={1} vectorEffect="non-scaling-stroke" />
                <rect x={0} y={0} width={W} height={H} vectorEffect="non-scaling-stroke" />
            </g>
            <circle cx={5.5} cy={7.5} r={0.1} fill="rgba(255,255,255,0.7)" />
        </>
    );
    const w = vertical ? W : H;
    const h = vertical ? H : W;
    return (
        <svg width={w * S} height={h * S} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', left: 0, top: 0, display: 'block' }} aria-hidden="true">
            {vertical ? drawing : <g transform={`translate(${H} 0) rotate(90)`}>{drawing}</g>}
        </svg>
    );
}

// ------------------------------------------------------------------- trails

/** A tackle on the player's own cell: a dashed ring on the ground with the tackle burst in the middle. */
function hereMark(at: { x: number; y: number }, color: string, S: number, k: string) {
    let d = '';
    for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8;
        const r = i % 2 ? 3 : 7;
        d += `${i ? 'L' : 'M'}${at.x + Math.cos(a) * r} ${at.y + Math.sin(a) * r * 0.6} `;
    }
    return [
        <ellipse key={`${k}-r`} cx={at.x} cy={at.y} rx={S * 0.46} ry={S * 0.24} fill={`${color}55`} stroke={color} strokeWidth={2.5} strokeDasharray="5 3" />,
        <path key={`${k}-b`} d={`${d}Z`} fill={color} opacity={0.85} />,
    ];
}

function trailShapes(from: { x: number; y: number }, to: { x: number; y: number }, color: string, style: TrailStyle, tackle: boolean, k: string) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const nx = -uy;
    const ny = ux;
    const out: ReactNode[] = [];
    if (style === TrailStyle.Off) return out;
    out.push(<circle key={`${k}-o`} cx={from.x} cy={from.y} r={3} fill="none" stroke={color} strokeWidth={1.8} opacity={0.9} />);
    if (style === TrailStyle.Taper) {
        const pts = [[from.x + nx * 5, from.y + ny * 5], [to.x + nx * 1.5, to.y + ny * 1.5], [to.x - nx * 1.5, to.y - ny * 1.5], [from.x - nx * 5, from.y - ny * 5]];
        out.push(<polygon key={`${k}-t`} points={pts.map((p) => p.join(',')).join(' ')} fill={color} opacity={0.55} />);
    } else if (style === TrailStyle.Footsteps) {
        const n = Math.max(2, Math.floor(L / 11));
        const rot = (Math.atan2(dy, dx) * 180) / Math.PI;
        for (let i = 0; i <= n; i++) {
            const t = i / n;
            const side = i % 2 ? 1 : -1;
            const cx = from.x + dx * t + nx * 4 * side;
            const cy = from.y + dy * t + ny * 4 * side;
            out.push(<ellipse key={`${k}-f${i}`} cx={cx} cy={cy} rx={3.4 - 1.2 * t} ry={2 - 0.6 * t} transform={`rotate(${rot} ${cx} ${cy})`} fill={color} opacity={0.75 - 0.4 * t} />);
        }
    } else {
        out.push(<line key={`${k}-l`} x1={from.x} y1={from.y} x2={to.x - ux * 8} y2={to.y - uy * 8} stroke={color} strokeWidth={2.5} strokeDasharray="5 5" strokeLinecap="round" opacity={0.5} />);
        [0.3, 0.55, 0.8].forEach((t) => {
            if (L < 40 && t !== 0.55) return;
            const x = from.x + dx * t;
            const y = from.y + dy * t;
            out.push(<path key={`${k}-c${t}`} d={`M${x - ux * 3 + nx * 5} ${y - uy * 3 + ny * 5} L${x + ux * 4} ${y + uy * 4} L${x - ux * 3 - nx * 5} ${y - uy * 3 - ny * 5}`} fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" opacity={0.8} />);
        });
    }
    if (tackle) {
        let d = '';
        for (let i = 0; i < 16; i++) {
            const a = (i * Math.PI) / 8;
            const r = i % 2 ? 4 : 10;
            d += `${i ? 'L' : 'M'}${to.x + Math.cos(a) * r} ${to.y + Math.sin(a) * r * 0.7} `;
        }
        out.push(<path key={`${k}-b`} d={`${d}Z`} fill={color} opacity={0.8} />);
    }
    return out;
}

/** The ball's path for a pass or shot: dots (Taper), rings (Footsteps) or a dashed line with chevrons. */
function ballTrail(from: { x: number; y: number }, to: { x: number; y: number }, color: string, style: TrailStyle, k: string) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const out: ReactNode[] = [];
    if (style === TrailStyle.Off) return out;
    if (style === TrailStyle.Chevrons) {
        out.push(<line key={`${k}-l`} x1={from.x} y1={from.y} x2={to.x - ux * 6} y2={to.y - uy * 6} stroke={color} strokeWidth={2.5} strokeDasharray="5 5" strokeLinecap="round" opacity={0.5} />);
        [0.4, 0.7].forEach((t) => {
            const x = from.x + dx * t;
            const y = from.y + dy * t;
            out.push(<path key={`${k}-c${t}`} d={`M${x - ux * 3 - uy * 5} ${y - uy * 3 + ux * 5} L${x + ux * 4} ${y + uy * 4} L${x - ux * 3 + uy * 5} ${y - uy * 3 - ux * 5}`} fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" opacity={0.8} />);
        });
        return out;
    }
    const n = Math.max(2, Math.floor(L / (style === TrailStyle.Footsteps ? 10 : 8)));
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = from.x + dx * t;
        const y = from.y + dy * t;
        out.push(
            style === TrailStyle.Footsteps ? (
                <circle key={`${k}-d${i}`} cx={x} cy={y} r={3} fill="#fff" stroke={color} strokeWidth={1.6} opacity={0.85 - 0.45 * t} />
            ) : (
                <circle key={`${k}-d${i}`} cx={x} cy={y} r={3.2 - 1.6 * t} fill={color} opacity={0.65 - 0.4 * t} />
            ),
        );
    }
    return out;
}

// -------------------------------------------------------------------- nets

function Net({ view, size, outer, children, testId }: { view: View; size: number; outer: 'start' | 'end'; children?: ReactNode; testId: string }) {
    const v = view.vertical;
    // The goal mouth is the middle 5 of 11 cells across; the outer edge of it is the goal line.
    const outerEdge = v ? (outer === 'end' ? 'borderTop' : 'borderBottom') : outer === 'end' ? 'borderRight' : 'borderLeft';
    return (
        <div
            data-testid={testId}
            data-size={Math.round(size)}
            style={{
                position: 'relative',
                flex: 'none',
                [v ? 'height' : 'width']: size,
                [v ? 'width' : 'height']: '100%',
                background: '#0c2418',
                transition: `${v ? 'height' : 'width'} 250ms ease-out`,
            }}
        >
            <div
                className="mp-goal"
                style={{
                    position: 'absolute',
                    [v ? 'left' : 'top']: `${(NET_Y_FROM / FIELD_BREADTH) * 100}%`,
                    [v ? 'width' : 'height']: `${((NET_Y_TO - NET_Y_FROM + 1) / FIELD_BREADTH) * 100}%`,
                    [v ? 'top' : 'left']: 0,
                    [v ? 'bottom' : 'right']: 0,
                    background: '#2b6e47',
                    [outerEdge]: '2px solid #fff',
                    overflow: 'hidden',
                }}
            >
                <div className="mp-mesh" />
            </div>
            {children}
        </div>
    );
}

// --------------------------------------------------------------- main piece

export function MatchPitch(props: MatchPitchProps) {
    const {
        board, origin = board, kits, theme, view, numbers, planned = [], opponentMoves = [], trail, selected, selectedAct, targets = [], targetAct, hereMode = 'chip',
        interactive = false, inspectable = false, offBalance, fouled, popup = null, flashUndo = null, animate = false, threatened,
        onPlayerTap, onOpponentTap, onTargetTap, onBackgroundTap, onUndo, onPopupTap, overlay, idPrefix = 'mp',
    } = props;
    const wrapRef = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        const el = wrapRef.current;
        if (!el) return;
        const measure = () => setWidth(el.clientWidth);
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const v = view.vertical;
    // Horizontal: 15 field cells plus the two nets (one cell and a flat strip) across the width.
    const S = width ? (v ? width / FIELD_BREADTH : Math.min(MAX_CELL, (width - NET_FLAT) / (FIELD_LEN + 1))) : 0;
    const mine = view.mine;
    const opp = mine === Side.Team1 ? Side.Team2 : Side.Team1;
    const isMine = (s: Side) => s === mine;

    // Nets: half height by default; the attacked net expands to a full cell, the other collapses.
    const attacked = threatened === undefined ? threatenedNet(origin) : threatened ?? undefined;
    const half = S / 2 + 4;
    const startNet = attacked === undefined ? half : attacked === mine ? S : NET_FLAT;
    const endNet = attacked === undefined ? half : attacked === opp ? S : NET_FLAT;
    const fieldW = (v ? FIELD_BREADTH : FIELD_LEN) * S;
    const fieldH = (v ? FIELD_LEN : FIELD_BREADTH) * S;
    const totalAlong = FIELD_LEN * S + startNet + endNet;

    const center = (p: Pos) => {
        const { col, row } = cellOf(view, p);
        return { x: (col + 0.5) * S, y: (row + 0.5) * S };
    };
    const ctx: PitchCtx = { S, view, center, fieldW, fieldH };

    // Who stands where on the drawn board. Our team first, so in a duel we are on the left.
    const cells = useMemo(() => {
        const m = new Map<string, Occupant[]>();
        const add = (side: Side) => team(board, side).forEach((p, id) => {
            const k = key(p);
            m.set(k, [...(m.get(k) ?? []), { side, id }]);
        });
        add(mine);
        add(opp);
        return m;
    }, [board, mine, opp]);

    const plannedBy = useMemo(() => new Map(planned.map((m) => [m.player_id, m])), [planned]);
    const holderCell = cells.get(key(board.ball)) ?? [];
    const ballAlong = along(view, board.ball).along;
    const ballOnNet = ballAlong < 0 || ballAlong > FIELD_LEN - 1;

    const [hover, setHover] = useState<number | null>(null);
    const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }, []);
    const hoverOn = (id: number) => {
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        setHover(id);
    };
    const hoverOff = () => {
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        hoverTimer.current = setTimeout(() => setHover(null), 160);
    };

    if (!S) return <div ref={wrapRef} style={{ width: '100%', height: 1 }} />;

    const dotStyle = (p: Pos): CSSProperties => {
        const { col, row } = cellOf(view, p);
        return { position: 'absolute', zIndex: 5, pointerEvents: 'none', width: 9, height: 9, borderRadius: '50%', boxSizing: 'border-box', background: OFF_BALANCE_COLOR, border: '2px solid #111', left: (col + 1) * S - 11, top: row * S + 1 };
    };

    // ---- trails
    const trailEls: ReactNode[] = [];
    const feet = (p: { x: number; y: number }) => ({ x: p.x, y: p.y + S * 0.25 });
    const draw = (moves: Move[], color: (m: Move) => string, tag: string, ballAt: Pos | undefined) => {
        for (const m of moves) {
            const act = actOf(m.move_type);
            if (!act) continue;
            const c = color(m);
            if (act === 'tackle' && m.from.x === m.to.x && m.from.y === m.to.y) {
                trailEls.push(...hereMark(feet(center(m.from)), c, S, `${tag}h${m.player_id}`));
            } else if (act === 'run' || act === 'tackle') {
                trailEls.push(...trailShapes(feet(center(m.from)), feet(center(m.to)), c, trail, act === 'tackle', `${tag}${m.player_id}`));
            } else if (ballAt) {
                trailEls.push(...ballTrail(center(ballAt), center(m.to), c, trail, `${tag}b${m.player_id}`));
            }
        }
    };
    draw(planned, (m) => ACT_COLOR[actOf(m.move_type) ?? 'run'], 'm', origin.ball);
    draw(opponentMoves, () => OPP_TRAIL, 'o', origin.ball);

    const ballMoved = interactive && (board.ball.x !== origin.ball.x || board.ball.y !== origin.ball.y);

    const ballClass = (() => {
        if (holderCell.length >= 2) {
            const owner = board.ball_owner;
            const ownerHere = owner !== undefined && holderCell.some((o) => o.side === owner);
            return `ball-duel ${ownerHere ? (isMine(owner) ? 'ball-duel-team1' : 'ball-duel-team2') : ''}`;
        }
        if (holderCell.length === 1) return isMine(holderCell[0].side) ? 'ball-front-right' : 'ball-front-left';
        return 'ball-free';
    })();
    const ballSide = board.ball_owner === undefined ? '' : isMine(board.ball_owner) ? 'team1' : 'team2';

    const selPos = selected ? team(board, selected.side)[selected.id] : undefined;
    const selColor = ACT_COLOR[selectedAct ?? 'run'];

    // ---- hit areas
    const hit: ReactNode[] = [];
    const originNoop: ReactNode[] = [];
    if (interactive || inspectable) {
        for (const occ of cells.values()) {
            occ.forEach((o) => {
                const p = team(board, o.side)[o.id];
                const { col, row } = cellOf(view, p);
                const shared = occ.length > 1;
                const mineHere = isMine(o.side);
                if (mineHere && !interactive) return;
                if (!mineHere && !inspectable) return;
                const size = Math.max(44, S);
                let left = (col + 0.5) * S - size / 2;
                let w = size;
                if (shared) {
                    // each figure has its own half; the middle strip is ours
                    const cellL = col * S;
                    if (mineHere) { left = cellL - 4; w = S * 0.55 + 4; } else { left = cellL + S * 0.55; w = S * 0.45 + 4; }
                }
                const label = `${mineHere ? '' : 'Their '}#${numbers[o.side][o.id]} ${ROLE_FULL[toKitRole(engineRoleOf(board, o.side, o.id))]}${offBalance?.(o.side, o.id) ? ', off balance' : ''}`;
                hit.push(
                    <button
                        key={`${o.side}-${o.id}`}
                        type="button"
                        aria-label={label}
                        data-testid={`player-${mineHere ? 'me' : 'opp'}-${o.id}`}
                        data-selected={selected && selected.side === o.side && selected.id === o.id ? 'true' : undefined}
                        data-planned={mineHere && plannedBy.has(o.id) ? plannedBy.get(o.id)?.move_type.toLowerCase() : undefined}
                        data-off-balance={offBalance?.(o.side, o.id) ? 'true' : undefined}
                        className="mp-hit"
                        style={{ left, top: row * S + S / 2 - 22, width: w, height: 44 }}
                        onClick={(e) => {
                            e.stopPropagation();
                            if (mineHere) onPlayerTap?.(o.id); else onOpponentTap?.(o.id);
                        }}
                        onPointerEnter={(e) => { if (mineHere && e.pointerType === 'mouse') hoverOn(o.id); }}
                        onPointerLeave={(e) => { if (mineHere && e.pointerType === 'mouse') hoverOff(); }}
                    />,
                );
            });
        }
        // the origin of a moved player: tapping it does nothing (tap the moved player to undo)
        for (const m of planned) {
            const { col, row } = cellOf(view, m.from);
            if (m.from.x === m.to.x && m.from.y === m.to.y) continue;
            originNoop.push(<div key={`orig-${m.player_id}`} aria-hidden="true" onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', zIndex: 5, left: col * S, top: row * S, width: S, height: S }} />);
        }
    }

    // ---- targets
    const targetEls: ReactNode[] = [];
    const netTargets: ReactNode[] = [];
    if (interactive && targetAct === 'tackle' && hereMode === 'above' && selPos && !board.penalty && targets.some((t) => samePosXY(t, selPos))) {
        // "Stay and tackle": a pill just above the topmost tackle target (below the lowest one when there is no room), so it covers no target
        const rows = targets.filter((t) => t.x >= 1 && t.x <= FIELD_LEN).map((t) => cellOf(view, t).row);
        const top = Math.min(...rows);
        const bottom = Math.max(...rows);
        const { col } = cellOf(view, selPos);
        const ph = 26;
        const pw = 128;
        const fieldWidth = (v ? FIELD_BREADTH : FIELD_LEN) * S;
        const y = top * S - ph - 4 >= 0 ? top * S - ph - 4 : (bottom + 1) * S + 4;
        const x = Math.min(Math.max((col + 0.5) * S - pw / 2, 2), fieldWidth - pw - 2);
        targetEls.push(
            <button
                key="stay"
                type="button"
                aria-label="Stay and tackle on the player's own cell"
                data-testid="target-here"
                className="mp-stay"
                style={{ left: x, top: y, width: pw, height: ph }}
                onClick={(e) => { e.stopPropagation(); onTargetTap?.(selPos); }}
            >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" strokeDasharray="4 3" /><circle cx="12" cy="12" r="2.5" fill="currentColor" /></svg>
                Stay and tackle
            </button>,
        );
    }
    if (interactive && targetAct) {
        const c = ACT_COLOR[targetAct];
        for (const t of targets) {
            const { col, row } = cellOf(view, t);
            if (targetAct === 'tackle' && selPos && samePosXY(t, selPos) && !board.penalty) {
                if (hereMode !== 'chip') continue;
                // tackle here: the player's own cell stays tappable for cycling, a chip on its corner plans the tackle
                const shared = (cells.get(key(t)) ?? []).length > 1;
                // on the last row (the own goal line, or the near sideline) the chip goes on the cell's top edge, clear of the net and the tip
                const lastRow = (v ? FIELD_LEN : FIELD_BREADTH) - 1;
                const cw = Math.max(30, S * 0.9);
                const ch = 16;
                targetEls.push(
                    <button
                        key="here"
                        type="button"
                        aria-label="Tackle here, on the player's own cell"
                        data-testid="target-here"
                        className="mp-here"
                        style={{ left: (col + (shared ? 0.3 : 0.5)) * S - cw / 2, top: (row === lastRow ? row * S + 2 : (row + 1) * S - 2) - ch / 2, width: cw, height: ch, background: c }}
                        onClick={(e) => { e.stopPropagation(); onTargetTap?.(t); }}
                    >HERE</button>,
                );
                continue;
            }
            const inNet = t.x === 0 || t.x === 16;
            const there = cells.get(key(t)) ?? [];
            const plannedHere = selected && plannedBy.get(selected.id) && plannedBy.get(selected.id)!.to.x === t.x && plannedBy.get(selected.id)!.to.y === t.y && actOf(plannedBy.get(selected.id)!.move_type) === targetAct;
            const strong = plannedHere || there.some((o) => !isMine(o.side) && targetAct === 'tackle');
            const label = `${ACT_NAME[targetAct]} to column ${col + 1}, row ${row + 1}`;
            if (inNet) {
                // net cells live inside the net element: one cell across, the net's depth along
                const { col: nc, row: nr } = cellOf(view, { x: t.x, y: t.y });
                const across = v ? nc : nr;
                netTargets.push(
                    <button
                        key={`nt-${t.x}-${t.y}`}
                        type="button"
                        aria-label={label}
                        data-testid={`target-${t.x}-${t.y}`}
                        className="mp-target"
                        onClick={(e) => { e.stopPropagation(); onTargetTap?.(t); }}
                        style={{ position: 'absolute', zIndex: 8, [v ? 'left' : 'top']: across * S, [v ? 'width' : 'height']: S, [v ? 'top' : 'left']: 0, [v ? 'height' : 'width']: '100%', border: `${strong ? 2 : 1}px solid ${c}`, background: `${c}${strong ? '66' : '33'}`, padding: 0, boxSizing: 'border-box' }}
                    />,
                );
                continue;
            }
            targetEls.push(
                <div key={`tc-${t.x}-${t.y}`} aria-hidden="true" style={{ position: 'absolute', zIndex: 7, pointerEvents: 'none', boxSizing: 'border-box', left: col * S, top: row * S, width: S, height: S, border: `${strong ? 2 : 1}px solid ${c}`, background: `${c}${strong ? '66' : '33'}`, transition: 'background-color .15s ease, border-color .15s ease' }} />,
                <button
                    key={`tb-${t.x}-${t.y}`}
                    type="button"
                    aria-label={label}
                    data-testid={`target-${t.x}-${t.y}`}
                    className="mp-hit"
                    style={{ zIndex: 8, left: (col + 0.5) * S - Math.max(22, S / 2), top: (row + 0.5) * S - Math.max(22, S / 2), width: Math.max(44, S), height: Math.max(44, S) }}
                    onClick={(e) => { e.stopPropagation(); onTargetTap?.(t); }}
                />,
            );
        }
    }

    // ---- opponent popup
    let popupEl: ReactNode = null;
    if (popup !== null && inspectable) {
        const p = team(board, opp)[popup];
        if (p) {
            const role = toKitRole(engineRoleOf(board, opp, popup));
            const off = offBalance?.(opp, popup) ?? false;
            const r = REACH[role];
            const w = 140;
            const h = off ? 62 : 48;
            const { col, row } = cellOf(view, p);
            const X = (col + 0.5) * S;
            const Y = (row + 0.5) * S;
            const minTop = -endNet + 2;
            let top = Y - 24 - h;
            let below = false;
            if (top < minTop) { top = Y + 24; below = true; }
            const left = Math.max(4, Math.min(fieldW - w - 4, X - w / 2));
            const ax = Math.max(10, Math.min(w - 20, X - left - 5));
            popupEl = (
                <button
                    type="button"
                    data-testid="opp-popup"
                    aria-label={`Their #${numbers[opp][popup]} ${ROLE_FULL[role]}${off ? ', off balance' : ''}. Open details`}
                    className="mp-popup"
                    onClick={(e) => { e.stopPropagation(); onPopupTap?.(popup); }}
                    style={{ left, top, width: w, height: h }}
                >
                    <span style={{ font: '700 13px/1 var(--mf)' }}>#{numbers[opp][popup]} {role}</span>
                    <span style={{ font: '500 11px/1 var(--mf)', color: '#c8c8d1' }}>Run {r.run} · {r.tackle ? `Tackle ${r.tackle}` : 'no tackle'}</span>
                    {off && <span style={{ font: '600 11px/1 var(--mf)', color: '#fca5a5' }}>Off balance · no tackle</span>}
                    <span aria-hidden="true" className="mp-popup-arrow" style={{ left: ax, ...(below ? { top: -6, borderLeft: '1px solid #4a4a52', borderTop: '1px solid #4a4a52' } : { bottom: -6, borderRight: '1px solid #4a4a52', borderBottom: '1px solid #4a4a52' }) }} />
                </button>
            );
        }
    }

    // ---- undo badges
    const badges: ReactNode[] = [];
    if (interactive) {
        for (const m of planned) {
            const { col, row } = cellOf(view, m.to);
            const shown = selected == null && (hover === m.player_id || flashUndo === m.player_id);
            badges.push(
                <button
                    key={`undo-${m.player_id}`}
                    type="button"
                    aria-label={`Undo ${ROLE_FULL[toKitRole(engineRoleOf(origin, mine, m.player_id))]} move`}
                    data-testid={`undo-badge-${m.player_id}`}
                    data-visible={shown ? 'true' : 'false'}
                    className="mp-undo"
                    onPointerEnter={(e) => { if (e.pointerType === 'mouse') hoverOn(m.player_id); }}
                    onPointerLeave={(e) => { if (e.pointerType === 'mouse') hoverOff(); }}
                    onClick={(e) => { e.stopPropagation(); onUndo?.(m.player_id); }}
                    style={{ left: (col + 1) * S - 22, top: row * S - 14, opacity: shown ? 1 : 0, visibility: shown ? 'visible' : 'hidden' }}
                >
                    <span aria-hidden="true">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></svg>
                    </span>
                </button>,
            );
        }
    }

    // ---- players
    const sprites: ReactNode[] = [];
    for (const occ of cells.values()) {
        occ.forEach((o, i) => {
            const p = team(board, o.side)[o.id];
            const { col, row } = cellOf(view, p);
            const role = toKitRole(engineRoleOf(board, o.side, o.id));
            const num = numbers[o.side][o.id];
            const mineHere = isMine(o.side);
            const facing = mineHere ? 'right' : 'left';
            const uid = `${idPrefix}-${mineHere ? 'me' : 'opp'}-${o.id}`;
            const off = offBalance?.(o.side, o.id) ?? false;
            const isPlanned = mineHere && plannedBy.has(o.id);
            const [left, width] = slot(i, occ.length);
            const podium = mineHere ? PODIUM.mine : PODIUM.theirs;
            const tf = [occ.length > 1 ? 'scale(0.9)' : '', off ? 'rotate(-8deg)' : ''].filter(Boolean).join(' ');
            sprites.push(
                <div
                    key={`${o.side}-${o.id}`}
                    className={`player ${mineHere ? 'team1' : 'team2'} ${occ.length > 1 ? 'shared' : ''}`}
                    data-figure={`${mineHere ? 'me' : 'opp'}-${o.id}`}
                    style={{
                        position: 'absolute', width: S, height: S, left: col * S, top: row * S, zIndex: mineHere ? 4 : 3,
                        transition: animate ? 'left .45s linear, top .45s linear, opacity .2s' : 'opacity .2s',
                        opacity: isPlanned ? 0.55 : 1,
                        filter: isPlanned ? 'saturate(0.7)' : undefined,
                        transform: tf || undefined,
                        outline: fouled?.(o.side, o.id) ? '3px solid #ef4444' : undefined,
                        borderRadius: fouled?.(o.side, o.id) ? 8 : undefined,
                    }}
                >
                    {theme === PitchTheme.Figures ? (
                        <PlayerFigure uid={uid} role={role} kit={kits[o.side]} facing={facing} className="player-figure" showRole number={num} rolePlacement={occ.length > 1 ? 'back' : 'front'} baseColor={podium.fill} baseStroke={podium.stroke} noBase={props.podiums === false} style={{ left: `${left}%`, width: `${width}%` }} />
                    ) : theme === PitchTheme.TopDown ? (
                        <TopDownPlayer uid={uid} role={role} kit={kits[o.side]} facing={facing} className="player-square" showRole number={num} rolePlacement={occ.length > 1 ? 'back' : 'front'} style={squareStyle(i, occ.length)} />
                    ) : (
                        <TokenPlayer role={role} kit={kits[o.side]} facing={facing} number={num} className="player-square" style={squareStyle(i, occ.length)} />
                    )}
                </div>,
            );
            if (off) sprites.push(<span key={`off-${o.side}-${o.id}`} data-testid={`off-balance-${mineHere ? 'me' : 'opp'}-${o.id}`} aria-label="Off balance" style={dotStyle(p)} />);
        });
    }

    const ballPos = cellOf(view, board.ball);
    const ghostPos = cellOf(view, origin.ball);

    const netBall = ballOnNet ? (
        <div
            className={`ball ball-free ${ballSide}`}
            data-testid="ball"
            style={{ position: 'absolute', zIndex: 5, ...(v ? { left: ballPos.col * S, top: 0, width: S, height: '100%' } : { top: ballPos.row * S, left: 0, height: S, width: '100%' }) }}
        />
    ) : null;

    return (
        <div ref={wrapRef} style={{ width: '100%' }}>
            <div
                data-testid="pitch"
                data-orientation={v ? 'vertical' : 'horizontal'}
                data-attacked={attacked === undefined ? 'none' : attacked === mine ? 'mine' : 'theirs'}
                className={`mp theme-${theme}`}
                onClick={() => onBackgroundTap?.()}
                style={{ width: v ? fieldW : totalAlong, height: v ? totalAlong : fieldH, display: 'flex', flexDirection: v ? 'column-reverse' : 'row', margin: '0 auto' }}
            >
                <Net view={view} size={startNet} outer="start" testId="net-mine">
                    {ballAlong < 0 && netBall}
                </Net>
                <div className="mp-field" data-testid="field" style={{ position: 'relative', flex: 'none', width: fieldW, height: fieldH }}>
                    <FieldSvg vertical={v} S={S} />
                    <svg width={fieldW} height={fieldH} viewBox={`0 0 ${fieldW} ${fieldH}`} style={{ position: 'absolute', left: 0, top: 0, zIndex: 2, pointerEvents: 'none', overflow: 'visible' }} aria-hidden="true" data-testid="trails">
                        {trailEls}
                    </svg>
                    {selPos && interactive && (
                        <div aria-hidden="true" key={`${selected?.id}-${selectedAct}`} className="mp-ring" style={{ left: (cellOf(view, selPos).col - 0.05) * S, top: (cellOf(view, selPos).row - 0.05) * S, width: S * 1.1, height: S * 1.1, borderColor: selColor, color: selColor }} />
                    )}
                    {ballMoved && <div className="ball ball-free" aria-hidden="true" style={{ position: 'absolute', zIndex: 3, left: ghostPos.col * S, top: ghostPos.row * S, width: S, height: S, opacity: 0.3, filter: 'saturate(0)', pointerEvents: 'none' }} />}
                    {sprites}
                    {!ballOnNet && (
                        <div
                            className={`ball ${ballClass} ${ballSide}`}
                            data-testid="ball"
                            style={{ position: 'absolute', zIndex: 5, left: ballPos.col * S, top: ballPos.row * S, width: S, height: S, transition: animate ? 'left .45s linear, top .45s linear' : undefined }}
                        />
                    )}
                    {originNoop}
                    {hit}
                    {targetEls}
                    {badges}
                    {popupEl}
                    {overlay?.(ctx)}
                </div>
                <Net view={view} size={endNet} outer="end" testId="net-theirs">
                    {netTargets}
                    {ballAlong > FIELD_LEN - 1 && netBall}
                </Net>
            </div>
        </div>
    );
}
