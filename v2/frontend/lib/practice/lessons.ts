// The "Learn to play" lessons: short staged positions, each with one goal.
// The player always plays team 1 (attacking to the right, the goal at x = 16).
// The bot's moves are scripted and the dice are fixed, so a lesson plays out
// the same way every time. A lesson is pure data plus a check that runs after
// every turn; the page (app/learn) plays it on the normal match page.

import { MoveType, Side, type Board, type Move, type Pos } from '@/lib/backend';
import { availableCells, ballHolder, team } from '@/lib/engine';
import type { BotTurn } from './localGame';

/** Normal turns in a practice match against the bot. */
export const PRACTICE_TURNS = 20;

type XY = [number, number];

export type LessonVerdict = { kind: 'continue' } | { kind: 'success' } | { kind: 'fail'; why: string };

export interface LessonTurnResult {
    /** Normal turns played before this one (0 for the first). */
    turn: number;
    wasPenalty: boolean;
    goal?: Side;
    foul?: Side;
    /** The board after the turn. */
    board: Board;
    /** The player's moves this turn. */
    moves: Move[];
}

export interface Lesson {
    id: number;
    slug: string;
    title: string;
    /** One line, shown above the pitch for the whole lesson. */
    goal: string;
    /** What it teaches, for the lesson list. */
    teaches: string;
    board: () => Board;
    /** A hint per turn (the last one repeats); `penalty` is shown on a penalty kick. */
    hints: string[];
    penaltyHint?: string;
    /** The bot's moves, drawn on the pitch while the player plans (lesson 3). */
    shownBotMoves?: Move[];
    botMoves: (t: BotTurn) => Move[];
    /** Rolls per turn: 0 lets the challenger win a contest. */
    rolls?: number[];
    check: (r: LessonTurnResult) => LessonVerdict;
    /** The card after success. */
    what: string;
    rule: string;
}

const p = ([x, y]: XY): Pos => ({ x, y });

/** A staged board; the ball starts with `owner`'s player standing on `ball`. */
function staged(team1: XY[], team2: XY[], ball: XY, owner: Side | undefined): Board {
    return { team1: team1.map(p), team2: team2.map(p), formation1: 0, formation2: 0, ball: p(ball), ball_owner: owner };
}

const holds = (): Move[] => [];
const move = (player_id: number, move_type: MoveType, from: XY, to: XY): Move => ({ player_id, move_type, from: p(from), to: p(to) });
const owner = (b: Board) => ballHolder(b);
const ours = (b: Board) => owner(b)?.side === Side.Team1;

// Formation 0 (2-2-1): 0 keeper, 1-2 defenders, 3-4 midfielders, 5 forward.

export const LESSONS: Lesson[] = [
    {
        id: 1,
        slug: 'first-goal',
        title: 'Your first goal',
        goal: 'Score a goal',
        teaches: 'Run and shoot, shot reach',
        board: () => staged(
            [[1, 5], [3, 2], [3, 8], [5, 3], [5, 7], [9, 5]],
            [[14, 9], [12, 1], [12, 9], [10, 0], [10, 10], [8, 0]],
            [9, 5], Side.Team1,
        ),
        hints: [
            'Your forward has the ball but the goal is too far. Tap it, then tap a highlighted cell to run toward the goal. Then press Ready',
            'Now shoot: tap your forward, tap it again until it says Shot, then tap a cell inside the goal',
        ],
        botMoves: holds,
        check: (r) => (r.goal === Side.Team1 ? { kind: 'success' } : !ours(r.board) ? { kind: 'fail', why: 'You lost the ball. Run closer first, then shoot.' } : r.turn >= 2 ? { kind: 'fail', why: 'Run 2 cells toward the goal, then shoot on the next turn.' } : { kind: 'continue' }),
        what: 'You ran 2 cells, then shot into the goal. Only a shot can score.',
        rule: 'Every player runs up to 2 cells, straight or diagonal. Shot reach depends on the role: forward 5, midfielder 4, defender 2. The keeper can’t shoot.',
    },
    {
        id: 2,
        slug: 'pass',
        title: 'Pass around a defender',
        goal: 'Pass to your free midfielder, then score with it',
        teaches: 'Passing, pass reach, interceptions',
        board: () => staged(
            [[1, 5], [4, 2], [4, 8], [13, 8], [6, 3], [10, 5]],
            [[15, 5], [12, 5], [13, 1], [9, 1], [9, 9], [7, 0]],
            [10, 5], Side.Team1,
        ),
        hints: [
            'A defender blocks the way to goal. Tap your forward, tap it again until Pass, then tap your free midfielder',
            'Your midfielder is free. Tap it, switch to Shot and shoot into the goal',
        ],
        botMoves: holds,
        rolls: [0, 0, 0, 0],
        check: (r) => {
            if (r.goal === Side.Team1) return { kind: 'success' };
            const h = owner(r.board);
            if (r.turn === 0) return h?.side === Side.Team1 && h.id === 3 ? { kind: 'continue' } : { kind: 'fail', why: h?.side === Side.Team1 ? 'Pass the ball to your midfielder first.' : 'The defender took the ball. Pass around it instead.' };
            if (h?.side !== Side.Team1) return { kind: 'fail', why: 'The ball was intercepted. Shoot along a line with no defender on it.' };
            return r.turn >= 2 ? { kind: 'fail', why: 'Shoot with the midfielder after the pass.' } : { kind: 'continue' };
        },
        what: 'Your pass moved the ball where the defender wasn’t, and your midfielder scored.',
        rule: 'Pass reach: forward 3, midfielder 5, defender 3, keeper 2. A player in the path of a pass or shot tries to intercept it, so keep the line clear.',
    },
    {
        id: 3,
        slug: 'tackle',
        title: 'Win the ball back',
        goal: 'Take the ball from their forward',
        teaches: 'Tackles and duel odds',
        board: () => staged(
            [[1, 5], [5, 4], [4, 8], [3, 1], [3, 9], [10, 9]],
            [[15, 5], [12, 2], [12, 8], [11, 0], [11, 10], [8, 5]],
            [8, 5], Side.Team2,
        ),
        hints: ['Their forward will run to the marked cell. Tap your defender, switch to Tackle and tackle that cell. Then press Ready'],
        shownBotMoves: [move(5, MoveType.Run, [8, 5], [6, 5])],
        botMoves: () => [move(5, MoveType.Run, [8, 5], [6, 5])],
        rolls: [0, 0, 0],
        check: (r) => (ours(r.board) ? { kind: 'success' } : { kind: 'fail', why: 'Tackle the cell their forward runs to, so your defender meets it there.' }),
        what: 'You tackled where their forward was going and won the duel.',
        rule: 'Every duel is a dice roll: a player who tackles wins the ball 80% of the time; one who runs or has no order, 30%. Here you won; 1 time in 5 the roll goes the other way. Forwards can’t tackle.',
    },
    {
        id: 4,
        slug: 'stay-tackle',
        title: 'Stay and tackle',
        goal: 'Stop their forward without moving',
        teaches: 'Stay and tackle on your own cell',
        board: () => staged(
            [[1, 5], [5, 5], [4, 8], [3, 1], [3, 9], [10, 9]],
            [[15, 5], [12, 2], [12, 8], [11, 0], [11, 10], [7, 5]],
            [7, 5], Side.Team2,
        ),
        hints: ['Their forward will run straight onto your defender. Tap your defender, tap it again for Tackle, then tap Stay and tackle above the red cells. Then press Ready'],
        shownBotMoves: [move(5, MoveType.Run, [7, 5], [5, 5])],
        botMoves: () => [move(5, MoveType.Run, [7, 5], [5, 5])],
        rolls: [0, 0, 0],
        check: (r) => {
            const stayed = r.moves.some((m) => m.player_id === 1 && m.move_type === MoveType.Tackle && m.from.x === m.to.x && m.from.y === m.to.y);
            if (!stayed) return { kind: 'fail', why: 'This time keep your defender where it is: in Tackle mode, tap Stay and tackle.' };
            return ours(r.board) ? { kind: 'success' } : { kind: 'fail', why: 'Stay and tackle with the defender their forward runs at.' };
        },
        what: 'Your defender stayed on its cell, ready to tackle, and won the ball when their forward ran in.',
        rule: 'Stay and tackle keeps a player on its own cell with tackle odds: 80% against anyone who comes in, instead of 30% for a player with no order. It never puts the player off balance. Defenders, midfielders and the keeper can do it; forwards can’t.',
    },
    {
        id: 5,
        slug: 'same-time',
        title: 'Moves happen at the same time',
        goal: 'Stop their attack',
        teaches: 'Simultaneous turns, covering lanes',
        board: () => staged(
            [[1, 5], [4, 3], [4, 7], [2, 1], [2, 9], [11, 1]],
            [[15, 5], [12, 3], [12, 7], [8, 5], [5, 8], [5, 2]],
            [8, 5], Side.Team2,
        ),
        hints: ['Their midfielder will pass to one of the two attackers, and you can’t see which. Move both defenders into the passing lanes before you press Ready'],
        botMoves: (t) => {
            const covers = (cells: XY[]) => t.playerMoves.some((m) => m.move_type !== MoveType.Pass && cells.some(([x, y]) => m.to.x === x && m.to.y === y));
            const up: XY[] = [[7, 4], [6, 3], [5, 2]];
            const down: XY[] = [[7, 6], [6, 7], [5, 8]];
            // The scripted midfielder passes to the lane left open; with both covered it tries the top one.
            const to: XY = covers(up) && !covers(down) ? [5, 8] : [5, 2];
            return [move(3, MoveType.Pass, [8, 5], to)];
        },
        rolls: [0, 0, 0],
        check: (r) => (ours(r.board) ? { kind: 'success' } : { kind: 'fail', why: 'They passed into the lane you left open. Cover both lanes: one defender on each side.' }),
        what: 'Both coaches planned at the same time, and your defenders were already in the way.',
        rule: 'Moves are revealed together, so you don’t react, you predict. Up to 6 players move each turn; a player with no order stays put and still blocks the ball’s path.',
    },
    {
        id: 6,
        slug: 'line-up',
        title: 'Don’t line up three',
        goal: 'Break up your line, then score the penalty',
        teaches: 'Line-up fouls and penalty kicks',
        board: () => staged(
            [[1, 5], [4, 4], [4, 5], [4, 6], [6, 2], [8, 8]],
            [[15, 5], [11, 3], [11, 5], [12, 4], [13, 9], [9, 10]],
            [1, 5], Side.Team1,
        ),
        hints: [
            'Three of your players stand in a column. Three in a row or column at the end of a turn is a foul. Move one of them out of the line',
            'Good. Now look at their defence and press Ready',
        ],
        penaltyHint: 'They lined up three: penalty for you! Tap your forward and shoot at one of the three goal cells',
        botMoves: (t) => {
            if (t.board.penalty) {
                // The keeper guesses: always a different lane than the kick here.
                const shot = t.playerMoves[0];
                const cells = availableCells(t.board, t.side, 0, MoveType.Tackle, []);
                // Lanes are above, at or below the centre line (y = 5) on both goal lines.
                const lane = (y: number) => Math.sign(y - 5);
                const guess = cells.find((c) => !shot || lane(c.y) !== lane(shot.to.y)) ?? cells[0];
                const from = team(t.board, t.side)[0];
                return guess ? [{ player_id: 0, move_type: MoveType.Tackle, from, to: guess }] : [];
            }
            return t.turn === 1 ? [move(3, MoveType.Run, [12, 4], [11, 4])] : [];
        },
        check: (r) => {
            if (r.wasPenalty) return r.goal === Side.Team1 ? { kind: 'success' } : { kind: 'fail', why: 'Shoot the penalty at one of the three goal cells.' };
            if (r.foul === Side.Team1) return { kind: 'fail', why: 'Foul! You ended the turn with three players in a line, so they get a penalty.' };
            if (r.turn === 1 && !r.board.penalty) return { kind: 'fail', why: 'Both teams lined up, so the fouls cancelled. Keep your players out of a line.' };
            return r.turn >= 3 ? { kind: 'fail', why: 'Score the penalty.' } : { kind: 'continue' };
        },
        what: 'You broke up your line, they lined up three, and you scored the penalty.',
        rule: '3 or more players of one team next to each other in a row or column at the end of a turn is a foul: the other team gets a penalty kick. If the keeper picks the same lane as the kick, it’s always a save. Penalty kicks don’t count toward the turns.',
    },
];

export function lessonById(id: number): Lesson | undefined {
    return LESSONS.find((l) => l.id === id);
}

// ------------------------------------------------------------------ progress

const DONE_KEY = 'ployball.lessonsDone';

export function lessonsDone(): number[] {
    try {
        const v = JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]');
        return Array.isArray(v) ? v.filter((n) => Number.isInteger(n)) : [];
    } catch {
        return [];
    }
}

export function markLessonDone(id: number) {
    try {
        const done = new Set(lessonsDone());
        done.add(id);
        localStorage.setItem(DONE_KEY, JSON.stringify([...done].sort((a, b) => a - b)));
    } catch {
        // lasts until reload
    }
}
