// The pitch with both teams and the ball. Players who share a cell (a duel
// between two teams after a clash, or a teammate passing through in a
// preview) are drawn side by side and facing each other instead of on top of
// one another, and a contested cell is tinted in both team colours.

import { Fragment, useMemo } from 'react';
import { Side, type Board, type Pos } from '@/lib/backend';
import { roleOf, type TeamKit } from '@/lib/kits';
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
    /**
     * Experiment: an extra hint for which side is home and which is away.
     * `outline` draws a white outline around away players; `podium` stands
     * home players on a white base and away players on a black one.
     */
    sideMarker?: 'none' | 'outline' | 'podium';
}

const PODIUM: Record<Side, string> = { [Side.Team1]: '#f8fafc', [Side.Team2]: '#111827' };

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

export function Pitch({ board, kits, formation1 = 0, formation2 = 0, doneSide, doneIds, ballDone, highlighted = [], highlightClass = '', selected, onCellClick, debug, idPrefix = 'p', theme = DEFAULT_PITCH_THEME, sideMarker = 'none' }: PitchProps) {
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
    // Ball position in its cell: at the owner's feet when alone, between the two in a duel.
    const ballClass = ballCell.length >= 2 ? 'ball-duel' : ballCell.length === 1 ? (ballCell[0].side === Side.Team1 ? 'ball-front-right' : 'ball-front-left') : 'ball-free';

    const contested = [...cells.entries()].filter(([, occ]) => occ.some((o) => o.side === Side.Team1) && occ.some((o) => o.side === Side.Team2));

    return (
        <div className={`field theme-${theme}`}>
            <div className="grid grid-cols-[repeat(17,1fr)] grid-rows-[repeat(11,1fr)] absolute inset-0 w-full h-full">
                {contested.map(([k]) => {
                    const [x, y] = k.split(',').map(Number);
                    return (
                        <div
                            key={`duel-${k}`}
                            className="duel-cell"
                            style={{
                                gridRow: y + 1,
                                gridColumn: x + 1,
                                ['--c1' as string]: kits[Side.Team1].shirt,
                                ['--c2' as string]: kits[Side.Team2].shirt,
                            }}
                        />
                    );
                })}

                {[...cells.entries()].map(([k, occ]) => {
                    const [x, y] = k.split(',').map(Number);
                    return (
                        <Fragment key={`cell-${k}`}>
                            {occ.map((o, i) => {
                                const [left, width] = slot(i, occ.length);
                                const formation = o.side === Side.Team1 ? formation1 : formation2;
                                const done = doneSide === o.side && doneIds?.has(o.id);
                                const team = o.side === Side.Team1 ? 'team1' : 'team2';
                                return (
                                    <div
                                        key={`${team}-${o.id}`}
                                        className={`player ${team} player${o.id} ${occ.length > 1 ? 'shared' : ''} ${done ? 'action-done' : ''} ${sideMarker === 'outline' && o.side === Side.Team2 ? 'away-outline' : ''}`}
                                        style={{ gridRow: y + 1, gridColumn: x + 1, zIndex: 2 + i }}
                                    >
                                        {theme === PitchTheme.Figures ? (
                                            <PlayerFigure
                                                uid={`${idPrefix}-${team}-${o.id}`}
                                                role={roleOf(o.id, formation)}
                                                kit={kits[o.side]}
                                                facing={facingOf(o.side)}
                                                className="player-figure"
                                                showRole
                                                rolePlacement={occ.length > 1 ? 'back' : 'front'}
                                                baseColor={sideMarker === 'podium' ? PODIUM[o.side] : undefined}
                                                style={{ left: `${left}%`, width: `${width}%` }}
                                            />
                                        ) : theme === PitchTheme.TopDown ? (
                                            <TopDownPlayer
                                                uid={`${idPrefix}-${team}-${o.id}`}
                                                role={roleOf(o.id, formation)}
                                                kit={kits[o.side]}
                                                facing={facingOf(o.side)}
                                                className="player-square"
                                                showRole
                                                rolePlacement={occ.length > 1 ? 'back' : 'front'}
                                                style={squareStyle(i, occ.length)}
                                            />
                                        ) : (
                                            <TokenPlayer
                                                role={roleOf(o.id, formation)}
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
                    className={`ball ${ballClass} ${owner === Side.Team1 ? 'team1' : owner === Side.Team2 ? 'team2' : ''} ${ownerHere ? 'owned' : ''} ${ballDone ? 'action-done' : ''}`}
                    style={{
                        gridRow: board.ball.y + 1,
                        gridColumn: board.ball.x + 1,
                        ['--owner' as string]: owner !== undefined ? kits[owner].shirt : 'transparent',
                    }}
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
                                className={`field-cell relative cell-${x}-${y} ${isHighlighted ? `highlighted ${highlightClass}` : ''} ${isMargin ? 'field_margin' : 'field_cell'} ${isSelected ? 'ring-2 ring-yellow-300 ring-inset' : ''}`}
                                style={{ gridRow: y + 1, gridColumn: x + 1 }}
                            />
                        );
                    }),
                )}
            </div>
        </div>
    );
}
