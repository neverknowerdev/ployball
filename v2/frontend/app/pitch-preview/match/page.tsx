'use client';

// Dev preview of the match page UI without a game or canister: the real pitch,
// cards, strip and planning logic on fake boards. `?scene=` picks a board
// (kickoff, near, off, duel, here, clash), `?plan=1` pre-plans two moves, `?pick=` selects a
// player (`id:act`), `?opp=N` opens an opponent popup, `?side=2` plays team 2.
// `?scene=resolve` plays fake resolved turns through the real playback, clash card,
// status line and History components: `?play=1..5` plays that turn live (1 duel, 2 shot
// intercepted for a goal, 3 quiet, 4 duel without a recorded roll, 5 both teams lined up), `?replay=N`
// starts that turn's replay, `?hist=N` opens History (phone sheet) on turn N.

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import '@/app/game/game.css';
import '@/app/game/match.css';
import { GameStatus, MoveType, Side, type Board, type GameView, type Move } from '@/lib/backend';
import { ballHolder, isOffBalance, loadEngine, newGameBoard, planMove, previewBoard, replayTurn, roleOf, type ReplayClash } from '@/lib/engine';
import { resolveKits, Role, TEAM_COLORS } from '@/lib/kits';
import { usePitchTheme } from '@/lib/pitchTheme';
import { ACT_MOVE, rolesOf, shirtNumbers, toKitRole, TrailStyle, type View } from '@/lib/match';
import { usePodiums, useTrailStyle } from '@/lib/matchPrefs';
import { useMedia } from '@/lib/useMedia';
import { MatchPitch } from '@/app/game/MatchPitch';
import { ActionStrip, DetailSheet, FloatingTip, PlayerCards, StatusLine, StyleMenu } from '@/app/game/PlanningUi';
import { usePlanning } from '@/app/game/usePlanning';
import { useTeachingTips, useTipsOn } from '@/app/game/tips';
import { contestsOf, eventsOf, turnSummary, type PlayedTurn } from '@/lib/turns';
import { useTurnPlayback } from '@/app/game/useTurnPlayback';
import { ReplayBar, TurnOverlay } from '@/app/game/TurnUi';
import { HistoryList, HistorySheet } from '@/app/game/HistoryUi';
import { ResultModal } from '@/app/game/GameModals';

const p = (x: number, y: number) => ({ x, y });

function sceneBoard(scene: string): Board {
    const b = newGameBoard();
    if (scene === 'near') {
        // our forward and midfielder close to their net, forward on the ball
        return { ...b, team1: [p(1, 5), p(4, 2), p(4, 8), p(10, 3), p(11, 7), p(13, 5)], team2: [p(15, 5), p(12, 2), p(12, 8), p(9, 3), p(10, 7), p(14, 4)], ball: p(13, 5), ball_owner: Side.Team1 };
    }
    if (scene === 'off') {
        // our midfielder 3 and their defender 1 are off balance
        return { ...b, off_balance: (1 << 3) | (1 << (1 + 8)) };
    }
    if (scene === 'here') {
        // tackle here: our midfielder 3 next to their carrier with teammate 4 right behind it, our defender 1 next to their forward
        return { ...b, team1: [p(1, 5), p(4, 3), p(4, 7), p(8, 4), p(7, 4), p(10, 6)], team2: [p(15, 5), p(12, 2), p(12, 8), p(9, 4), p(10, 7), p(5, 4)], ball: p(9, 4), ball_owner: Side.Team2, off_balance: 1 << (4 + 8) };
    }
    if (scene === 'clash') {
        // after clashes: our defender 1 shares a cell with their carrier, our midfielder 3 with their midfielder
        return { ...b, team1: [p(1, 5), p(5, 4), p(4, 7), p(8, 6), p(7, 3), p(10, 5)], team2: [p(15, 5), p(12, 2), p(12, 8), p(8, 6), p(10, 7), p(5, 4)], ball: p(5, 4), ball_owner: Side.Team2 };
    }
    if (scene === 'duel') {
        return { ...b, team1: [p(1, 5), p(4, 2), p(4, 8), p(9, 3), p(8, 7), p(10, 5)], team2: [p(15, 5), p(12, 2), p(12, 8), p(9, 3), p(10, 7), p(10, 5)], ball: p(10, 5), ball_owner: Side.Team2 };
    }
    return b;
}

const mv = (player_id: number, move_type: MoveType, from: { x: number; y: number }, to: { x: number; y: number }): Move => ({ player_id, move_type, from, to });

/** A resolved turn for the preview: the engine replays it with the clash numbers `patch` writes. */
function fakeTurn(turn: number, start: Board, m1: Move[], m2: Move[], patch?: (c: ReplayClash) => ReplayClash): PlayedTurn {
    const first = replayTurn(start, m1, m2, [], 0, 0);
    const clashes = patch ? first.clashes.map(patch) : first.clashes;
    const r = replayTurn(start, m1, m2, clashes, 0, 0);
    return {
        turn, start, frames: r.frames, clashes: r.clashes, goal: r.goal ?? undefined, moves: { [Side.Team1]: m1, [Side.Team2]: m2 } as Record<Side, Move[]>,
        foul: r.foul ?? undefined, foulPlayers: r.foul_players, wasPenalty: r.was_penalty,
        cancelledLines: r.cancelled_lines ? { [Side.Team1]: r.cancelled_lines[0], [Side.Team2]: r.cancelled_lines[1] } as Record<Side, number[]> : undefined,
    };
}

function fakeTurns(): PlayedTurn[] {
    const duel = sceneBoard('duel');
    const near = sceneBoard('near');
    const duelMoves = [[mv(5, MoveType.Tackle, p(10, 5), p(9, 5))], [mv(5, MoveType.Run, p(10, 5), p(9, 5))]];
    return [
        fakeTurn(1, duel, duelMoves[0], duelMoves[1], (c) => ({ ...c, winner: Side.Team1, roll: 41, chance: 80 })),
        fakeTurn(2, near, [mv(5, MoveType.Shot, p(13, 5), p(16, 5))], [], (c) => ({ ...c, winner: Side.Team1, roll: 85, chance: 20 })),
        fakeTurn(3, newGameBoard(), [mv(3, MoveType.Run, p(6, 3), p(8, 3))], []),
        fakeTurn(4, duel, duelMoves[0], duelMoves[1]),
        // both teams end in a line (ours a column, theirs a row): the penalties cancel
        fakeTurn(5, { ...newGameBoard(), team1: [p(1, 5), p(5, 4), p(5, 6), p(7, 3), p(7, 7), p(8, 5)], team2: [p(15, 5), p(11, 4), p(11, 6), p(10, 3), p(12, 3), p(9, 5)], ball: p(8, 5), ball_owner: Side.Team1 },
            [mv(3, MoveType.Run, p(7, 3), p(5, 5))], [mv(3, MoveType.Run, p(10, 3), p(10, 4)), mv(4, MoveType.Run, p(12, 3), p(12, 4))]),
    ];
}

function ResolvePreview() {
    const q = useSearchParams();
    const desktop = useMedia('(min-width: 1100px)');
    const kits = useMemo(() => resolveKits(TEAM_COLORS[4].hex, TEAM_COLORS[1].hex), []);
    const [theme] = usePitchTheme();
    const [trail] = useTrailStyle();
    const turns = useMemo(fakeTurns, []);
    const side = Side.Team1;
    const numbers = useMemo(() => ({ [Side.Team1]: shirtNumbers(rolesOf(turns[0].start, Side.Team1)), [Side.Team2]: shirtNumbers(rolesOf(turns[0].start, Side.Team2)) }) as Record<Side, number[]>, [turns]);
    const turnAt = (n: string | null) => turns.find((t) => t.turn === Number(n)) ?? null;
    const [live, setLive] = useState<PlayedTurn | null>(() => turnAt(q.get('play')));
    const [replaying, setReplaying] = useState<PlayedTurn | null>(() => turnAt(q.get('replay')));
    const [toastTurn, setToastTurn] = useState<number | null>(null);
    const [expanded, setExpanded] = useState<number | null>(q.get('hist') ? Number(q.get('hist')) : null);
    const [histOpen, setHistOpen] = useState(!!q.get('hist'));
    const pb = useTurnPlayback(live ?? replaying, side, (t) => {
        if (t !== live) return;
        setLive(null);
        setToastTurn(t.turn);
    });
    const view = pb.view;
    const base = turns[0].start;
    const board = view ? view.board : base;
    const summary = toastTurn !== null && !live && !replaying ? turnSummary(turns.find((t) => t.turn === toastTurn), side, numbers) : null;
    const last = turns[turns.length - 1];
    const goalText = (live ?? replaying)?.goal !== undefined ? eventsOf((live ?? replaying)!, side, numbers).find((e) => e.kind === 'goal')?.text.replace(/^GOAL! /, '') ?? '' : '';
    const startReplay = (t: PlayedTurn) => { setHistOpen(false); setToastTurn(null); setReplaying(t); };
    const list = (
        <HistoryList turns={turns} mine={side} numbers={numbers} expanded={expanded} onToggle={(n) => setExpanded((e) => (e === n ? null : n))} onReplay={startReplay} replaying={replaying?.turn} />
    );
    const pitch = (
        <div style={{ position: 'relative' }}>
            <MatchPitch
                board={board} origin={view ? undefined : base} kits={kits} theme={theme} view={{ vertical: !desktop, mine: side }} numbers={numbers}
                planned={view ? view.mine : []} opponentMoves={view?.theirs} trail={trail} animate={!!view?.animate}
                fouled={(s, id) => !!view?.fouls.some((f) => f.side === s && f.players.includes(id))}
                overlay={view ? (ctx) => <TurnOverlay ctx={ctx} view={view} mine={side} numbers={numbers} goalText={goalText} /> : undefined}
                idPrefix="pv"
            />
        </div>
    );
    const bar = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0' }}>
            {replaying && <ReplayBar pb={pb} height={44} />}
            <StatusLine
                text={replaying ? <><b>Replay</b> · Turn {replaying.turn}{view ? ` · ${view.stepLabel}` : ''}</> : summary ?? undefined}
                tone={replaying ? 'replay' : 'neutral'}
                chip={{ turn: last.turn, dots: contestsOf(last).map((c) => c.winner === side) }}
                onChip={() => { setExpanded(last.turn); setHistOpen(true); }}
            />
            <div style={{ display: 'flex', gap: 6 }}>
                {!desktop && <button type="button" data-testid="history-button" className="mp-btn" style={{ width: 44, height: 44 }} onClick={() => setHistOpen(true)}>🕘</button>}
                {live ? <button type="button" data-testid="playing" disabled style={{ flex: 1, height: 44, borderRadius: 12, border: 0, background: '#3a3a3a', color: '#9a9aa3', font: '700 15px var(--mf)' }}>Playing turn {live.turn}…</button>
                    : replaying ? <button type="button" data-testid="replay-exit" onClick={() => setReplaying(null)} style={{ flex: 1, height: 44, borderRadius: 12, border: 0, background: '#fff', color: '#111', font: '700 15px var(--mf)' }}>Exit replay</button>
                        : <button type="button" data-testid="ready" style={{ flex: 1, height: 44, borderRadius: 12, border: 0, background: '#fff', color: '#111', font: '700 15px var(--mf)' }}>Ready</button>}
            </div>
        </div>
    );
    return desktop ? (
        <div style={{ display: 'flex', minHeight: 900 }}>
            <div style={{ flex: 1, padding: 16 }}><div style={{ width: 'min(100%, 936px)', margin: '0 auto' }}>{pitch}{bar}</div></div>
            <div data-testid="history-panel" style={{ width: 352, padding: 16, borderLeft: '1px solid #2e2e2e' }}>
                <div style={{ font: '700 14px var(--mf)', paddingBottom: 8 }}>History</div>
                {list}
            </div>
        </div>
    ) : (
        <div style={{ maxWidth: 480, margin: '0 auto', padding: '6px 6px 0' }}>
            {pitch}{bar}
            {histOpen && <HistorySheet onClose={() => setHistOpen(false)}>{list}</HistorySheet>}
        </div>
    );
}

function Inner() {
    const q = useSearchParams();
    const [ready, setReady] = useState(false);
    useEffect(() => { loadEngine().then(() => setReady(true)); }, []);
    const desktop = useMedia('(min-width: 1100px)');
    const side = q.get('side') === '2' ? Side.Team2 : Side.Team1;
    const opp = side === Side.Team1 ? Side.Team2 : Side.Team1;
    const kits = useMemo(() => resolveKits(TEAM_COLORS[4].hex, TEAM_COLORS[1].hex), []);
    const [theme, setTheme] = usePitchTheme();
    const [trail, setTrail] = useTrailStyle();
    const [podiums, setPodiums] = usePodiums();
    const [planned, setPlanned] = useState<Move[]>([]);
    const [styleOpen, setStyleOpen] = useState(false);
    const base = useMemo(() => (ready ? sceneBoard(q.get('scene') ?? 'kickoff') : null), [ready, q]);
    const view: View = useMemo(() => ({ vertical: !desktop, mine: side }), [desktop, side]);
    const numbers = useMemo(() => base && ({ [Side.Team1]: shirtNumbers(rolesOf(base, Side.Team1)), [Side.Team2]: shirtNumbers(rolesOf(base, Side.Team2)) } as Record<Side, number[]>), [base]);

    // How a tackle on the own cell is offered: chip on the pitch, a fifth strip slot, a pill in the Tackle button, or a line under the strip.
    const hereMode = (['slot', 'split', 'line', 'above'].includes(q.get('here') ?? '') ? q.get('here') : 'chip') as 'chip' | 'slot' | 'split' | 'line' | 'above';
    const planning = usePlanning({ board: base ?? undefined, side, enabled: true, planned, setPlanned, keys: desktop, onReady: () => {} });
    const [tipsOn, setTipsOn] = useTipsOn();
    const tipCtx = useMemo(() => (base && numbers && tipsOn ? { board: base, side, numbers, planned, selected: planning.selected, usable: planning.usable, waiting: false, contestSeen: false, buttonSwitches: 0 } : null), [base, numbers, tipsOn, side, planned, planning.selected, planning.usable]);
    const tips = useTeachingTips(0, tipCtx);

    // Query-driven initial state, for screenshots.
    const [init, setInit] = useState(false);
    useEffect(() => {
        if (!base || init) return;
        setInit(true);
        if (q.get('plan')) {
            let m: Move[] = [];
            try {
                m = planMove(base, side, m, 3, ACT_MOVE.run, side === Side.Team1 ? p(8, 3) : p(8, 7));
                m = planMove(base, side, m, 5, ACT_MOVE.run, side === Side.Team1 ? p(10, 5) : p(6, 5));
            } catch { /* scene without these moves */ }
            setPlanned(m);
        }
    }, [base, init, q, side]);
    const pick = q.get('pick');
    const oppOpen = q.get('opp');
    const [applied, setApplied] = useState(false);
    useEffect(() => {
        if (!base || !init || applied) return;
        setApplied(true);
        if (pick) {
            const [id, act] = pick.split(':');
            planning.select(Number(id));
            if (act) setTimeout(() => { for (let i = 0; i < 4; i++) planning.cycle(); }, 0);
        }
        if (oppOpen) planning.tapOpponent(Number(oppOpen));
    }, [base, init, applied, pick, oppOpen, planning]);

    if (!base || !numbers) return <div style={{ color: '#fff' }}>Loading engine…</div>;
    if (q.get('scene') === 'resolve') return <ResolvePreview />;
    const preview = planned.length ? previewBoard(base, side, planned) : base;
    const holder = ballHolder(base);
    const sel = planning.selected;
    const selRole: Role | undefined = sel ? toKitRole(roleOf(base, side, sel.id)) : undefined;
    const selOff = !!sel && isOffBalance(base, side, sel.id);
    const detail = planning.detail;
    const ds = detail ? (detail.opponent ? opp : side) : undefined;

    const pitch = (
        <div style={{ position: 'relative' }}>
        <MatchPitch
            board={preview} origin={base} kits={kits} theme={theme} view={view} numbers={numbers} planned={planned} trail={trail} podiums={podiums}
            selected={sel ? { side, id: sel.id } : null} selectedAct={sel?.act} targets={planning.targets} targetAct={sel?.act} hereMode={hereMode === 'chip' || hereMode === 'above' ? hereMode : 'off'}
            interactive inspectable offBalance={(s, id) => isOffBalance(preview, s, id)} popup={planning.popup} flashUndo={planning.flashUndo}
            onPlayerTap={planning.tapPlayer} onOpponentTap={planning.tapOpponent} onTargetTap={planning.tapTarget} onBackgroundTap={planning.tapBackground}
            onUndo={planning.undo} onPopupTap={(id) => planning.setDetail({ opponent: true, id })} idPrefix="pv"
        />
        {tips.tip && <FloatingTip key={tips.tip.id} id={tips.tip.id} text={tips.tip.text} onDone={() => tips.tip && tips.done(tips.tip.id)} onHideAll={() => setTipsOn(false)} />}
        </div>
    );
    const cards = (
        <PlayerCards board={base} side={side} numbers={numbers[side]} kit={kits[side]} planned={planned} selected={sel} usable={planning.usable} holderId={holder?.side === side ? holder.id : undefined} desktop={desktop} onSelect={planning.tapPlayer} onInfo={(id) => planning.setDetail({ opponent: false, id })} />
    );
    const controls = (
        <>
            <div style={{ height: 48, padding: '1px 0', marginTop: 2, boxSizing: 'border-box' }}>
                <ActionStrip availability={planning.availability} current={sel?.act} role={selRole} offBalance={selOff} saveLabel={false} height={44} onPick={planning.pickAct}
                    here={hereMode === 'slot' || hereMode === 'split' ? { variant: hereMode, ok: planning.hereOk, onHere: planning.tackleHere } : undefined} />
            </div>
            <div style={{ marginTop: 8 }}>
                {hereMode === 'line' && planning.hereOk && sel?.act === 'tackle' && !planning.note ? (
                    <button type="button" data-testid="strip-here" className="stay-line" onClick={planning.tackleHere}
                        style={{ width: '100%', height: 32, boxSizing: 'border-box', borderRadius: 16, border: '1.5px solid #ef4444', background: 'rgba(239,68,68,.12)', color: '#fecaca', font: '700 13px/1 var(--mf)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, cursor: 'pointer' }}>
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" strokeDasharray="4 3" /><circle cx="12" cy="12" r="2.5" fill="#ef4444" /></svg>
                        Stay and tackle on this cell
                    </button>
                ) : (
                <StatusLine
                    text={planning.note || (selOff ? 'Off balance · this player can’t tackle this turn' : undefined)}
                    tone={!planning.note && selOff ? 'error' : 'neutral'}
                    onText={!planning.note && selOff && sel ? () => planning.setDetail({ opponent: false, id: sel.id }) : undefined}
                />
                )}
            </div>
            <div style={{ position: 'relative', height: 46, marginTop: 4, display: 'flex', gap: 6, alignItems: 'center' }}>
                <button type="button" className="mp-btn" style={{ width: 44, height: 44 }} onClick={() => setStyleOpen((o) => !o)} data-testid="style-button">⚙</button>
                <button type="button" data-testid="ready" style={{ flex: 1, height: 44, borderRadius: 12, border: 0, background: '#fff', color: '#111', font: '700 15px var(--mf)' }}>{planned.length ? `Ready · ${planned.length} planned` : 'Ready'}</button>
                {styleOpen && <StyleMenu theme={theme} onTheme={setTheme} trail={trail as TrailStyle} onTrail={setTrail} podiums={podiums} onPodiums={setPodiums} tipsOn={tipsOn} onTips={setTipsOn} soundOff={false} onSound={() => {}} style={{ left: 0, bottom: 50 }} />}
            </div>
        </>
    );
    const sheet = detail && ds !== undefined ? (
        <DetailSheet open opponent={detail.opponent} number={numbers[ds][detail.id]} role={toKitRole(roleOf(base, ds, detail.id))} hasBall={holder?.side === ds && holder.id === detail.id} off={isOffBalance(base, ds, detail.id)} onClose={() => planning.setDetail(null)} onSelect={detail.opponent ? undefined : () => { planning.setDetail(null); planning.select(detail.id); }} />
    ) : null;

    return desktop ? (
        <div style={{ display: 'flex', minHeight: 900 }}>
            <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <div style={{ width: 'min(100%, 936px)', display: 'flex', flexDirection: 'column', gap: 6 }}>{pitch}{cards}</div>
            </div>
            <div style={{ width: 352, padding: 16, borderLeft: '1px solid #2e2e2e' }}>{controls}</div>
            {sheet}
        </div>
    ) : (
        <div style={{ maxWidth: 480, margin: '0 auto', padding: '6px 6px 0' }}>
            {pitch}
            <div style={{ padding: '6px 6px 0' }}>{cards}{controls}</div>
            {sheet}
        </div>
    );
}

/** `?result=won|timeout` shows the end-of-game modal over the board. */
function ResultPreview() {
    const q = useSearchParams();
    const r = q.get('result');
    if (!r) return null;
    const team = (name: string, before: number, after: number) => ({ name, rating_before: BigInt(before), rating_after: BigInt(after), glicko2: true });
    const game = {
        status: r === 'timeout' ? GameStatus.FinishedByTimeout : GameStatus.Finished,
        winner: Side.Team1, score1: r === 'timeout' ? 3 : 2, score2: r === 'timeout' ? 0 : 1, finished_at: BigInt(Date.UTC(2026, 10, 5, 22, 41)) * 1_000_000n,
        team1: team('Stg Foxes', 1500, 1562), team2: team('Stg Hares', 1500, 1438),
    } as unknown as GameView;
    const kits = resolveKits(TEAM_COLORS[4].hex, TEAM_COLORS[1].hex);
    return <ResultModal game={game} mySide={Side.Team1} gameIdText="1042" kitColors={{ [Side.Team1]: kits[Side.Team1].shirt, [Side.Team2]: kits[Side.Team2].shirt } as Record<Side, string>} onClose={() => {}} onViewFinal={() => {}} />;
}

export default function MatchPreview() {
    return (
        <div className="match-page">
            <Suspense>
                <Inner />
                <ResultPreview />
            </Suspense>
            <ToastContainer theme="dark" />
        </div>
    );
}
