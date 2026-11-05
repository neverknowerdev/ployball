'use client';

// The match page: polls the game, plans our turn with the pitch UI and commits it.
// Layout: phone (vertical pitch, controls underneath) and desktop (horizontal
// pitch, cards under it, strip + history in the right panel). The pitch itself is
// MatchPitch, which draws any board; `mode` says what drives it (planning now; the
// resolution and replay layers drive it with frames).

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import './game.css';
import './match.css';
import {
    api, errorText, nsToMs, ok,
    GameStatus, Side,
    type Board, type GameView, type Move, type TurnView,
} from '@/lib/backend';
import { ballHolder, isOffBalance, loadEngine, newGameBoardFor, previewBoard, replayTurn, roleOf } from '@/lib/engine';
import { useSession } from '@/app/session';
import { isMuted, playSound, setMuted } from '@/lib/sounds';
import { eventsOf, type PlayedTurn } from '@/lib/turns';
import GameTipsModal from './GameTipsModal';
import { useAuthFlow } from '@/app/components/AuthFlow';
import { DEFAULT_TEAM_COLOR, resolveKits, Role, teamColorHex } from '@/lib/kits';
import { usePitchTheme } from '@/lib/pitchTheme';
import { ACT_COLOR, ACT_NAME, ACT_ORDER, rolesOf, shirtNumbers, toKitRole, type Act, type View } from '@/lib/match';
import { dismissStripTipForever, takeStripTip, usePodiums, useTrailStyle } from '@/lib/matchPrefs';
import { useMedia } from '@/lib/useMedia';
import { MatchPitch } from './MatchPitch';
import { GameHeader, type HeaderTeam } from './GameHeader';
import { ActionStrip, DetailSheet, OffBalanceLine, PlayerCards, StyleMenu, TipLine } from './PlanningUi';
import { HistoryList, HistorySheet } from './HistoryUi';
import { ReplayBar, TurnOverlay, TurnToast } from './TurnUi';
import { useTurnPlayback } from './useTurnPlayback';
import { usePlanning } from './usePlanning';
import { pickTip } from './tips';
import { ErrorModal, LoadingModal, ResultModal } from './GameModals';

// Game submission state enum
enum GameSubmissionState {
    IDLE = 'idle',
    COMMITTING = 'committing',
    WAITING_FOR_OPPONENT = 'waiting_for_opponent',
}

const POLL_MS = 1500;

export default function GamePage() {
    const params = useSearchParams();
    const gameIdText = params.get('id') ?? '';
    const gameId = /^\d+$/.test(gameIdText) ? BigInt(gameIdText) : null;

    const { isConnected: walletConnected, session, ensureSignedIn } = useSession();
    // Signed in with email, or a wallet is connected (it signs in on first move).
    const isConnected = walletConnected || Boolean(session);
    const { openSignIn } = useAuthFlow();
    const [game, setGame] = useState<GameView | null>(null);
    const [turns, setTurns] = useState<PlayedTurn[]>([]);
    // Playing the turn that just resolved (live) or a past turn (replay).
    const [live, setLive] = useState<PlayedTurn | null>(null);
    const [replaying, setReplaying] = useState<PlayedTurn | null>(null);
    // The turn whose result toast is up, and the History turn that is open.
    const [toastTurn, setToastTurn] = useState<number | null>(null);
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
            const g = await api().get_game(gameId);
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
                const page = await api().get_turns(gameId, from + fetched.length + 1, Math.min(50, remaining));
                if (page.length === 0) break;
                fetched.push(...page.filter((t) => t.turn <= g.turns_played));
            }
            if (generation !== pollGeneration.current) return;
            // Replay in order: each turn starts from the board the previous one ended on.
            let board = fullLoad ? newGameBoardFor(g.formation1, g.formation2) : replayBoard.current!;
            const played: PlayedTurn[] = fetched.map((t) => {
                const start = board;
                const r = replayTurn(board, t.team1_moves, t.team2_moves, t.clashes, g.formation1, g.formation2);
                board = r.board;
                return {
                    turn: t.turn, start, frames: r.frames, clashes: r.clashes, goal: r.goal ?? undefined,
                    moves: { [Side.Team1]: t.team1_moves, [Side.Team2]: t.team2_moves } as Record<Side, Move[]>,
                    foul: r.foul ?? undefined, foulPlayers: r.foul_players, wasPenalty: r.was_penalty,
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
    }, [gameId, enqueueLive]);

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
        setTurns([]);
        setToastTurn(null);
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
        if (liveNow.current !== t) return; // the end of a replay
        if (liveQueue.current.length) { startNextLive(); return; }
        liveNow.current = null;
        setLive(null);
        setToastTurn(t.turn);
        setUnseen(1);
    }, [startNextLive]);
    const pb = useTurnPlayback(live ?? replaying, side, onPlaybackEnd);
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

    // Tips the viewer has hidden, for this match.
    const [hiddenTips, setHiddenTips] = useState<ReadonlySet<string>>(new Set());
    const tipKey = `ployball.tips.${gameIdText}`;
    useEffect(() => {
        try {
            const saved = JSON.parse(sessionStorage.getItem(tipKey) ?? '[]');
            if (Array.isArray(saved)) setHiddenTips(new Set(saved.filter((x) => typeof x === 'string')));
        } catch {
            setHiddenTips(new Set());
        }
    }, [tipKey]);
    const hideTip = (id: string) => {
        const next = new Set(hiddenTips).add(id);
        setHiddenTips(next);
        try {
            sessionStorage.setItem(tipKey, JSON.stringify([...next]));
        } catch {
            // lasts until reload
        }
    };

    const [stripToast, setStripToast] = useState(false);
    const stripTipShown = useRef(false);
    const onStripPick = (act: Act) => {
        if (!stripTipShown.current && takeStripTip(false)) {
            stripTipShown.current = true;
            setStripToast(true);
        }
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

    const tip = game && mySide && canPlan && numbers
        ? pickTip({ board: game.board, side: mySide, numbers, planned, selected: planning.selected, usable: planning.usable, undoneByTap: planning.undoneByTap, dismissed: hiddenTips })
        : null;

    const handleReady = async () => {
        if (!game || !canPlan) return;
        // a penalty takes exactly one move from each side; normal turns may send none
        if (penaltyTurn && planned.length !== 1) { toast.info(penaltyNote ?? 'Plan your penalty move first.'); return; }
        setSubmission(GameSubmissionState.COMMITTING);
        try {
            await ensureSignedIn();
            const turn = game.turns_played + 1;
            const r = ok(await api().commit_moves(game.id, turn, planned));
            playSound('move');
            planning.clear();
            // A poll may have loaded this turn's result while the call was in
            // flight; then the turn is over and there is nothing to wait for.
            if (turnsSeen.current < turn) {
                setSubmission(r.resolved ? GameSubmissionState.IDLE : GameSubmissionState.WAITING_FOR_OPPONENT);
            }
            await fetchGameData();
        } catch (err) {
            toast.error(`Failed to commit move: ${errorText(err)}`);
            setSubmission(GameSubmissionState.IDLE);
        }
    };
    handleReadyRef.current = handleReady;

    const [claiming, setClaiming] = useState(false);
    const handleClaimTimeout = async () => {
        if (!game) return;
        setClaiming(true);
        try {
            await ensureSignedIn();
            ok(await api().claim_timeout_win(game.id));
            await fetchGameData();
        } catch (err) {
            toast.error(errorText(err));
        } finally {
            setClaiming(false);
        }
    };

    const handleSurrender = async () => {
        if (!game || !confirm('Give up this game? It counts as a 0:3 loss.')) return;
        try {
            await ensureSignedIn();
            ok(await api().surrender(game.id));
            await fetchGameData();
        } catch (err) {
            toast.error(errorText(err));
        }
    };

    // ---- history and replay
    const startReplay = (t: PlayedTurn) => {
        if (live) return;
        planning.clear();
        planning.setDetail(null);
        setToastTurn(null);
        setHistoryOpen(false);
        setReplaying(t);
    };
    const exitReplay = () => setReplaying(null);
    const openHistory = (turn: number | null) => {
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
    const readyLabel = waiting ? 'Waiting for opponent…' : committing ? 'Sending…' : penaltyTurn ? (penaltyReady ? 'Ready' : 'Plan your penalty move') : `Ready · ${nPlanned} planned · others stay`;
    const canReady = canPlan && !!session && penaltyReady;
    const clockVisible = !!active;
    const turnText = !game ? '' : !active ? statusText(game.status).toLowerCase().replace(/_/g, ' ') : penaltyTurn ? 'Penalty' : `Turn ${normalTurns + 1} / ${game.max_turns}`;

    // ---- pieces shared by both layouts
    const foulMark = pbView?.foul;
    const playedNow = live ?? replaying;
    const goalText = playedNow && numbers && playedNow.goal !== undefined ? (eventsOf(playedNow, side, numbers).find((e) => e.kind === 'goal')?.text.replace(/^GOAL! /, '') ?? '') : '';
    const lastTurn = turns.length ? turns[turns.length - 1] : undefined;
    const toastEvents = toastTurn !== null && numbers ? eventsOf(turns.find((t) => t.turn === toastTurn) ?? lastTurn!, side, numbers) : [];
    const closeToast = useCallback(() => setToastTurn(null), []);
    const pitch = game && board && numbers ? (
        <MatchPitch
            board={board}
            origin={showPlan ? game.board : undefined}
            kits={kits}
            theme={pitchTheme}
            view={view}
            numbers={numbers}
            planned={pbView ? pbView.mine : showPlan ? planned : []}
            opponentMoves={pbView?.theirs}
            trail={trailStyle}
            podiums={podiums}
            selected={planning.selected && mySide ? { side: mySide, id: planning.selected.id } : null}
            selectedAct={planning.selected?.act}
            targets={planning.targets}
            targetAct={planning.selected?.act}
            interactive={canPlan}
            inspectable={canPlan}
            offBalance={offBalance}
            fouled={(s, id) => foulMark?.side === s && foulMark.players.includes(id)}
            popup={planning.popup}
            flashUndo={planning.flashUndo}
            animate={!!pbView?.animate}
            onPlayerTap={planning.tapPlayer}
            onOpponentTap={planning.tapOpponent}
            onTargetTap={planning.tapTarget}
            onBackgroundTap={() => {
                if (!canPlan && active && !mySide) toast.info(session ? 'You are watching this game.' : 'Sign in to play.');
                planning.tapBackground();
            }}
            onUndo={planning.undo}
            onPopupTap={(id) => planning.setDetail({ opponent: true, id })}
            overlay={pbView && numbers ? (ctx) => <TurnOverlay ctx={ctx} view={pbView} mine={side} numbers={numbers} goalText={goalText} /> : undefined}
            idPrefix="match"
        />
    ) : null;
    const toastEl = toastTurn !== null && toastEvents.length > 0 && mode === 'planning' ? (
        <TurnToast
            events={toastEvents}
            onClose={closeToast}
            onReplay={() => { const t = turns.find((x) => x.turn === toastTurn); if (t) startReplay(t); }}
            onDetails={() => { const n = toastTurn; setToastTurn(null); openHistory(n); }}
        />
    ) : null;

    const cards = game && numbers && mySide ? (
        <PlayerCards
            board={game.board}
            side={mySide}
            numbers={numbers[mySide]}
            planned={showPlan ? planned : []}
            selected={planning.selected}
            usable={planning.usable}
            holderId={holder && holder.side === mySide ? holder.id : undefined}
            desktop={desktop}
            onSelect={(id) => { if (canPlan) planning.tapPlayer(id); }}
            onInfo={(id) => planning.setDetail({ opponent: false, id })}
        />
    ) : null;

    const strip = mode === 'replay' ? (
        <ReplayBar pb={pb} height={desktop ? 44 : 36} />
    ) : (
        <ActionStrip
            availability={canPlan ? planning.availability : null}
            current={planning.selected?.act}
            role={selRole}
            offBalance={selectedOff}
            saveLabel={!!game?.board.penalty && selRole === Role.Goalkeeper}
            height={desktop ? 44 : 36}
            onPick={onStripPick}
        />
    );

    // Tips go where they are about: action tips (tap again to switch, why an
    // action is off) in a fixed slot above the action buttons; the rest
    // (where to start, undo, waiting, resolving) at the bottom of the pitch.
    const ACTION_TIPS = ['cycle', 'only'];
    const actionTip = canPlan ? (planning.note || (tip && ACTION_TIPS.includes(tip.id) ? tip.text : null)) : null;
    const fieldTip = canPlan
        ? (!planning.note && tip && !ACTION_TIPS.includes(tip.id) ? tip.text : null)
        : mode === 'resolving' ? 'Resolving the turn. Tap Skip to jump to the result.' : null;
    const actionTipEl = <TipLine text={actionTip} id={planning.note ? 'note' : tip?.id} onHide={() => tip && hideTip(tip.id)} />;
    const fieldTipLine = waiting ? (
        <div data-testid="waiting-card" className="mp-pill" style={{ height: 'auto', minHeight: 40, padding: '6px 6px 6px 12px', gap: 10, background: secondsLeft > 0 ? undefined : 'rgba(127,29,29,0.92)', borderColor: secondsLeft > 0 ? undefined : '#b91c1c' }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, flex: 'none', borderRadius: 4, background: secondsLeft > 0 ? '#22c55e' : '#f87171', animation: secondsLeft > 0 ? 'mp-badgepulse 1.2s ease-in-out infinite' : undefined }} />
            <span style={{ flex: 1, minWidth: 0, font: '500 12px/1.3 var(--mf)', color: '#e4e4ea' }}>
                {secondsLeft > 0 ? (
                    <><b style={{ color: '#fff' }}>Moves locked in.</b> Waiting for {oppTeam?.name ?? 'the opponent'}…</>
                ) : (
                    <><b style={{ color: '#fff' }}>{oppTeam?.name ?? 'The opponent'} is out of time.</b> Claim the win or keep waiting.</>
                )}
            </span>
            {secondsLeft > 0 ? (
                <span style={{ flex: 'none', font: '700 13px var(--mf)', color: secondsLeft <= 10 ? '#fca5a5' : '#fff', fontVariantNumeric: 'tabular-nums', paddingRight: 6 }}>{secondsLeft}s</span>
            ) : (
                <button type="button" data-testid="claim-win" onClick={handleClaimTimeout} disabled={claiming} style={{ flex: 'none', height: 30, padding: '0 12px', borderRadius: 8, border: 0, background: '#fff', color: '#7f1d1d', font: '700 12px var(--mf)' }}>{claiming ? 'Claiming…' : 'Claim win'}</button>
            )}
        </div>
    ) : fieldTip ? (
        <TipLine text={fieldTip} id={tip?.id} onHide={() => tip && hideTip(tip.id)} />
    ) : null;
    const fieldTipEl = fieldTipLine && !toastEl ? (
        <div data-testid="field-tip" style={{ position: 'absolute', zIndex: 12, left: 8, right: 8, bottom: 6, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
            <div style={{ width: 'min(560px, 100%)', pointerEvents: 'auto', borderRadius: 10, background: 'rgba(17,17,17,0.82)', backdropFilter: 'blur(4px)' }}>{fieldTipLine}</div>
        </div>
    ) : null;
    const pitchBox = pitch ? <div style={{ position: 'relative' }}>{pitch}{toastEl}{fieldTipEl}</div> : null;

    const stripToastEl = stripToast ? (
        <div className="mp-pill" role="status" data-testid="strip-toast" style={{ margin: '0 0 4px' }}>
            <span style={{ flex: 1, font: '500 12px/1.25 var(--mf)', color: '#fff' }}>Faster: tap the player again to switch action</span>
            <button type="button" onClick={() => { dismissStripTipForever(); setStripToast(false); }} style={{ height: 28, padding: '0 8px', border: 0, background: 'transparent', color: '#93b4ff', font: '600 13px var(--mf)' }}>Got it</button>
            <button type="button" aria-label="Dismiss tip" onClick={() => setStripToast(false)} style={{ width: 40, height: 28, padding: 0, border: 0, background: 'transparent', color: '#fff' }}>×</button>
        </div>
    ) : null;

    const primary = (label: string, testId: string, onClick: () => void, enabled = true, white = true) => (
        <button
            type="button"
            data-testid={testId}
            onClick={onClick}
            disabled={!enabled}
            style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 12, border: 0, background: enabled && white ? '#fff' : '#3a3a3a', color: enabled && white ? '#111' : '#9a9aa3', font: '700 15px var(--mf)', padding: '0 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
            {label}
        </button>
    );
    const readyBtn = mode === 'resolving'
        ? primary('Skip', 'skip', () => pb.skip())
        : mode === 'replay'
            ? primary('Exit replay', 'replay-exit', exitReplay)
            : primary(!session ? 'Sign in to play' : readyLabel, 'ready', session ? handleReady : () => openSignIn(), !session || canReady);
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
            {mode !== 'planning' || (active && mySide) || !session ? readyBtn : <div style={{ flex: 1, font: '500 13px var(--mf)', color: '#c8c8d1', textAlign: 'center' }}>{active ? 'You are watching this game.' : ''}</div>}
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

    const banners = (
        <>
            {foulMark && game && (
                <div style={{ margin: '4px 12px', borderRadius: 8, padding: '6px 10px', textAlign: 'center', background: 'rgba(239,68,68,0.18)', color: '#fecaca', font: '600 12px var(--mf)' }}>
                    Penalty! {foulMark.side === Side.Team1 ? game.team1.name : game.team2.name} lined up 3 players.
                </div>
            )}
            {!foulMark && penaltyTurn && game && (
                <div data-testid="penalty-note" style={{ margin: '4px 12px', borderRadius: 8, padding: '6px 10px', textAlign: 'center', background: 'rgba(249,115,22,0.18)', color: '#fed7aa', font: '600 12px var(--mf)' }}>
                    {penaltyNote ?? `Penalty kick for ${penaltyShooter === Side.Team1 ? game.team1.name : game.team2.name}.`}
                </div>
            )}
            {mode === 'replay' && replaying && (
                <div data-testid="replay-banner" style={{ margin: '4px 12px', borderRadius: 8, padding: '6px 10px', textAlign: 'center', background: 'rgba(250,204,21,0.15)', color: '#fde68a', font: '600 12px var(--mf)' }}>
                    Replay · Turn {replaying.turn}{pbView ? ` · ${pbView.stepLabel}` : ''}
                </div>
            )}
            {active && mySide && secondsLeft === 0 && submission === GameSubmissionState.IDLE && (mySide === Side.Team1 ? !game?.committed1 && game?.committed2 : !game?.committed2 && game?.committed1) && (
                <div style={{ margin: '4px 12px', borderRadius: 8, padding: '6px 10px', textAlign: 'center', background: 'rgba(239,68,68,0.18)', color: '#fecaca', font: '600 12px var(--mf)' }}>
                    Time&apos;s up. Your opponent can claim a 3:0 win. Your move still counts until they do.
                </div>
            )}
        </>
    );

    const giveUp = active && mySide ? (
        <button type="button" data-testid="give-up" onClick={handleSurrender} style={{ border: 0, background: 'transparent', color: '#8d8d99', font: '500 12px var(--mf)', textDecoration: 'underline', padding: 8 }}>Give up</button>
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
                    {!active && (
                        <div style={{ padding: '6px 12px' }}>
                            <Link href="/" style={{ color: '#93b4ff', font: '500 13px var(--mf)', textDecoration: 'underline' }}>← Back to Main</Link>
                        </div>
                    )}
                    <GameTipsModal isOpen={showTips} onClose={() => setShowTips(false)} isConnected={isConnected} mySide={mySide} />

                    {desktop ? (
                        <div style={{ display: 'flex', flexDirection: 'column', height: active ? '100vh' : undefined, minHeight: 700 }}>
                            {headerEl}
                            {banners}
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
                                            <div data-testid="key-hints" style={{ display: 'flex', gap: 12, alignItems: 'center', font: '500 11px/1 var(--mf)', color: '#8d8d99' }}>
                                                {[['1-6', 'Select'], ['R T P S', 'Action'], ['Space', 'Cycle'], ['Enter', 'Ready'], ['Esc', 'Deselect']].map(([k, t]) => (
                                                    <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                                        <kbd style={{ minWidth: 16, padding: '2px 5px', boxSizing: 'border-box', borderRadius: 5, border: '1px solid #3a3a3a', background: '#1e1e1e', color: '#c8c8d1', font: '700 10px/1.2 var(--mf)', textAlign: 'center' }}>{k}</kbd>{t}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                        {pitchBox}
                                        {cards && (
                                            <>
                                                <div style={{ height: 24, flex: 'none', display: 'flex', alignItems: 'center', font: '600 11px/1 var(--mf)', color: '#c8c8d1', letterSpacing: '0.04em' }}>PLAYERS · {nPlanned} PLANNED</div>
                                                {cards}
                                            </>
                                        )}
                                    </div>
                                </div>
                                <div style={{ width: 352, flex: 'none', boxSizing: 'border-box', borderLeft: '1px solid #2e2e2e', background: '#111', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                                    <div style={{ margin: '12px 16px 0', padding: '12px 14px', borderRadius: 12, background: '#171717', border: '1px solid #2e2e2e', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', font: '600 13px var(--mf)' }}><span>Game #{gameIdText}</span><span style={{ color: '#c8c8d1' }}>{turnText}</span></div>
                                        <div style={{ font: '500 12px/1.4 var(--mf)', color: '#c8c8d1' }}>
                                            {game.team1.name}: {game.committed1 ? 'ready' : 'thinking'} · {game.team2.name}: {game.committed2 ? 'ready' : 'thinking'}
                                            {lastTurn && lastTurn.clashes.length > 0 && <><br />Last turn: {lastTurn.clashes.length} contest{lastTurn.clashes.length === 1 ? '' : 's'}</>}
                                        </div>
                                    </div>
                                    <div data-testid="history-panel" style={{ flex: 1, minHeight: 0, margin: '12px 16px 0', display: 'flex', flexDirection: 'column' }}>
                                        <div style={{ flex: 'none', font: '700 14px var(--mf)', padding: '0 2px 8px' }}>History</div>
                                        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{historyList}</div>
                                    </div>
                                    <div style={{ flex: 'none', padding: '8px 16px 12px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                                        {stripToastEl}
                                        {actionTipEl}
                                        <div style={{ height: 48, boxSizing: 'border-box', padding: '1px 0' }}>{strip}</div>
                                        <OffBalanceLine show={selectedOff && canPlan} onOpen={() => planning.selected && planning.setDetail({ opponent: false, id: planning.selected.id })} />
                                        {bottomRow}
                                        <div style={{ textAlign: 'center' }}>{giveUp}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', flexDirection: 'column' }}>
                            {headerEl}
                            {banners}
                            <div style={{ padding: '6px 6px 0' }}>{pitchBox}</div>
                            {cards && (
                                <>
                                    <div style={{ height: 16, flex: 'none', boxSizing: 'border-box', padding: '0 12px', margin: '6px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', font: '600 11px/1 var(--mf)', color: '#c8c8d1', letterSpacing: '0.04em' }}>
                                        <span>PLAYERS · {nPlanned} PLANNED</span>
                                    </div>
                                    <div style={{ padding: '6px 12px 0' }}>{cards}</div>
                                </>
                            )}
                            <div style={{ padding: '0 12px' }}>
                                {stripToastEl}
                                {actionTipEl}
                                <div style={{ height: 40, boxSizing: 'border-box', padding: '1px 0' }}>{strip}</div>
                                <OffBalanceLine show={selectedOff && canPlan} onOpen={() => planning.selected && planning.setDetail({ opponent: false, id: planning.selected.id })} />
                                {bottomRow}
                                <div style={{ textAlign: 'center' }}>{giveUp}</div>
                            </div>
                        </div>
                    )}
                    {sheet}
                    {!desktop && historyOpen && <HistorySheet onClose={() => setHistoryOpen(false)}>{historyList}</HistorySheet>}
                </>
            )}

            <ToastContainer position="top-right" autoClose={5000} hideProgressBar={false} newestOnTop={false} closeOnClick rtl={false} pauseOnFocusLoss draggable pauseOnHover theme="dark" />

            {resultOpen && !live && game && (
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
