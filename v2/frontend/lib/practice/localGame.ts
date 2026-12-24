// A match that lives only in this browser tab: practice games against the bot
// and lessons. It answers the same calls the match page makes to the canister
// (`get_game`, `get_turns`, `commit_moves`, `surrender`, `claim_timeout_win`),
// so the match page plays it with no other changes. Turns are resolved with
// the same Rust engine (WASM), nothing is sent anywhere and nothing is rated.

import {
    GameMode, GameStatus, Side, TurnKind,
    type Board, type CommitResult, type GameTeam, type GameView, type Move, type TurnView,
} from '@/lib/backend';
import { newGameBoardFor, resolveTurn } from '@/lib/engine';

/** The calls the match page makes for a game; the canister actor has them all. */
export interface GameSource {
    get_game(id: bigint): Promise<GameView | null>;
    get_turns(id: bigint, from: number, count: number): Promise<TurnView[]>;
    commit_moves(id: bigint, turn: number, moves: Move[]): Promise<{ __kind__: 'Ok'; Ok: CommitResult } | { __kind__: 'Err'; Err: string }>;
    claim_timeout_win(id: bigint): Promise<{ __kind__: 'Ok'; Ok: GameView } | { __kind__: 'Err'; Err: string }>;
    surrender(id: bigint): Promise<{ __kind__: 'Ok'; Ok: GameView } | { __kind__: 'Err'; Err: string }>;
}

/** What the bot sees when it picks its moves for a turn. */
export interface BotTurn {
    board: Board;
    side: Side;
    /** Normal turns played so far (penalty kicks not counted). */
    turn: number;
    /** The player's moves for this turn. Scripted lesson bots may read them; the practice bot doesn't. */
    playerMoves: Move[];
}

export interface LocalTeam {
    name: string;
    color?: number;
    formation: number;
    /** Set for a bot opponent, so the match page marks it. */
    botLevel?: number;
}

export interface LocalGameOptions {
    /** The player's side; the bot plays the other. */
    side?: Side;
    me: LocalTeam;
    bot: LocalTeam;
    maxTurns: number;
    /** The board the game starts from; the kick-off board by default. */
    startBoard?: Board;
    bot_moves: (t: BotTurn) => Move[];
    /** Fixed rolls for a turn (0 = the challenger wins, 99 = it loses); random when empty. */
    rolls?: (turn: number) => number[];
    seed?: number;
}

const NO_DEADLINE = 0n;
const ms = (t: number) => BigInt(t) * 1_000_000n;

function gameTeam(t: LocalTeam, id: bigint): GameTeam {
    return { bot_level: t.botLevel, country: 0, name: t.name, color: t.color, team_id: id, user_id: id, home_chain: '', rating_before: 1500n, glicko2: true };
}

export class LocalGame implements GameSource {
    readonly id = 1n;
    readonly startBoard: Board;
    private readonly opts: LocalGameOptions;
    private readonly side: Side;
    private game: GameView;
    private turns: TurnView[] = [];
    private seed: number;

    constructor(opts: LocalGameOptions) {
        this.opts = opts;
        this.side = opts.side ?? Side.Team1;
        const [t1, t2] = this.side === Side.Team1 ? [opts.me, opts.bot] : [opts.bot, opts.me];
        this.startBoard = opts.startBoard ?? newGameBoardFor(t1.formation, t2.formation);
        this.seed = opts.seed ?? (Math.random() * 0xffffffff) >>> 0;
        const now = ms(Date.now());
        this.game = {
            id: this.id,
            status: GameStatus.Active,
            team1: gameTeam(t1, 1n),
            team2: gameTeam(t2, 2n),
            max_turns: opts.maxTurns,
            my_side: this.side,
            formation1: t1.formation,
            formation2: t2.formation,
            score1: 0,
            score2: 0,
            mode: GameMode.Invite,
            turns_played: 0,
            penalty_turns: 0,
            // No timer: the deadline equals the start, and the page hides the clock for local games.
            turn_deadline: NO_DEADLINE,
            created_at: now,
            version: 1n,
            turn_started_at: now,
            board: this.startBoard,
            rules_version: 1,
            committed1: false,
            committed2: false,
        };
    }

    /** The game as it stands, without a copy (for the lesson checks). */
    get view(): GameView {
        return this.game;
    }

    async get_game(): Promise<GameView | null> {
        return { ...this.game };
    }

    async get_turns(_id: bigint, from: number, count: number): Promise<TurnView[]> {
        return this.turns.filter((t) => t.turn >= from && t.turn < from + count);
    }

    async commit_moves(_id: bigint, turn: number, moves: Move[]) {
        const g = this.game;
        if (g.status !== GameStatus.Active) return { __kind__: 'Err' as const, Err: 'game is over' };
        if (turn !== g.turns_played + 1) return { __kind__: 'Err' as const, Err: `expected moves for turn ${g.turns_played + 1}, got ${turn}` };
        const botSide = this.side === Side.Team1 ? Side.Team2 : Side.Team1;
        const normal = g.turns_played - g.penalty_turns;
        let bot: Move[] = [];
        try {
            bot = this.opts.bot_moves({ board: g.board, side: botSide, turn: normal, playerMoves: moves });
        } catch {
            bot = [];
        }
        const [m1, m2] = this.side === Side.Team1 ? [moves, bot] : [bot, moves];
        let out;
        try {
            this.seed = (Math.imul(this.seed ^ turn, 2654435761) >>> 0) || 1;
            out = resolveTurn(g.board, m1, m2, this.opts.rolls?.(normal) ?? [], this.seed, g.formation1, g.formation2);
        } catch (e) {
            // The bot's moves were refused: play the turn with the bot holding.
            const [n1, n2] = this.side === Side.Team1 ? [moves, []] : [[], moves];
            try {
                out = resolveTurn(g.board, n1, n2, [], this.seed, g.formation1, g.formation2);
                bot = [];
            } catch {
                return { __kind__: 'Err' as const, Err: e instanceof Error ? e.message : String(e) };
            }
        }
        const record: TurnView = {
            turn,
            team1_moves: this.side === Side.Team1 ? moves : bot,
            team2_moves: this.side === Side.Team1 ? bot : moves,
            clashes: out.clashes,
            goal: out.goal,
            foul: out.foul,
            kind: out.was_penalty ? TurnKind.Penalty : TurnKind.Normal,
            seed: new Uint8Array(),
            resolved_at: ms(Date.now()),
        } as TurnView;
        this.turns.push(record);
        const next: GameView = {
            ...g,
            board: out.board,
            turns_played: turn,
            penalty_turns: g.penalty_turns + (out.was_penalty ? 1 : 0),
            score1: g.score1 + (out.goal === Side.Team1 ? 1 : 0),
            score2: g.score2 + (out.goal === Side.Team2 ? 1 : 0),
            version: g.version + 1n,
            turn_started_at: ms(Date.now()),
        };
        if (next.turns_played - next.penalty_turns >= next.max_turns && !next.board.penalty) this.finish(next, GameStatus.Finished);
        this.game = next;
        return { __kind__: 'Ok' as const, Ok: { resolved: true, game: { ...next } } };
    }

    async claim_timeout_win() {
        return { __kind__: 'Err' as const, Err: 'there is no timer in practice' };
    }

    async surrender() {
        const next = { ...this.game, version: this.game.version + 1n };
        this.finish(next, GameStatus.Surrendered, this.side === Side.Team1 ? Side.Team2 : Side.Team1);
        this.game = next;
        return { __kind__: 'Ok' as const, Ok: { ...next } };
    }

    /** Ends the game now (a lesson reached its goal or ran out of turns). */
    end() {
        if (this.game.status !== GameStatus.Active) return;
        const next = { ...this.game, version: this.game.version + 1n };
        this.finish(next, GameStatus.Finished);
        this.game = next;
    }

    private finish(g: GameView, status: GameStatus, winner?: Side) {
        g.status = status;
        g.winner = winner ?? (g.score1 > g.score2 ? Side.Team1 : g.score2 > g.score1 ? Side.Team2 : undefined);
        g.finished_at = ms(Date.now());
    }
}
