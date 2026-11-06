// Rookie Bot: the practice opponent. A few simple habits, tuned to be beatable:
// shoot when the goal is in reach, pass forward to a free teammate, otherwise
// carry the ball toward goal; without the ball, the nearest players chase it and
// tackle the carrier, the rest hold their shape. It never lines up three players.
// Some of its players simply hold each turn, which leaves gaps to exploit.

import { MoveType, Side, type Board, type Move, type Pos } from '@/lib/backend';
import { availableCells, ballHolder, isGate, isOffBalance, modesFor, planMove, previewBoard, roleOf, team } from '@/lib/engine';
import type { BotTurn } from './localGame';

const dist = (a: Pos, b: Pos) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** The x of the goal this side attacks (team 1 attacks to the right). */
export const attackGoalX = (side: Side) => (side === Side.Team1 ? 16 : 0);

/** Player ids standing 3 or more in a row or a column next to each other. */
export function linedUp(players: Pos[]): number[] {
    const out = new Set<number>();
    for (const [a, b] of [['x', 'y'], ['y', 'x']] as const) {
        const groups = new Map<number, { id: number; v: number }[]>();
        players.forEach((p, id) => {
            const g = groups.get(p[a]) ?? [];
            g.push({ id, v: p[b] });
            groups.set(p[a], g);
        });
        for (const g of groups.values()) {
            g.sort((p, q) => p.v - q.v);
            let run: number[] = [];
            for (let i = 0; i < g.length; i++) {
                if (i > 0 && g[i].v === g[i - 1].v + 1) run.push(g[i].id);
                else {
                    if (run.length >= 3) run.forEach((id) => out.add(id));
                    run = [g[i].id];
                }
            }
            if (run.length >= 3) run.forEach((id) => out.add(id));
        }
    }
    return [...out];
}

type Rand = () => number;

function pick<T>(xs: T[], rand: Rand): T | undefined {
    return xs.length ? xs[Math.floor(rand() * xs.length)] : undefined;
}

/** Tries a move; returns the new plan, or the old one if the engine refuses it. */
function tryPlan(board: Board, side: Side, planned: Move[], id: number, type: MoveType, to: Pos): Move[] {
    try {
        return planMove(board, side, planned, id, type, to);
    } catch {
        return planned;
    }
}

/** True when the plan leaves no line of 3 for this side. */
function safe(board: Board, side: Side, planned: Move[]): boolean {
    return linedUp(team(previewBoard(board, side, planned), side)).length === 0;
}

function addIfSafe(board: Board, side: Side, planned: Move[], id: number, type: MoveType, to: Pos): Move[] {
    const next = tryPlan(board, side, planned, id, type, to);
    return next !== planned && safe(board, side, next) ? next : planned;
}

/** Moves for a penalty kick: the kicker aims and the keeper guesses, both at random. */
function penaltyMoves(board: Board, side: Side, rand: Rand): Move[] {
    for (const id of team(board, side).keys()) {
        for (const type of modesFor(board, side, id)) {
            const cell = pick(availableCells(board, side, id, type, []), rand);
            if (cell) return tryPlan(board, side, [], id, type, cell);
        }
    }
    return [];
}

export function rookieMoves(t: BotTurn, rand: Rand = Math.random): Move[] {
    const { board, side } = t;
    if (board.penalty) return penaltyMoves(board, side, rand);
    const mine = team(board, side);
    const theirs = team(board, side === Side.Team1 ? Side.Team2 : Side.Team1);
    const goalX = attackGoalX(side);
    const ownGoalX = goalX === 16 ? 0 : 16;
    const toGoal = (p: Pos) => Math.abs(p.x - goalX) + Math.abs(p.y - 5) * 0.5;
    const free = (p: Pos) => !theirs.some((q) => dist(p, q) <= 1);
    const holder = ballHolder(board);
    let planned: Move[] = [];
    const used = new Set<number>();
    // A rookie: each turn a few players just stand.
    const lazy = new Set(mine.map((_, id) => id).filter(() => rand() < 0.3));

    if (holder && holder.side === side) {
        const id = holder.id;
        used.add(id);
        const modes = modesFor(board, side, id);
        const shots = modes.includes(MoveType.Shot) ? availableCells(board, side, id, MoveType.Shot, []).filter((c) => isGate(c.x, c.y)) : [];
        if (shots.length && rand() < 0.9) {
            planned = tryPlan(board, side, planned, id, MoveType.Shot, pick(shots, rand)!);
        } else {
            // Pass forward to a free teammate standing on a reachable cell.
            const passes = modes.includes(MoveType.Pass)
                ? availableCells(board, side, id, MoveType.Pass, []).filter((c) => mine.some((p, j) => j !== id && p.x === c.x && p.y === c.y) && toGoal(c) < toGoal(mine[id]) - 0.5 && free(c))
                : [];
            const pass = passes.sort((a, b) => toGoal(a) - toGoal(b))[0];
            if (pass && rand() < 0.75) planned = tryPlan(board, side, planned, id, MoveType.Pass, pass);
            else {
                const runs = availableCells(board, side, id, MoveType.Run, []).filter(free).sort((a, b) => toGoal(a) - toGoal(b));
                const run = runs[Math.floor(rand() * Math.min(2, runs.length))];
                if (run) planned = addIfSafe(board, side, planned, id, MoveType.Run, run);
            }
        }
        // Forwards and midfielders push up for the next pass or shot.
        mine.forEach((p, j) => {
            if (used.has(j) || lazy.has(j)) return;
            const role = roleOf(board, side, j);
            if (role !== 'Forward' && role !== 'Midfielder') return;
            const runs = availableCells(board, side, j, MoveType.Run, planned).filter((c) => toGoal(c) < toGoal(p) && free(c));
            const run = pick(runs, rand);
            if (run) planned = addIfSafe(board, side, planned, j, MoveType.Run, run);
            used.add(j);
        });
        return planned;
    }

    // Without the ball: the two nearest players go for it.
    const ball = board.ball;
    const chasers = mine
        .map((p, id) => ({ id, d: dist(p, ball) }))
        .filter(({ id }) => !lazy.has(id) && roleOf(board, side, id) !== 'Keeper')
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);
    for (const { id } of chasers) {
        used.add(id);
        const canTackle = holder && modesFor(board, side, id).includes(MoveType.Tackle) && !isOffBalance(board, side, id);
        if (canTackle) {
            const tackles = availableCells(board, side, id, MoveType.Tackle, planned);
            const hit = tackles.find((c) => c.x === ball.x && c.y === ball.y);
            if (hit && rand() < 0.8) {
                planned = addIfSafe(board, side, planned, id, MoveType.Tackle, hit);
                continue;
            }
        }
        const runs = availableCells(board, side, id, MoveType.Run, planned).sort((a, b) => dist(a, ball) - dist(b, ball));
        if (runs[0]) planned = addIfSafe(board, side, planned, id, MoveType.Run, runs[0]);
    }
    // Defenders drift back between the ball and their goal.
    mine.forEach((p, id) => {
        if (used.has(id) || lazy.has(id)) return;
        if (roleOf(board, side, id) !== 'Defender') return;
        const towardOwn = (c: Pos) => Math.abs(c.x - ownGoalX) < Math.abs(p.x - ownGoalX) || Math.abs(c.y - ball.y) < Math.abs(p.y - ball.y);
        if (Math.abs(p.x - ownGoalX) <= 3) return;
        const runs = availableCells(board, side, id, MoveType.Run, planned).filter(towardOwn);
        const run = pick(runs, rand);
        if (run) planned = addIfSafe(board, side, planned, id, MoveType.Run, run);
    });
    return planned;
}
