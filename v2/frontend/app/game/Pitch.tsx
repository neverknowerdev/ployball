// The pitch with both teams and the ball. Players who share a cell (a duel
// between two teams after a clash, or a teammate passing through in a
// preview) are drawn side by side and facing each other instead of on top of
// one another. In a duel the ball sits on the side of the player who has it.

import { Fragment, useMemo } from 'react';
import { Side, type Board, type Pos } from '@/lib/backend';
import { roleOf, type Role, type TeamKit } from '@/lib/kits';
import { DEFAULT_PITCH_THEME, PitchTheme } from '@/lib/pitchTheme';
import { PlayerFigure } from './PlayerFigure';
import { TokenPlayer } from './TokenPlayer';
import { TopDownPlayer } from './TopDownPlayer';
import './game.css';

export const FIELD_WIDTH = 17;
export const FIELD_HEIGHT = 11;

interface Occupant {
    side: Side;
    id: number;
}

export interface PitchProps {
    board: Board;
    kits: Record<Side, TeamKit>;
    formation1?: number;
    formation2?: number;
    /** Players of `doneSide` in `doneIds` are dimmed (their move is planned). */
    doneSide?: Side;
    doneIds?: Set<number>;
    ballDone?: boolean;
    highlighted?: Pos[];
    /** CSS class for highlighted cells: move, pass, tackle, shot. */
    highlightClass?: string;
    selected?: Pos;
    onCellClick?: (x: number, y: number) => void;
    debug?: boolean;
    /** Prefix for SVG ids, unique per pitch on the page. */
    idPrefix?: string;
    theme?: PitchTheme;
    /** Role of a player; defaults to the role from the formation (`roleOf`). */
    roleFor?: (side: Side, id: number) => Role;
    /** Players that are off balance (can't tackle this turn): drawn leaning, with a badge. */
    offBalance?: (side: Side, id: number) => boolean;
    /** Players marked red, e.g. the line-up that caused a penalty. */
    fouled?: (side: Side, id: number) => boolean;
    /** Highlighted tackle cells that would leave the player off balance next turn. */
    unbalancing?: Pos[];
}

/** Base under each player (Players theme): home stands on white, away on its team colour. */
export function podiumColor(side: Side, kit: TeamKit): string {
    return side === Side.Team1 ? '#f8fafc' : kit.trim;
}

const key = (p: Pos) => `${p.x},${p.y}`;
const facingOf = (side: Side) => (side === Side.Team1 ? 'right' : 'left');

/** Figures theme: where each occupant of a cell stands, as % of the cell: [left, width]. */
function slot(index: number, count: number): [number, number] {
    if (count <= 1) return [0, 100];
    // Figures in a shared cell spill a little over its edges so each stays
    // big enough to read; they overlap only at the reaching hands and feet.
    const width = count === 2 ? 84 : 62;
    const from = count === 2 ? -16 : -14;
    const to = 100 + (count === 2 ? 16 : 14) - width;
    return [from + (index * (to - from)) / (count - 1), width];
}

/**
 * Top view and tokens: occupants of a cell as squares, % of the cell width
 * [left, top, size]. Two players sit on the diagonal (team 1 top-left, team 2
 * bottom-right), leaving the middle for the ball.
 */
function squareSlot(index: number, count: number): [number, number, number] {
    if (count <= 1) return [3, 50, 94];
    if (count === 2) return index === 0 ? [-12, 28, 76] : [36, 72, 76];
    const size = 56;
    const step = 60 / (count - 1);
    return [-6 + index * step, 30 + index * step * 0.8, size];
}

function squareStyle(index: number, count: number) {
    const [left, top, size] = squareSlot(index, count);
    return { left: `${left}%`, top: `${top}%`, width: `${size}%` };
}

export function Pitch({ board, kits, formation1 = 0, formation2 = 0, doneSide, doneIds, ballDone, highlighted = [], highlightClass = '', selected, onCellClick, debug, idPrefix = 'p', theme = DEFAULT_PITCH_THEME, roleFor, offBalance, fouled, unbalancing = [] }: PitchProps) {
    // Who stands on each cell. Team 1 first, so in a duel it is on the left facing right.
    const cells = useMemo(() => {
        const m = new Map<string, Occupant[]>();
        const add = (side: Side, list: Pos[]) => list.forEach((p, id) => {
            const k = key(p);
            m.set(k, [...(m.get(k) ?? []), { side, id }]);
        });
        add(Side.Team1, board.team1);
        add(Side.Team2, board.team2);
        return m;
    }, [board]);

    const ballCell = cells.get(key(board.ball)) ?? [];
    const owner = board.ball_owner;
    const ownerHere = owner !== undefined && ballCell.some((o) => o.side === owner);
    // Ball position in its cell: at the owner's feet when alone; in a duel on
    // the side of the player who won it (in the middle if nobody holds it).
    const ballClass =
        ballCell.length >= 2
            ? `ball-duel ${ownerHere ? (owner === Side.Team1 ? 'ball-duel-team1' : 'ball-duel-team2') : ''}`
            : ballCell.length === 1
              ? (ballCell[0].side === Side.Team1 ? 'ball-front-right' : 'ball-front-left')
              : 'ball-free';

    return (
        <div className={`field theme-${theme}`}>
            <div className="grid grid-cols-[repeat(17,1fr)] grid-rows-[repeat(11,1fr)] absolute inset-0 w-full h-full">
                {[...cells.entries()].map(([k, occ]) => {
                    const [x, y] = k.split(',').map(Number);
                    return (
                        <Fragment key={`cell-${k}`}>
                            {occ.map((o, i) => {
                                const [left, width] = slot(i, occ.length);
                                const role = roleFor ? roleFor(o.side, o.id) : roleOf(o.id, o.side === Side.Team1 ? formation1 : formation2);
                                const unbalanced = offBalance?.(o.side, o.id) ?? false;
                                const done = doneSide === o.side && doneIds?.has(o.id);
                                const team = o.side === Side.Team1 ? 'team1' : 'team2';
                                return (
                                    <div
                                        key={`${team}-${o.id}`}
                                        className={`player ${team} player${o.id} ${occ.length > 1 ? 'shared' : ''} ${done ? 'action-done' : ''} ${unbalanced ? 'off-balance' : ''} ${fouled?.(o.side, o.id) ? 'ring-4 ring-red-500' : ''}`}
                                        title={unbalanced ? 'Off balance: cannot tackle this turn' : undefined}
                                        style={{ gridRow: y + 1, gridColumn: x + 1, zIndex: 2 + i }}
                                    >
                                        {unbalanced && <span className="off-balance-badge" aria-label="Off balance" />}
                                        {theme === PitchTheme.Figures ? (
                                            <PlayerFigure
                                                uid={`${idPrefix}-${team}-${o.id}`}
                                                role={role}
                                                kit={kits[o.side]}
                                                facing={facingOf(o.side)}
                                                className="player-figure"
                                                showRole
                                                rolePlacement={occ.length > 1 ? 'back' : 'front'}
                                                baseColor={podiumColor(o.side, kits[o.side])}
                                                style={{ left: `${left}%`, width: `${width}%` }}
                                            />
                                        ) : theme === PitchTheme.TopDown ? (
                                            <TopDownPlayer
                                                uid={`${idPrefix}-${team}-${o.id}`}
                                                role={role}
                                                kit={kits[o.side]}
                                                facing={facingOf(o.side)}
                                                className="player-square"
                                                showRole
                                                rolePlacement={occ.length > 1 ? 'back' : 'front'}
                                                style={squareStyle(i, occ.length)}
                                            />
                                        ) : (
                                            <TokenPlayer
                                                role={role}
                                                kit={kits[o.side]}
                                                facing={facingOf(o.side)}
                                                className="player-square"
                                                style={squareStyle(i, occ.length)}
                                            />
                                        )}
                                        {debug && (
                                            <div className={`absolute -top-2 ${o.side === Side.Team1 ? '-left-2 bg-blue-600' : '-right-2 bg-red-600'} text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center`}>
                                                {o.id}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </Fragment>
                    );
                })}

                <div
                    className={`ball ${ballClass} ${owner === Side.Team1 ? 'team1' : owner === Side.Team2 ? 'team2' : ''} ${ballDone ? 'action-done' : ''}`}
                    style={{ gridRow: board.ball.y + 1, gridColumn: board.ball.x + 1 }}
                />

                {Array.from({ length: FIELD_WIDTH }, (_, x) =>
                    Array.from({ length: FIELD_HEIGHT }, (_, y) => {
                        const isHighlighted = highlighted.some((c) => c.x === x && c.y === y);
                        const isMargin = x === 0 || x === FIELD_WIDTH - 1;
                        const isSelected = selected && selected.x === x && selected.y === y;
                        return (
                            <div
                                onClick={onCellClick ? () => onCellClick(x, y) : undefined}
                                key={`${x}-${y}`}
                                data-cell={`${x}-${y}`}
                                className={`field-cell relative cell-${x}-${y} ${isHighlighted ? `highlighted ${highlightClass}` : ''} ${unbalancing.some((c) => c.x === x && c.y === y) ? 'unbalances' : ''} ${isMargin ? 'field_margin' : 'field_cell'} ${isSelected ? 'ring-2 ring-yellow-300 ring-inset' : ''}`}
                                style={{ gridRow: y + 1, gridColumn: x + 1 }}
                            />
                        );
                    }),
                )}
            </div>
        </div>
    );
}
