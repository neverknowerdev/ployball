'use client';

// Dev preview of the match page UI without a game or canister: the real pitch,
// cards, strip and planning logic on fake boards. `?scene=` picks a board
// (kickoff, near, off, duel), `?plan=1` pre-plans two moves, `?pick=` selects a
// player (`id:act`), `?opp=N` opens an opponent popup, `?side=2` plays team 2.

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import '@/app/game/game.css';
import '@/app/game/match.css';
import { Side, type Board, type Move } from '@/lib/backend';
import { ballHolder, isOffBalance, loadEngine, newGameBoard, planMove, previewBoard, roleOf } from '@/lib/engine';
import { resolveKits, Role, TEAM_COLORS } from '@/lib/kits';
import { usePitchTheme } from '@/lib/pitchTheme';
import { ACT_MOVE, rolesOf, shirtNumbers, toKitRole, TrailStyle, type View } from '@/lib/match';
import { useTrailStyle } from '@/lib/matchPrefs';
import { useMedia } from '@/lib/useMedia';
import { MatchPitch } from '@/app/game/MatchPitch';
import { ActionStrip, DetailSheet, OffBalanceLine, PlayerCards, StyleMenu, TipLine } from '@/app/game/PlanningUi';
import { usePlanning } from '@/app/game/usePlanning';
import { pickTip } from '@/app/game/tips';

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
    if (scene === 'duel') {
        return { ...b, team1: [p(1, 5), p(4, 2), p(4, 8), p(9, 3), p(8, 7), p(10, 5)], team2: [p(15, 5), p(12, 2), p(12, 8), p(9, 3), p(10, 7), p(10, 5)], ball: p(10, 5), ball_owner: Side.Team2 };
    }
    return b;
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
    const [planned, setPlanned] = useState<Move[]>([]);
    const [styleOpen, setStyleOpen] = useState(false);
    const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
    const base = useMemo(() => (ready ? sceneBoard(q.get('scene') ?? 'kickoff') : null), [ready, q]);
    const view: View = useMemo(() => ({ vertical: !desktop, mine: side }), [desktop, side]);
    const numbers = useMemo(() => base && ({ [Side.Team1]: shirtNumbers(rolesOf(base, Side.Team1)), [Side.Team2]: shirtNumbers(rolesOf(base, Side.Team2)) } as Record<Side, number[]>), [base]);

    const planning = usePlanning({ board: base ?? undefined, side, enabled: true, planned, setPlanned, keys: desktop, onReady: () => {} });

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
    const preview = planned.length ? previewBoard(base, side, planned) : base;
    const holder = ballHolder(base);
    const sel = planning.selected;
    const selRole: Role | undefined = sel ? toKitRole(roleOf(base, side, sel.id)) : undefined;
    const tip = pickTip({ board: base, side, numbers, planned, selected: sel, usable: planning.usable, undoneByTap: planning.undoneByTap, dismissed: hidden });
    const selOff = !!sel && isOffBalance(base, side, sel.id);
    const detail = planning.detail;
    const ds = detail ? (detail.opponent ? opp : side) : undefined;

    const pitch = (
        <MatchPitch
            board={preview} origin={base} kits={kits} theme={theme} view={view} numbers={numbers} planned={planned} trail={trail}
            selected={sel ? { side, id: sel.id } : null} selectedAct={sel?.act} targets={planning.targets} targetAct={sel?.act}
            interactive inspectable offBalance={(s, id) => isOffBalance(preview, s, id)} popup={planning.popup} flashUndo={planning.flashUndo}
            onPlayerTap={planning.tapPlayer} onOpponentTap={planning.tapOpponent} onTargetTap={planning.tapTarget} onBackgroundTap={planning.tapBackground}
            onUndo={planning.undo} onPopupTap={(id) => planning.setDetail({ opponent: true, id })} idPrefix="pv"
        />
    );
    const cards = (
        <PlayerCards board={base} side={side} numbers={numbers[side]} planned={planned} selected={sel} usable={planning.usable} holderId={holder?.side === side ? holder.id : undefined} desktop={desktop} onSelect={planning.tapPlayer} onInfo={(id) => planning.setDetail({ opponent: false, id })} />
    );
    const controls = (
        <>
            <div style={{ position: 'relative' }}>
                <TipLine text={planning.note || tip?.text || null} id={tip?.id} onHide={() => tip && setHidden(new Set(hidden).add(tip.id))} />
            </div>
            <div style={{ height: desktop ? 48 : 40, padding: '1px 0', boxSizing: 'border-box' }}>
                <ActionStrip availability={planning.availability} current={sel?.act} role={selRole} offBalance={selOff} saveLabel={false} height={desktop ? 44 : 36} onPick={planning.pickAct} />
            </div>
            <OffBalanceLine show={selOff} onOpen={() => sel && planning.setDetail({ opponent: false, id: sel.id })} />
            <div style={{ position: 'relative', height: 46, display: 'flex', gap: 6, alignItems: 'center' }}>
                <button type="button" className="mp-btn" style={{ width: 44, height: 44 }} onClick={() => setStyleOpen((o) => !o)} data-testid="style-button">⚙</button>
                <button type="button" data-testid="ready" style={{ flex: 1, height: 44, borderRadius: 12, border: 0, background: '#fff', color: '#111', font: '700 15px var(--mf)' }}>Ready · {planned.length} planned · others stay</button>
                {styleOpen && <StyleMenu theme={theme} onTheme={setTheme} trail={trail as TrailStyle} onTrail={setTrail} soundOff={false} onSound={() => {}} style={{ left: 0, bottom: 50 }} />}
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

export default function MatchPreview() {
    return (
        <div className="match-page">
            <Suspense>
                <Inner />
            </Suspense>
            <ToastContainer theme="dark" />
        </div>
    );
}
