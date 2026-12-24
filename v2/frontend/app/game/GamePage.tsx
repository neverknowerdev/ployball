'use client';

// The match page: polls the game, plans our turn with the pitch UI and commits it.
// Layout: phone (vertical pitch, controls underneath) and desktop (horizontal
// pitch, cards under it, strip + history in the right panel). The pitch itself is
// MatchPitch, which draws any board; `mode` says what drives it (planning now; the
// resolution and replay layers drive it with frames).

import { useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import './game.css';
import './match.css';
import {
    api, errorText, nsToMs, ok,
    GameStatus, MoveType, Side,
    type Board, type GameView, type Move, type TurnView,
} from '@/lib/backend';
import { ballHolder, isOffBalance, loadEngine, newGameBoardFor, previewBoard, replayTurn, roleOf } from '@/lib/engine';
import { useSession } from '@/app/session';
import { wakeBot } from '@/lib/bots';
import { LEARN_CARD_GAMES, closeLearnPrompt, learnPromptClosed, nextLessonHref } from '@/app/components/LearnCard';
import { isMuted, playSound, setMuted } from '@/lib/sounds';
import { contestsOf, eventsOf, turnSummary, type PlayedTurn } from '@/lib/turns';
import GameTipsModal from './GameTipsModal';
import { useAuthFlow } from '@/app/components/AuthFlow';
import { DEFAULT_TEAM_COLOR, resolveKits, Role, teamColorHex } from '@/lib/kits';
import { usePitchTheme } from '@/lib/pitchTheme';
import { ACT_COLOR, ACT_NAME, ACT_ORDER, rolesOf, shirtNumbers, toKitRole, type Act, type View } from '@/lib/match';
import { usePodiums, useTrailStyle } from '@/lib/matchPrefs';
import { useMedia } from '@/lib/useMedia';
import { MatchPitch } from './MatchPitch';
import { GameHeader, type HeaderTeam } from './GameHeader';
import { ActionStrip, DetailSheet, FloatingTip, PlayerCards, StatusLine, StyleMenu, type StatusTone, type TurnChip } from './PlanningUi';
import { HistoryList, HistorySheet } from './HistoryUi';
import { ReplayBar, TurnOverlay } from './TurnUi';
import { useTurnPlayback } from './useTurnPlayback';
import { usePlanning } from './usePlanning';
import { useTeachingTips, useTipsOn, type TipContext } from './tips';
import { ClaimSheet, ErrorModal, LoadingModal, ResultModal } from './GameModals';
import type { GameSource } from '@/lib/practice/localGame';

// Game submission state enum
enum GameSubmissionState {
    IDLE = 'idle',
    COMMITTING = 'committing',
    WAITING_FOR_OPPONENT = 'waiting_for_opponent',
}

const POLL_MS = 1500;
/** How long the last-turn summary stays in the status line. */
const SUMMARY_MS = 6000;

/**
 * A match played in this browser only (practice against the bot, lessons):
 * the page calls `source` instead of the canister, needs no sign-in and has
 * no turn timer.
 */
export interface LocalMatch {
    source: GameSource & { id: bigint };
    /** The board turn 1 starts from (lessons); the kick-off board by default. */
    startBoard?: Board;
    /** Shown above the pitch (the lesson goal, the practice goals). */
    banner?: ReactNode;
    /** The bot's intended moves, drawn while planning (lessons that show what the opponent will do). */
    hintMoves?: Move[];
    /** Called when a turn has finished playing on the pitch. */
    onTurnPlayed?: (t: PlayedTurn) => void;
    /** Shown instead of the result modal when the game ends. */
    renderResult?: (game: GameView, close: () => void) => ReactNode;
    /** Name in the desktop side panel instead of "Game #id". */
    label: string;
    /** Where the bottom button goes once the game is over. */
    exit: { href: string; label: string };
    hideGiveUp?: boolean;
    /** No teach-once tips (lessons have their own hints). */
    noTips?: boolean;
}

export default function GamePage({ local }: { local?: LocalMatch } = {}) {
    const params = useSearchParams();
    const gameIdText = local ? local.label : params.get('id') ?? '';
    const gameId = local ? local.source.id : /^\d+$/.test(gameIdText) ? BigInt(gameIdText) : null;
    // `?replay=1` (from a team card): play a finished match from turn 1.
    const autoReplay = !local && params.get('replay') === '1';
    // The canister, or the local practice game.
    const localSource = local?.source;
    const source = useCallback((): GameSource => localSource ?? api(), [localSource]);
    const onTurnPlayedRef = useRef(local?.onTurnPlayed);
    onTurnPlayedRef.current = local?.onTurnPlayed;

    const { isConnected: walletConnected, session, ensureSignedIn, team: sessionTeam } = useSession();
    // "Learn how to play" in the status line for a team's first games, until closed.
    const [learnClosed, setLearnClosed] = useState(true);
    useEffect(() => setLearnClosed(learnPromptClosed()), []);
    // Signed in with email, or a wallet is connected (it signs in on first move).
    const isConnected = walletConnected || Boolean(session);
    const { openSignIn } = useAuthFlow();
    const [game, setGame] = useState<GameView | null>(null);
    const [turns, setTurns] = useState<PlayedTurn[]>([]);
    // Playing the turn that just resolved (live) or a past turn (replay).
    const [live, setLive] = useState<PlayedTurn | null>(null);
    const [replaying, setReplaying] = useState<PlayedTurn | null>(null);
    // Replaying the whole match: each turn's end starts the next one.
    const [matchReplay, setMatchReplay] = useState(false);
    const autoReplayDone = useRef(false);
    const matchReplayRef = useRef(false);
    matchReplayRef.current = matchReplay;
    const turnsRef = useRef<PlayedTurn[]>([]);
    // The turn whose summary is in the status line, and the History turn that is open.
    const [summaryTurn, setSummaryTurn] = useState<number | null>(null);
    const [expandedTurn, setExpandedTurn] = useState<number | null>(null);
    const [unseen, setUnseen] = useState(0);
    const [planned, setPlanned] = useState<Move[]>([]);
    const [showTips, setShowTips] = useState(false);
    const [styleOpen, setStyleOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [submission, setSubmission] = useState<GameSubmissionState>(GameSubmissionState.IDLE);
    const [now, setNow] = useState(Date.now());
    const [resultOpen, setResultOpen] = useState(false);
    const [soundOff, setSoundOff] = useState(false);

    const version = useRef<bigint>(-1n);
    const turnsSeen = useRef<number>(-1);
    const wasActive = useRef<boolean | null>(null);
    const pollGeneration = useRef(0);
    const pollRunning = useRef<Promise<void> | null>(null);
    const pollAgain = useRef(false);

    // The board after the last replayed turn: the next turn replays from it.
    const replayBoard = useRef<Board | null>(null);

    // Turns that resolve while we watch are played one after another (usually
    // one); a game or session change clears the queue.
    const liveQueue = useRef<PlayedTurn[]>([]);
    const liveNow = useRef<PlayedTurn | null>(null);
    const startNextLive = useCallback(() => {
        const t = liveQueue.current.shift() ?? null;
        liveNow.current = t;
        setLive(t);
    }, []);
    const enqueueLive = useCallback((ts: PlayedTurn[]) => {
        liveQueue.current.push(...ts);
        if (!liveNow.current) startNextLive();
    }, [startNextLive]);

    // Polls the canister; replaces v1's Ably game channel.
    const fetchOnce = useCallback(async () => {
        if (gameId === null) return;
        // Bumped when the game or session changes: a fetch started before
        // that must not touch the new state.
        const generation = pollGeneration.current;
        try {
            await loadEngine();
            const g = await source().get_game(gameId);
            if (generation !== pollGeneration.current) return;
            if (!g) throw new Error('Game not found');
            if (g.version === version.current) return;
            const previous = turnsSeen.current;
            // Without a replay board (first load) start from kick-off.
            const fullLoad = previous < 0 || replayBoard.current === null;
            // Load every new turn (from kick-off on a full load) before
            // moving the cursors, so a failed get_turns is retried on the next
            // poll instead of skipped.
            const from = fullLoad ? 0 : previous;
            const fetched: TurnView[] = [];
            while (from + fetched.length < g.turns_played) {
                // Stop at this snapshot's turn: a turn resolved since get_game
                // is picked up by the next poll, together with its new version.
                const remaining = g.turns_played - from - fetched.length;
                const page = await source().get_turns(gameId, from + fetched.length + 1, Math.min(50, remaining));
                if (page.length === 0) break;
                fetched.push(...page.filter((t) => t.turn <= g.turns_played));
            }
            if (generation !== pollGeneration.current) return;
            // Replay in order: each turn starts from the board the previous one ended on.
            let board = fullLoad ? local?.startBoard ?? newGameBoardFor(g.formation1, g.formation2) : replayBoard.current!;
            const played: PlayedTurn[] = fetched.map((t) => {
                const start = board;
                const r = replayTurn(board, t.team1_moves, t.team2_moves, t.clashes, g.formation1, g.formation2);
                board = r.board;
                return {
                    turn: t.turn, start, frames: r.frames, clashes: r.clashes, goal: r.goal ?? undefined,
                    moves: { [Side.Team1]: t.team1_moves, [Side.Team2]: t.team2_moves } as Record<Side, Move[]>,
                    foul: r.foul ?? undefined, foulPlayers: r.foul_players, wasPenalty: r.was_penalty,
                    cancelledLines: r.cancelled_lines ? { [Side.Team1]: r.cancelled_lines[0], [Side.Team2]: r.cancelled_lines[1] } as Record<Side, number[]> : undefined,
                };
            });
            replayBoard.current = board;
            version.current = g.version;
            turnsSeen.current = g.turns_played;

            if (fullLoad) {
                setTurns(played);
            } else if (g.turns_played > previous) {
                setTurns((h) => [...h, ...played]);
                setPlanned([]);
                setSubmission(GameSubmissionState.IDLE);
                enqueueLive(played);
            }

            const mine = g.my_side === Side.Team1 ? g.committed1 : g.my_side === Side.Team2 ? g.committed2 : false;
            if (g.status === GameStatus.Active && mine) {
                setSubmission(GameSubmissionState.WAITING_FOR_OPPONENT);
                if (g.my_pending) setPlanned(g.my_pending);
            } else if (g.status !== GameStatus.Active) {
                // A surrender or timeout claim ends the game without playing
                // the planned moves.
                setSubmission(GameSubmissionState.IDLE);
                setPlanned([]);
                    } else {
                // Nothing of ours is committed for this turn, e.g. the session
                // was lost while waiting: don't leave the waiting popup up.
                setSubmission((s) => (s === GameSubmissionState.WAITING_FOR_OPPONENT ? GameSubmissionState.IDLE : s));
            }
            if (wasActive.current === true && g.status !== GameStatus.Active) {
                setResultOpen(true);
                playSound('game-end');
            }
            wasActive.current = g.status === GameStatus.Active;
            setGame(g);
            setError(null);
        } catch (err) {
            setError(errorText(err));
        } finally {
            setIsLoading(false);
        }
    }, [gameId, enqueueLive, source, local?.startBoard]);

    // One poll at a time: the interval and the move handlers all call this,
    // and a call made while one runs queues a single re-run after it.
    const fetchGameData = useCallback(async () => {
        if (pollRunning.current) {
            pollAgain.current = true;
            return pollRunning.current;
        }
        const run = (async () => {
            do {
                pollAgain.current = false;
                await fetchOnce();
            } while (pollAgain.current);
        })();
        pollRunning.current = run;
        try {
            await run;
        } finally {
            pollRunning.current = null;
        }
    }, [fetchOnce]);

    useEffect(() => {
        pollGeneration.current += 1;
        liveQueue.current = [];
        liveNow.current = null;
        setLive(null);
        setReplaying(null);
        setMatchReplay(false);
        // The reload below brings the turns back: let `?replay=1` start again then
        // (the session restoring on first load lands here too).
        autoReplayDone.current = false;
        setTurns([]);
        setSummaryTurn(null);
        setExpandedTurn(null);
        version.current = -1n;
        turnsSeen.current = -1;
        replayBoard.current = null;
        wasActive.current = null;
        // A plan from before the reset may belong to a turn that has since
        // resolved; the refetch restores moves we actually committed.
        setPlanned([]);
        if (gameId === null) {
            setError('Game not found');
            setIsLoading(false);
            return;
        }
        fetchGameData();
        const poll = setInterval(fetchGameData, POLL_MS);
        const clock = setInterval(() => setNow(Date.now()), 500);
        return () => {
            clearInterval(poll);
            clearInterval(clock);
        };
        // The session key changes after sign-in, which changes `my_side`.
    }, [fetchGameData, gameId, session]);

    const mySide = game?.my_side;
    // Team 1 (home) wears a light shade of its colour, team 2 (away) a dark shade.
    const color1 = game?.team1.color;
    const color2 = game?.team2.color;
    const kits = useMemo(
        () => resolveKits(teamColorHex(color1, DEFAULT_TEAM_COLOR[Side.Team1]), teamColorHex(color2, DEFAULT_TEAM_COLOR[Side.Team2])),
        [color1, color2],
    );
    const [pitchTheme, setPitchTheme] = usePitchTheme();
    useEffect(() => setSoundOff(isMuted()), []);
    const toggleSound = () => {
        setMuted(!soundOff);
        setSoundOff(!soundOff);
    };

    const active = game?.status === GameStatus.Active;
    const mode: 'planning' | 'resolving' | 'replay' = live ? 'resolving' : replaying ? 'replay' : 'planning';
    const canPlan = !!game && active && !!mySide && submission === GameSubmissionState.IDLE && mode === 'planning';

    const desktop = useMedia('(min-width: 1100px)');
    const side = mySide ?? Side.Team1;
    const oppSide = side === Side.Team1 ? Side.Team2 : Side.Team1;

    // ---- what the pitch shows
    // `planning` draws the live board with our plan applied; `resolving` plays the
    // turn that just resolved and `replay` a past one, both beat by beat.
    const onPlaybackEnd = useCallback((t: PlayedTurn) => {
        if (liveNow.current !== t) {
            // The end of a replay: in a match replay, go on to the next turn.
            if (!matchReplayRef.current) return;
            const all = turnsRef.current;
            const next = all[all.findIndex((x) => x.turn === t.turn) + 1];
            if (next) setReplaying(next);
            // Last turn: stay in the match replay (label, "of N") until Exit.
            return;
        }
        if (liveQueue.current.length) { startNextLive(); return; }
        liveNow.current = null;
        setLive(null);
        setSummaryTurn(t.turn);
        setUnseen(1);
        onTurnPlayedRef.current?.(t);
    }, [startNextLive]);
    const pb = useTurnPlayback(live ?? replaying, side, onPlaybackEnd);
    turnsRef.current = turns;
    const pbView = pb.view;
    const board: Board | null = useMemo(() => {
        if (!game) return null;
        if (pbView) return pbView.board;
        return mySide && planned.length && game.status === GameStatus.Active ? previewBoard(game.board, mySide, planned) : game.board;
    }, [game, pbView, mySide, planned]);
    const view: View = useMemo(() => ({ vertical: !desktop, mine: side }), [desktop, side]);
    const [trailStyle, setTrailStyle] = useTrailStyle();
    const [podiums, setPodiums] = usePodiums();

    // Shirt numbers come from the roles of the formations.
    const numbers = useMemo(() => {
        if (!game) return null;
        return {
            [Side.Team1]: shirtNumbers(rolesOf(game.board, Side.Team1)),
            [Side.Team2]: shirtNumbers(rolesOf(game.board, Side.Team2)),
        } as Record<Side, number[]>;
    }, [game]);

    const planning = usePlanning({
        board: game?.board,
        side: mySide,
        enabled: canPlan,
        planned,
        setPlanned,
        keys: desktop,
        onReady: () => { void handleReadyRef.current(); },
    });

    // Action switches made with the buttons this match (the tap-to-switch tip shows after 2).
    const [buttonSwitches, setButtonSwitches] = useState(0);
    const onStripPick = (act: Act) => {
        if (planning.selected && planning.selected.act !== act) setButtonSwitches((n) => n + 1);
        planning.pickAct(act);
    };

    useEffect(() => {
        if (mode === 'resolving' && pbView?.goal !== undefined) playSound('goal');
    }, [mode, pb.idx, pbView?.goal]);

    const handleReadyRef = useRef<() => Promise<void>>(async () => {});

    // Penalty kicks don't count toward the turn limit.
    const normalTurns = game ? game.turns_played - game.penalty_turns : 0;
    const penaltyTurn = active && !!game?.board.penalty;
    const penaltyShooter = game?.board.penalty;
    const penaltyNote = !penaltyTurn || !mySide
        ? null
        : mySide === penaltyShooter
            ? 'Penalty: shoot with your forward at a highlighted gate cell.'
            : 'Penalty against you: pick a Save cell for your keeper.';
    const secondsLeft = game ? Math.max(0, Math.ceil((nsToMs(game.turn_deadline) - now) / 1000)) : 0;
    const turnLength = game ? Math.max(1, (nsToMs(game.turn_deadline) - nsToMs(game.turn_started_at)) / 1000) : 1;
    const holder = game ? ballHolder(game.board) : undefined;
    const offBalance = useCallback((s: Side, id: number) => (board ? isOffBalance(board, s, id) : false), [board]);
    const selectedOff = !!(planning.selected && game && mySide && isOffBalance(game.board, mySide, planning.selected.id));
    const showPlan = !!game && !pbView && active;

    // One message at a time in the status line: errors stay until the next action or ×.
    const [statusError, setStatusError] = useState<string | null>(null);

    const handleReady = async () => {
        if (!game || !canPlan) return;
        // a penalty takes exactly one move from each side; normal turns may send none
        if (penaltyTurn && planned.length !== 1) return;
        setStatusError(null);
        setSubmission(GameSubmissionState.COMMITTING);
        try {
            if (!local) await ensureSignedIn();
            const turn = game.turns_played + 1;
            const r = ok(await source().commit_moves(game.id, turn, planned));
            if (!local && (game.team1.bot_level ?? game.team2.bot_level) !== undefined) wakeBot();
            playSound('move');
            planning.clear();
            // A poll may have loaded this turn's result while the call was in
            // flight; then the turn is over and there is nothing to wait for.
            if (turnsSeen.current < turn) {
                setSubmission(r.resolved ? GameSubmissionState.IDLE : GameSubmissionState.WAITING_FOR_OPPONENT);
            }
            await fetchGameData();
        } catch (err) {
            setStatusError(`Moves not sent: ${errorText(err)}. Tap Ready to try again`);
            setSubmission(GameSubmissionState.IDLE);
        }
    };
    handleReadyRef.current = handleReady;

    const [claiming, setClaiming] = useState(false);
    const [claimOpen, setClaimOpen] = useState(false);
    const handleClaimTimeout = async () => {
        if (!game) return;
        setClaiming(true);
        setStatusError(null);
        try {
            if (!local) await ensureSignedIn();
            ok(await source().claim_timeout_win(game.id));
            setClaimOpen(false);
            await fetchGameData();
        } catch (err) {
            setClaimOpen(false);
            setStatusError(`Could not claim the win: ${errorText(err)}`);
        } finally {
            setClaiming(false);
        }
    };

    const handleSurrender = async () => {
        if (!game || !confirm(local ? 'End this practice match?' : game.turns_played === 0 ? 'Give up this game? No turn has been played yet, so it is not rated.' : 'Give up this game? It counts as a 0:3 loss.')) return;
        try {
            if (!local) await ensureSignedIn();
            ok(await source().surrender(game.id));
            await fetchGameData();
        } catch (err) {
            setStatusError(`Could not give up: ${errorText(err)}`);
        }
    };

    // ---- teach-once tips, floating at the bottom of the pitch
    const [tipsOn, setTipsOn] = useTipsOn();
    const isWaiting = submission === GameSubmissionState.WAITING_FOR_OPPONENT;
    const tipContext: TipContext | null = useMemo(() => (
        tipsOn && !local?.noTips && game && mySide && numbers && active && mode === 'planning' && (canPlan || isWaiting)
            ? { board: game.board, side: mySide, numbers, planned, selected: planning.selected, usable: planning.usable, waiting: isWaiting, contestSeen: turns.some((t) => t.clashes.length > 0), buttonSwitches }
            : null
    ), [tipsOn, local?.noTips, game, mySide, numbers, active, mode, canPlan, isWaiting, planned, planning.selected, planning.usable, turns, buttonSwitches]);
    const tips = useTeachingTips(game ? game.turns_played : null, tipContext);
    const doneTip = tips.done;
    // What the tips teach, done once the player does it.
    useEffect(() => { if (planning.selected) doneTip('select'); }, [planning.selected, doneTip]);
    useEffect(() => { if (planning.undoneByTap) doneTip('undo'); }, [planning.undoneByTap, doneTip]);
    useEffect(() => { if (planned.some((m) => m.move_type === MoveType.Shot)) doneTip('shoot'); }, [planned, doneTip]);
    const tapPlayer = (id: number) => {
        if (canPlan && planning.selected?.id === id) { doneTip('cycle'); doneTip('tap-switch'); }
        planning.tapPlayer(id);
    };

    // ---- history and replay
    const startReplay = (t: PlayedTurn) => {
        if (live) return;
        planning.clear();
        planning.setDetail(null);
        setSummaryTurn(null);
        setHistoryOpen(false);
        setMatchReplay(false);
        setReplaying(t);
    };
    const exitReplay = () => {
        setMatchReplay(false);
        setReplaying(null);
    };
    const startMatchReplay = () => {
        if (!turns.length) return;
        startReplay(turns[0]);
        setResultOpen(false);
        setMatchReplay(true);
    };
    // Opened with `?replay=1`: start once the finished game and its turns are in.
    useEffect(() => {
        if (!autoReplay || autoReplayDone.current || !game || game.status === GameStatus.Active || !turns.length) return;
        autoReplayDone.current = true;
        startMatchReplay();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoReplay, game, turns]);
    const openHistory = (turn: number | null) => {
        doneTip('history');
        setExpandedTurn(turn);
        setHistoryOpen(true);
        setUnseen(0);
    };

    const statusText = (s: GameStatus) =>
        s === GameStatus.Active ? 'ACTIVE' : s === GameStatus.Finished ? 'FINISHED' : s === GameStatus.FinishedByTimeout ? 'FINISHED_BY_TIMEOUT' : s === GameStatus.Surrendered ? 'SURRENDERED' : 'ABANDONED';

    const waiting = submission === GameSubmissionState.WAITING_FOR_OPPONENT;
    const committing = submission === GameSubmissionState.COMMITTING;
    const sel = planning.selected;
    const selRole = sel && game && mySide ? toKitRole(roleOf(game.board, mySide, sel.id)) : undefined;
    const detail = planning.detail;
    const detailSide = detail ? (detail.opponent ? oppSide : side) : undefined;

    const myTeam = game ? (side === Side.Team1 ? game.team1 : game.team2) : undefined;
    const oppTeam = game ? (side === Side.Team1 ? game.team2 : game.team1) : undefined;
    const committedOf = (s: Side) => (game ? (s === Side.Team1 ? game.committed1 : game.committed2) : false);
    // The score already counts the goal of the turn being played: show it when the goal beat is reached.
    const goalPending = live && live.goal !== undefined && pb.goalAt >= 0 && pb.idx < pb.goalAt ? live.goal : undefined;
    const scoreOf = (s: Side) => (game ? (s === Side.Team1 ? game.score1 : game.score2) - (goalPending === s ? 1 : 0) : 0);
    const headerTeam = (s: Side, status: string): HeaderTeam => ({
        side: s, team: s === side ? myTeam! : oppTeam!, kit: kits[s], score: scoreOf(s), ready: active && committedOf(s), mine: s === side,
        status,
    });
    const myStatus = !active ? '' : mySide ? (committedOf(side) ? 'ready' : 'you') : committedOf(side) ? 'ready' : 'thinking';
    const oppStatus = !active ? '' : committedOf(oppSide) ? 'ready' : 'thinking';

    const nPlanned = planned.length;
    const penaltyReady = !penaltyTurn || planned.length === 1;
    const botThinking = oppTeam?.bot_level !== undefined && !committedOf(oppSide);
    const readyLabel = waiting ? `${botThinking ? 'Bot is thinking…' : `Waiting for ${oppTeam?.name ?? 'opponent'}`} · ${secondsLeft}s` : committing ? 'Sending…' : penaltyTurn ? (penaltyReady ? 'Ready' : 'Plan your penalty move') : nPlanned ? `Ready · ${nPlanned} planned` : 'Ready';
    // A local game needs no sign-in and has no clock.
    const signedIn = !!session || !!local;
    const canReady = canPlan && signedIn && penaltyReady;
    const clockVisible = !!active && !local;
    const turnText = !game ? '' : !active ? statusText(game.status).toLowerCase().replace(/_/g, ' ') : penaltyTurn ? 'Penalty' : `Turn ${normalTurns + 1} / ${game.max_turns}`;

    // ---- pieces shared by both layouts
    const fouls = pbView?.fouls ?? [];
    const foulBanner = pbView?.foulBanner;
    const playedNow = live ?? replaying;
    const goalText = playedNow && numbers && playedNow.goal !== undefined ? (eventsOf(playedNow, side, numbers).find((e) => e.kind === 'goal')?.text.replace(/^GOAL! /, '') ?? '') : '';
    const lastTurn = turns.length ? turns[turns.length - 1] : undefined;
    useEffect(() => {
        if (summaryTurn === null) return;
        const t = setTimeout(() => setSummaryTurn(null), SUMMARY_MS);
        return () => clearTimeout(t);
    }, [summaryTurn]);
    const pitch = game && board && numbers ? (
        <MatchPitch
            board={board}
            origin={showPlan ? game.board : undefined}
            kits={kits}
            theme={pitchTheme}
            view={view}
            numbers={numbers}
            planned={pbView ? pbView.mine : showPlan ? planned : []}
            opponentMoves={pbView?.theirs ?? (showPlan ? local?.hintMoves : undefined)}
            trail={trailStyle}
            podiums={podiums}
            selected={planning.selected && mySide ? { side: mySide, id: planning.selected.id } : null}
            selectedAct={planning.selected?.act}
            targets={planning.targets}
            targetAct={planning.selected?.act}
            interactive={canPlan}
            inspectable={canPlan}
            offBalance={offBalance}
            fouled={(s, id) => fouls.some((f) => f.side === s && f.players.includes(id))}
            popup={planning.popup}
            flashUndo={planning.flashUndo}
            animate={!!pbView?.animate}
            onPlayerTap={tapPlayer}
            onOpponentTap={planning.tapOpponent}
            onTargetTap={planning.tapTarget}
            onBackgroundTap={planning.tapBackground}
            onUndo={planning.undo}
            onPopupTap={(id) => planning.setDetail({ opponent: true, id })}
            overlay={pbView && numbers ? (ctx) => <TurnOverlay ctx={ctx} view={pbView} mine={side} numbers={numbers} goalText={goalText} /> : undefined}
            idPrefix="match"
        />
    ) : null;
    const cards = game && numbers && mySide ? (
        <PlayerCards
            board={game.board}
            side={mySide}
            numbers={numbers[mySide]}
            kit={kits[mySide]}
            planned={showPlan ? planned : []}
            selected={planning.selected}
            usable={planning.usable}
            holderId={holder && holder.side === mySide ? holder.id : undefined}
            desktop={desktop}
            onSelect={(id) => { if (canPlan) tapPlayer(id); }}
            onInfo={(id) => planning.setDetail({ opponent: false, id })}
        />
    ) : null;

    const strip = mode === 'replay' ? (
        <ReplayBar pb={pb} height={44} />
    ) : (
        <ActionStrip
            availability={canPlan ? planning.availability : null}
            current={planning.selected?.act}
            role={selRole}
            offBalance={selectedOff}
            saveLabel={!!game?.board.penalty && selRole === Role.Goalkeeper}
            height={44}
            onPick={onStripPick}
        />
    );

    const tipEl = tips.tip && mode === 'planning' ? (
        <FloatingTip key={tips.tip.id} id={tips.tip.id} text={tips.tip.text} onDone={() => tips.tip && doneTip(tips.tip.id)} onHideAll={() => setTipsOn(false)} />
    ) : null;
    const showStrip = mode === 'replay' || (active && !!mySide);
    const pitchBox = pitch ? <div style={{ position: 'relative' }}>{pitch}{tipEl}</div> : null;
    const bannerEl = local?.banner ? <div data-testid="local-banner">{local.banner}</div> : null;

    // ---- the status line: one message, highest first
    const summary = summaryTurn !== null && mode === 'planning' && numbers ? turnSummary(turns.find((t) => t.turn === summaryTurn), side, numbers) : null;
    const oppOutOfTime = waiting && secondsLeft === 0;
    const myTimeUp = active && !!mySide && secondsLeft === 0 && submission === GameSubmissionState.IDLE && !committedOf(side) && committedOf(oppSide);
    const nameOf = (s: Side) => (game ? (s === Side.Team1 ? game.team1.name : game.team2.name) : '');
    let status: { text: ReactNode; tone: StatusTone; onText?: () => void; onClose?: () => void } | null = null;
    if (statusError) status = { text: statusError, tone: 'error', onClose: () => setStatusError(null) };
    else if (mode === 'replay' && replaying) status = { text: <><b>{matchReplay ? 'Match replay' : 'Replay'}</b> · Turn {replaying.turn}{matchReplay ? ` of ${turns.length}` : ''}{pbView ? ` · ${pbView.stepLabel}` : ''}</>, tone: 'replay' };
    else if (mode === 'resolving') status = foulBanner?.kind === 'penalty' ? { text: `Penalty! ${nameOf(foulBanner.side)} lined up 3 players`, tone: 'warn' } : foulBanner?.kind === 'cancel' ? { text: 'Two teams lined up at the same time · both penalties cancel', tone: 'warn' } : null;
    else if (penaltyTurn && canPlan) status = { text: penaltyNote ?? 'Penalty kick', tone: 'warn' };
    else if (myTimeUp) status = { text: 'Time’s up: your opponent can claim a 3:0 win. Your move still counts until they do', tone: 'error' };
    else if (oppOutOfTime) status = { text: `${oppTeam?.name ?? 'Your opponent'} is out of time · claim the win or keep waiting`, tone: 'warn' };
    else if (planning.note) status = { text: planning.note, tone: 'neutral' };
    else if (selectedOff && canPlan) status = { text: 'Off balance · this player can’t tackle this turn', tone: 'error', onText: () => planning.selected && planning.setDetail({ opponent: false, id: planning.selected.id }) };
    else if (summary) status = { text: summary, tone: 'neutral', onText: () => { const n = summaryTurn; setSummaryTurn(null); openHistory(n); } };
    else if (waiting) status = { text: 'Locked in · your moves are sent', tone: 'neutral' };
    else if (penaltyTurn && active && game) status = { text: `Penalty kick for ${nameOf(penaltyShooter ?? Side.Team1)}`, tone: 'warn' };
    else if (active && mySide && !local && sessionTeam && Number(sessionTeam.games) < LEARN_CARD_GAMES && !learnClosed && mode === 'planning') status = { text: <>New here? <b>Learn how to play</b> →</>, tone: 'neutral', onText: () => window.open(nextLessonHref(), '_blank', 'noopener'), onClose: () => { closeLearnPrompt(); setLearnClosed(true); } };
    else if (active && !mySide && game) status = { text: `${game.team1.name} is ${game.committed1 ? 'ready' : 'thinking'}, ${game.team2.name} is ${game.committed2 ? 'ready' : 'thinking'}`, tone: 'live' };
    const lastChip: TurnChip | null = lastTurn ? { turn: lastTurn.turn, dots: contestsOf(lastTurn).map((c) => c.winner === side) } : null;
    const replayIdx = replaying ? turns.findIndex((t) => t.turn === replaying.turn) : -1;
    const statusEl = (
        <StatusLine
            text={status?.text}
            tone={status?.tone}
            onText={status?.onText}
            onClose={status?.onClose}
            chip={lastChip}
            onChip={() => lastChip && openHistory(lastChip.turn)}
            step={mode === 'replay' && replayIdx >= 0 ? {
                turn: replaying!.turn,
                of: turns.length,
                onPrev: replayIdx > 0 ? () => startReplay(turns[replayIdx - 1]) : undefined,
                onNext: replayIdx < turns.length - 1 ? () => startReplay(turns[replayIdx + 1]) : undefined,
            } : undefined}
        />
    );

    const primary = (label: string, testId: string, onClick: () => void, enabled = true, white = true, fill?: string) => (
        <button
            type="button"
            data-testid={testId}
            onClick={onClick}
            disabled={!enabled}
            style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 12, border: 0, background: enabled && fill ? fill : enabled && white ? '#fff' : '#3a3a3a', color: enabled && fill ? '#fff' : enabled && white ? '#111' : '#9a9aa3', font: '700 15px var(--mf)', padding: '0 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
            {label}
        </button>
    );
    const readyBtn = mode === 'resolving'
        ? primary(`Playing turn ${live?.turn ?? ''}…`, 'playing', () => {}, false)
        : mode === 'replay'
            ? (active ? primary('Exit replay', 'replay-exit', exitReplay) : primary('Back to result', 'replay-exit', () => { exitReplay(); setResultOpen(true); }))
            : oppOutOfTime
                // the opponent missed the deadline: the button opens the claim sheet (or keep waiting)
                ? primary(claiming ? 'Claiming…' : 'Claim win', 'claim-win', () => setClaimOpen(true), !claiming, true, '#ef4444')
                : primary(!signedIn ? 'Sign in to play' : readyLabel, 'ready', signedIn ? handleReady : () => openSignIn(), !signedIn || canReady);
    const bottomRow = (
        <div style={{ position: 'relative', height: desktop ? 52 : 46, flex: 'none', boxSizing: 'border-box', padding: '1px 0', display: 'flex', gap: 6, alignItems: 'center' }}>
            <button type="button" data-testid="style-button" aria-label="Style" aria-expanded={styleOpen} onClick={() => setStyleOpen((o) => !o)} className="mp-btn" style={{ flex: 'none', width: 44, height: 44 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
            </button>
            <button type="button" data-testid="history-button" aria-label="History of turns" aria-expanded={historyOpen} disabled={mode === 'resolving'} onClick={() => (historyOpen ? setHistoryOpen(false) : openHistory(null))} className="mp-btn" style={{ position: 'relative', flex: 'none', width: 44, height: 44, display: desktop ? 'none' : 'flex', opacity: mode === 'resolving' ? 0.5 : 1 }}>
                {unseen > 0 && mode === 'planning' && <span data-testid="history-badge" aria-hidden="true" style={{ position: 'absolute', top: -4, right: -4, minWidth: 14, height: 14, borderRadius: 7, background: '#0052ff', border: '2px solid #111', animation: 'mp-badgepulse 1.2s ease-in-out 4' }} />}
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
            </button>
            <button type="button" data-testid="help-button" aria-label="How to play" onClick={() => setShowTips(true)} className="mp-btn" style={{ flex: 'none', width: 44, height: 44 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17v.1" /></svg>
            </button>
            {mode !== 'planning' || (active && mySide) || (!signedIn && active) ? readyBtn : local ? (
                <Link href={local.exit.href} data-testid="local-exit" style={{ flex: 1, height: 44, borderRadius: 12, border: '1px solid #3a3a42', color: '#e4e4ea', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '700 15px var(--mf)', textDecoration: 'none' }}>{local.exit.label}</Link>
            ) : (
                <>
                {!active && turns.length > 0 && primary('▶ Replay match', 'replay-match', startMatchReplay)}
                <Link href="/play/" data-testid="play-own" style={{ flex: 1, height: 44, borderRadius: 12, border: '1px solid #3a3a42', color: '#e4e4ea', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '700 15px var(--mf)', textDecoration: 'none' }}>{mySide ? 'Play again' : 'Play your own match'}</Link>
                </>
            )}
            {styleOpen && (
                <StyleMenu
                    theme={pitchTheme}
                    onTheme={setPitchTheme}
                    trail={trailStyle}
                    onTrail={setTrailStyle}
                    podiums={podiums}
                    onPodiums={setPodiums}
                    soundOff={soundOff}
                    onSound={toggleSound}
                    tipsOn={tipsOn}
                    onTips={setTipsOn}
                    style={desktop ? { left: 0, bottom: 54 } : { left: 0, bottom: 50 }}
                />
            )}
        </div>
    );

    const historyList = numbers ? (
        <HistoryList
            turns={turns}
            mine={side}
            numbers={numbers}
            expanded={expandedTurn}
            onToggle={(n) => setExpandedTurn((e) => (e === n ? null : n))}
            onReplay={startReplay}
            replaying={replaying?.turn ?? null}
            disabled={mode === 'resolving'}
        />
    ) : null;

    const giveUp = active && mySide && !local?.hideGiveUp ? (
        <button type="button" data-testid="give-up" onClick={handleSurrender} style={{ border: 0, background: 'transparent', color: '#8d8d99', font: '500 12px var(--mf)', textDecoration: 'underline', padding: 8 }}>{local ? 'End practice' : 'Give up'}</button>
    ) : null;

    const sheet = detail && game && detailSide !== undefined && numbers ? (
        <DetailSheet
            open
            opponent={detail.opponent}
            number={numbers[detailSide][detail.id]}
            role={toKitRole(roleOf(game.board, detailSide, detail.id))}
            hasBall={holder?.side === detailSide && holder.id === detail.id}
            off={isOffBalance(game.board, detailSide, detail.id)}
            onClose={() => planning.setDetail(null)}
            onSelect={!detail.opponent && canPlan ? () => { planning.setDetail(null); planning.pick(detail.id); } : undefined}
        />
    ) : null;

    const headerEl = game ? (
        <GameHeader
            left={headerTeam(side, myStatus)}
            right={headerTeam(oppSide, oppStatus)}
            turnText={turnText}
            seconds={secondsLeft}
            fraction={secondsLeft / turnLength}
            showClock={clockVisible}
            desktop={desktop}
        />
    ) : null;

    return (
        <div className="match-page" data-testid="match-page" data-mode={mode} data-layout={desktop ? 'desktop' : 'phone'}>
            {isLoading && <LoadingModal gameIdText={gameIdText} />}
            {error && !game && !isLoading && <ErrorModal error={error} gameIdText={gameIdText} onRetry={() => fetchGameData()} />}

            {game && board && numbers && (
                <>
                    {!active && !local && (
                        <div style={{ padding: '6px 12px' }}>
                            <Link href="/" style={{ color: '#93b4ff', font: '500 13px var(--mf)', textDecoration: 'underline' }}>← Back to Main</Link>
                        </div>
                    )}
                    <GameTipsModal isOpen={showTips} onClose={() => setShowTips(false)} isConnected={isConnected} mySide={mySide} />

                    {desktop ? (
                        <div style={{ display: 'flex', flexDirection: 'column', height: active ? '100vh' : undefined, minHeight: 700 }}>
                            {headerEl}
                            <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
                                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '8px 16px' }}>
                                    <div style={{ width: 'min(100%, 936px)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                        <div style={{ height: 28, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                            <div style={{ display: 'flex', gap: 14, alignItems: 'center', font: '500 12px/1 var(--mf)', color: '#c8c8d1' }}>
                                                {ACT_ORDER.map((a) => (
                                                    <span key={a} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                        <span style={{ width: 10, height: 10, borderRadius: '50%', background: ACT_COLOR[a] }} />{ACT_NAME[a]}
                                                    </span>
                                                ))}
                                            </div>
                                            {mySide && (
                                            <div data-testid="key-hints" style={{ display: 'flex', gap: 12, alignItems: 'center', font: '500 11px/1 var(--mf)', color: '#8d8d99' }}>
                                                {[['1-6', 'Select'], ['R T P S', 'Action'], ['Space', 'Cycle'], ['Enter', 'Ready'], ['Esc', 'Deselect']].map(([k, t]) => (
                                                    <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                                        <kbd style={{ minWidth: 16, padding: '2px 5px', boxSizing: 'border-box', borderRadius: 5, border: '1px solid #3a3a3a', background: '#1e1e1e', color: '#c8c8d1', font: '700 10px/1.2 var(--mf)', textAlign: 'center' }}>{k}</kbd>{t}
                                                    </span>
                                                ))}
                                            </div>
                                            )}
                                        </div>
                                        {bannerEl}
                                        {pitchBox}
                                        {cards && <div style={{ marginTop: 4, opacity: mode === 'resolving' ? 0.55 : 1 }}>{cards}</div>}
                                    </div>
                                </div>
                                <div style={{ width: 352, flex: 'none', boxSizing: 'border-box', borderLeft: '1px solid #2e2e2e', background: '#111', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                                    <div style={{ margin: '12px 16px 0', padding: '12px 14px', borderRadius: 12, background: '#171717', border: '1px solid #2e2e2e', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', font: '600 13px var(--mf)' }}><span>{local ? local.label : `Game #${gameIdText}`}</span><span style={{ color: '#c8c8d1' }}>{turnText}</span></div>
                                        <div style={{ font: '500 12px/1.4 var(--mf)', color: '#c8c8d1' }}>
                                            {game.team1.name}: {game.committed1 ? 'ready' : 'thinking'} · {game.team2.name}: {game.committed2 ? 'ready' : 'thinking'}
                                            {lastTurn && lastTurn.clashes.length > 0 && <><br />Last turn: {lastTurn.clashes.length} contest{lastTurn.clashes.length === 1 ? '' : 's'}</>}
                                        </div>
                                    </div>
                                    <div data-testid="history-panel" style={{ flex: 1, minHeight: 0, margin: '12px 16px 0', display: 'flex', flexDirection: 'column' }}>
                                        <div style={{ flex: 'none', font: '700 14px var(--mf)', padding: '0 2px 8px' }}>History</div>
                                        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{historyList}</div>
                                    </div>
                                    <div style={{ flex: 'none', padding: '8px 16px 12px', display: 'flex', flexDirection: 'column' }}>
                                        {showStrip && <div style={{ height: 48, boxSizing: 'border-box', padding: '1px 0', opacity: mode === 'resolving' ? 0.55 : 1 }}>{strip}</div>}
                                        <div style={{ marginTop: showStrip ? 6 : 0 }}>{statusEl}</div>
                                        <div style={{ marginTop: 4 }}>{bottomRow}</div>
                                        <div style={{ textAlign: 'center' }}>{giveUp}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', flexDirection: 'column' }}>
                            {headerEl}
                            {bannerEl && <div style={{ padding: '6px 6px 0' }}>{bannerEl}</div>}
                            <div style={{ padding: '6px 6px 0' }}>{pitchBox}</div>
                            {cards && <div style={{ padding: '8px 12px 0', opacity: mode === 'resolving' ? 0.55 : 1 }}>{cards}</div>}
                            <div style={{ padding: '0 12px' }}>
                                {showStrip && <div style={{ height: 48, boxSizing: 'border-box', padding: '1px 0', marginTop: cards ? 2 : 8, opacity: mode === 'resolving' ? 0.55 : 1 }}>{strip}</div>}
                                <div style={{ marginTop: showStrip ? 8 : 4 }}>{statusEl}</div>
                                <div style={{ marginTop: 4 }}>{bottomRow}</div>
                                <div style={{ textAlign: 'center' }}>{giveUp}</div>
                            </div>
                        </div>
                    )}
                    {sheet}
                    {!desktop && historyOpen && <HistorySheet onClose={() => setHistoryOpen(false)}>{historyList}</HistorySheet>}
                </>
            )}

            {claimOpen && game && (
                <ClaimSheet opponent={oppTeam?.name ?? 'Your opponent'} turn={normalTurns + 1} claiming={claiming} onCancel={() => setClaimOpen(false)} onConfirm={() => { void handleClaimTimeout(); }} />
            )}

            {resultOpen && !live && game && local?.renderResult && local.renderResult(game, () => setResultOpen(false))}
            {resultOpen && !live && game && !local?.renderResult && (
                <ResultModal
                    game={game}
                    mySide={mySide}
                    gameIdText={gameIdText}
                    kitColors={{ [Side.Team1]: kits[Side.Team1].shirt, [Side.Team2]: kits[Side.Team2].shirt } as Record<Side, string>}
                    onClose={() => setResultOpen(false)}
                    onViewFinal={() => { setResultOpen(false); exitReplay(); }}
                />
            )}
        </div>
    );
}
