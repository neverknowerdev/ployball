// Resolved turns as the match page shows them: the engine's replay frames plus
// the contests (duels and interceptions) with their odds and rolls, turned into
// text for the status line and the History list. Pure; no React.

import { MoveType, Side, type Board, type Move, type Pos } from '@/lib/backend';
import { FrameKind, type Frame, type ReplayClash } from '@/lib/engine';
import { actOf, type Act } from '@/lib/match';

/** The id the engine uses for "no player" on the side that has none in an interception. */
export const NO_PLAYER = 15;

/** A resolved turn, replayed in the browser from the stored moves and clash results. */
export interface PlayedTurn {
    turn: number;
    /** The board the turn started on. */
    start: Board;
    /** One frame per step (players first, then the ball), goal and foul frames included. */
    frames: Frame[];
    moves: Record<Side, Move[]>;
    clashes: ReplayClash[];
    goal?: Side;
    /** The side that lined up 3+ players this turn, with the players in the line. */
    foul?: Side;
    foulPlayers: number[];
    /** Both teams lined up 3+ players, so the fouls cancelled: each side's players in its line. */
    cancelledLines?: Record<Side, number[]>;
    wasPenalty: boolean;
}

export type ContestKind = 'duel' | 'loose' | 'intercept' | 'save';

/** One side of a contest: who, doing what, with what chance. */
export interface Party {
    /** Slot of the player; undefined when the stored record has none. */
    id?: number;
    act: Act;
    /** Percent chance of winning; undefined when the roll was not recorded. */
    pct?: number;
}

export interface Contest {
    index: number;
    step: number;
    kind: ContestKind;
    /** The cell it happened on. */
    cell: Pos;
    parties: Record<Side, Party>;
    /** The side that came out with the ball (in an interception: the interceptor's side if it took it). */
    winner: Side;
    /** The side that needed the roll to be under `chance`; undefined when not recorded. */
    challenger?: Side;
    chance: number;
    roll: number;
    /** Chance and roll were recorded. */
    known: boolean;
    /** The ball was a shot (interceptors get 10 less). */
    shot: boolean;
}

const other = (s: Side) => (s === Side.Team1 ? Side.Team2 : Side.Team1);
const idOf = (c: ReplayClash, s: Side) => (s === Side.Team1 ? c.team1_player : c.team2_player);

/** What a player did this turn: its run or tackle; standing still counts as a run. */
function actOfPlayer(moves: Move[], id: number): Act {
    const m = moves.find((x) => x.player_id === id && (x.move_type === MoveType.Run || x.move_type === MoveType.Tackle));
    return (m && actOf(m.move_type)) || 'run';
}

/** The pass or shot the side made this turn, if any. */
function ballMove(moves: Move[]): Move | undefined {
    return moves.find((x) => x.move_type === MoveType.Pass || x.move_type === MoveType.Shot);
}

/** The contests of a turn, in order, from the engine's clash records. */
export function contestsOf(turn: PlayedTurn): Contest[] {
    return turn.clashes.map((c, index) => {
        const known = c.chance > 0;
        const missing = c.team1_player === NO_PLAYER ? Side.Team1 : c.team2_player === NO_PLAYER ? Side.Team2 : undefined;
        const frame = turn.frames[Math.min(c.step, turn.frames.length - 1)];
        const cell = frame?.board.ball ?? turn.start.ball;
        // The record says who won and the roll; the challenger is the winner if the roll was under the chance.
        const challenger = known ? (c.roll < c.chance ? c.winner : other(c.winner)) : undefined;
        const base = { index, step: c.step, cell, winner: c.winner, challenger, chance: c.chance, roll: c.roll, known };
        const pctOf = (s: Side): number | undefined => (!known ? undefined : s === challenger ? c.chance : 100 - c.chance);

        if (missing !== undefined) {
            const defender = other(missing);
            const mv = ballMove(turn.moves[missing]);
            const shot = mv?.move_type === MoveType.Shot;
            const save = turn.wasPenalty && c.chance === 100 && c.roll === 0;
            return {
                ...base,
                kind: save ? 'save' : 'intercept',
                shot,
                parties: {
                    [defender]: { id: idOf(c, defender), act: actOfPlayer(turn.moves[defender], idOf(c, defender)), pct: pctOf(defender) },
                    [missing]: { id: mv?.player_id, act: shot ? 'shot' : 'pass', pct: pctOf(missing) },
                } as Record<Side, Party>,
            } satisfies Contest;
        }
        const before = c.step > 0 ? turn.frames[c.step - 1]?.board : turn.start;
        const holderCell = before?.ball;
        const heldBefore = !!holderCell && [before.team1[c.team1_player], before.team2[c.team2_player]].some((p) => p && p.x === holderCell.x && p.y === holderCell.y);
        return {
            ...base,
            kind: heldBefore ? 'duel' : 'loose',
            shot: false,
            parties: {
                [Side.Team1]: { id: c.team1_player, act: actOfPlayer(turn.moves[Side.Team1], c.team1_player), pct: pctOf(Side.Team1) },
                [Side.Team2]: { id: c.team2_player, act: actOfPlayer(turn.moves[Side.Team2], c.team2_player), pct: pctOf(Side.Team2) },
            } as Record<Side, Party>,
        } satisfies Contest;
    });
}

// ----------------------------------------------------------------- text

export type Numbers = Record<Side, number[]>;

const who = (mine: Side, numbers: Numbers, s: Side, id: number | undefined) =>
    `${s === mine ? 'your' : 'their'}${id !== undefined && numbers[s][id] !== undefined ? ` #${numbers[s][id]}` : ' player'}`;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "Duel", "Loose ball", "Interception", "Penalty save". */
export const KIND_TITLE: Record<ContestKind, string> = { duel: 'Duel', loose: 'Loose ball', intercept: 'Interception', save: 'Penalty save' };

/** The winner's (or, for an interception, the interceptor's) player in a contest. */
function winnerParty(c: Contest) {
    return c.parties[c.winner];
}

/** The side of the defender in an interception. */
export function interceptorOf(c: Contest): Side {
    return (Object.keys(c.parties) as Side[]).find((s) => c.parties[s].act !== 'pass' && c.parties[s].act !== 'shot')!;
}

/** One line for a contest, e.g. "Ball intercepted by their #7 · roll 41 (needed under 70 for their #7)". */
export function contestText(c: Contest, mine: Side, numbers: Numbers): string {
    const roller = c.challenger !== undefined ? ` for ${who(mine, numbers, c.challenger, c.parties[c.challenger]?.id)}` : '';
    const roll = c.known ? ` · roll ${c.roll} (needed under ${c.chance}${roller})` : '';
    if (c.kind === 'save') {
        const w = c.winner;
        return `Penalty saved by ${who(mine, numbers, w, winnerParty(c).id)}`;
    }
    if (c.kind === 'intercept') {
        const interceptor = interceptorOf(c);
        const what = c.shot ? 'Shot' : 'Ball';
        const iw = who(mine, numbers, interceptor, c.parties[interceptor].id);
        return c.winner === interceptor ? `${what} intercepted by ${iw}${roll}` : `${cap(iw)} missed the ${c.shot ? 'block' : 'interception'}${roll}`;
    }
    const w = who(mine, numbers, c.winner, winnerParty(c).id);
    return `${KIND_TITLE[c.kind]} won by ${w}${roll}`;
}

export type Tone = 'good' | 'bad' | 'neutral';

export interface TurnEvent {
    kind: ContestKind | 'goal' | 'foul';
    step: number;
    text: string;
    /** Short label for the chip in the History row. */
    chip: string;
    /** Good or bad for the viewer's team. */
    tone: Tone;
    contest?: Contest;
}

/** Who scored in a goal turn: the shooter of the scoring side, if the moves say. */
function scorerText(turn: PlayedTurn, mine: Side, numbers: Numbers): string {
    const s = turn.goal!;
    const shot = turn.moves[s].find((m) => m.move_type === MoveType.Shot);
    return `${cap(who(mine, numbers, s, shot?.player_id))} scored`;
}

/** Everything notable that happened in a turn, in order: contests, the goal, a foul. */
export function eventsOf(turn: PlayedTurn, mine: Side, numbers: Numbers): TurnEvent[] {
    const out: TurnEvent[] = contestsOf(turn).map((c) => {
        const toneOf: Tone = c.winner === mine ? 'good' : 'bad';
        const chip = c.kind === 'save' ? 'Save' : c.kind === 'intercept' ? (c.winner === interceptorOf(c) ? 'Intercepted' : c.shot ? 'Shot through' : 'Pass through') : `${KIND_TITLE[c.kind]} ${c.winner === mine ? 'won' : 'lost'}`;
        // an interception is good for the passer when it fails; `winner` is already the ball's side
        return { kind: c.kind, step: c.step, text: contestText(c, mine, numbers), chip, tone: toneOf, contest: c };
    });
    if (turn.goal !== undefined) {
        out.push({ kind: 'goal', step: turn.frames.findIndex((f) => f.kind === FrameKind.GoalTeam1 || f.kind === FrameKind.GoalTeam2), text: `GOAL! ${scorerText(turn, mine, numbers)}`, chip: 'Goal', tone: turn.goal === mine ? 'good' : 'bad' });
    }
    if (turn.foul !== undefined) {
        out.push({ kind: 'foul', step: turn.frames.length, text: `Foul: ${turn.foul === mine ? 'you' : 'they'} lined up 3 players, penalty kick`, chip: 'Foul', tone: turn.foul === mine ? 'bad' : 'good' });
    }
    if (turn.cancelledLines) {
        out.push({ kind: 'foul', step: turn.frames.length, text: 'Both teams lined up 3 players: the penalties cancel', chip: 'Fouls cancel', tone: 'neutral' });
    }
    return out.sort((a, b) => a.step - b.step);
}

/** The status line after a turn: "Turn 4: …" (the goal, a foul, the one contest, or a count); null when nothing happened. */
export function turnSummary(turn: PlayedTurn | undefined, mine: Side, numbers: Numbers): string | null {
    if (!turn) return null;
    const events = eventsOf(turn, mine, numbers);
    const key = events.find((e) => e.kind === 'goal') ?? events.find((e) => e.kind === 'foul');
    if (key) return `Turn ${turn.turn}: ${key.text}`;
    const contests = events.filter((e) => e.contest);
    if (contests.length === 0) return null;
    if (contests.length === 1) return `Turn ${turn.turn}: ${contests[0].text}`;
    return `Turn ${turn.turn}: ${contests.length} contests, you won ${contests.filter((e) => e.tone === 'good').length}`;
}

// ---------------------------------------------------------------- beats

/** One thing the playback shows for a while. */
export type Beat =
    | { k: 'reveal' }
    | { k: 'frame'; f: number; snap: boolean }
    | { k: 'clash'; f: number; contest: Contest }
    | { k: 'goal'; f: number; scorer: Side }
    | { k: 'foul'; f: number; side: Side; players: number[] }
    /** Both teams lined up: the second line shows and the penalties cancel. */
    | { k: 'cancel'; f: number }
    | { k: 'end' };

/** Playback order: trails, then each step with its contests, goal or foul. A double
 * foul shows the opponent's line first (a penalty for us), then ours (they cancel). */
export function beatsOf(turn: PlayedTurn, mine: Side = Side.Team1): Beat[] {
    const contests = contestsOf(turn);
    const beats: Beat[] = [{ k: 'reveal' }];
    turn.frames.forEach((fr, f) => {
        if (fr.kind === FrameKind.GoalTeam1 || fr.kind === FrameKind.GoalTeam2) {
            beats.push({ k: 'goal', f, scorer: fr.kind === FrameKind.GoalTeam1 ? Side.Team1 : Side.Team2 });
        } else if (fr.kind === FrameKind.Foul) {
            if (turn.foul !== undefined) beats.push({ k: 'foul', f, side: turn.foul, players: turn.foulPlayers });
        } else {
            beats.push({ k: 'frame', f, snap: fr.kind === FrameKind.StartPositions || fr.kind === FrameKind.PenaltyPositions });
            if (fr.kind === FrameKind.Move) contests.filter((c) => c.step === f).forEach((contest) => beats.push({ k: 'clash', f, contest }));
        }
    });
    if (turn.cancelledLines) {
        const f = turn.frames.length - 1;
        const opp = other(mine);
        beats.push({ k: 'foul', f, side: opp, players: turn.cancelledLines[opp] }, { k: 'cancel', f });
    }
    beats.push({ k: 'end' });
    return beats;
}

/** The movement steps of a turn (frames that are plain steps), for "Step 2/5". */
export function stepCount(turn: PlayedTurn): number {
    return Math.max(1, turn.frames.filter((f) => f.kind === FrameKind.Move || f.kind === FrameKind.GoalTeam1 || f.kind === FrameKind.GoalTeam2).length);
}
