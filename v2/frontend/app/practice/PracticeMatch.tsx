'use client';

// The practice match: 20 turns against the Easy, Medium or Hard Bot (picked
// before the first turn), resolved in the browser, no timer, not rated,
// nothing sent anywhere. Three small goals above the pitch tick off as the
// player reaches them. At full time a guest is asked to
// save the team (sign up + create team, prefilled from this match).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import GamePage, { type LocalMatch } from '@/app/game/GamePage';
import { useSession } from '@/app/session';
import { useAuthFlow } from '@/app/components/AuthFlow';
import { GameStatus, Side, type GameView, type Move } from '@/lib/backend';
import { ballHolder, BOT_LEVELS, botMoves, loadEngine, type BotLevel } from '@/lib/engine';
import { botName } from '@/lib/bots';
import { getPracticeLevel, setPracticeLevel } from '@/lib/storage';
import { colorDistance, randomTeamColor, TEAM_COLORS } from '@/lib/kits';
import { LocalGame, type LocalTeam } from '@/lib/practice/localGame';
import { PRACTICE_TURNS } from '@/lib/practice/lessons';
import { readPracticeTeam, writePracticeTeam } from '@/lib/practiceTeam';
import type { PlayedTurn } from '@/lib/turns';
import { Banner, Overlay, button } from '@/app/learn/ui';

type GoalId = 'goal' | 'tackle' | 'pass';
const GOALS: { id: GoalId; label: string; done: string }[] = [
    { id: 'pass', label: 'Complete a pass', done: 'Nice pass! Passing moves the ball faster than running and past defenders.' },
    { id: 'tackle', label: 'Win the ball back', done: 'Ball won! Tackle the cell the carrier is going to: a tackle wins 80% of duels.' },
    { id: 'goal', label: 'Score a goal', done: 'Goal! Only a shot scores. Get within shot reach, with no defender in the line.' },
];

/** The bot's colour: the palette entry that differs most from ours. */
function botColor(mine: number): number {
    let best = 1;
    let far = -1;
    TEAM_COLORS.forEach((c, i) => {
        if (i === mine || c.name === 'White' || c.name === 'Black') return;
        const d = colorDistance(c.hex, TEAM_COLORS[mine]?.hex ?? TEAM_COLORS[0].hex);
        if (d > far) { far = d; best = i; }
    });
    return best;
}

export default function PracticeMatch() {
    const { team, session, ready: sessionReady } = useSession();
    const [engineReady, setEngineReady] = useState(false);
    useEffect(() => { loadEngine().then(() => setEngineReady(true)); }, []);
    const [round, setRound] = useState(0);
    // The player's side: their real team when signed in, else the practice team.
    // Chosen once per round, after the first session read, so a later session
    // refresh (another tab, a slow lookup) never restarts a match in progress.
    const [me, setMe] = useState<LocalTeam | null>(null);
    const [level, setLevel] = useState<BotLevel>(0);
    const pickLevel = (l: BotLevel) => {
        setPracticeLevel(l);
        setLevel(l);
    };
    const teamRef = useRef(team);
    teamRef.current = team;
    useEffect(() => {
        if (!engineReady || !sessionReady) return;
        setLevel(getPracticeLevel());
        const t = teamRef.current;
        if (t) return setMe({ name: t.name, color: t.color, formation: t.formation ?? 0 });
        const saved = readPracticeTeam();
        const mine = { name: saved?.name ?? 'Your team', color: saved?.color ?? randomTeamColor(), formation: saved?.formation ?? 0 };
        // Remembered so "Save your team" creates this same team.
        writePracticeTeam({ ...saved, color: mine.color, formation: mine.formation });
        setMe(mine);
    }, [engineReady, sessionReady, round]);
    if (!me) return <div className="match-page" />;
    return <PracticeRun key={`${round}-${level}`} me={me} level={level} onLevel={pickLevel} guest={!session} hasTeam={!!team} onAgain={() => setRound((n) => n + 1)} />;
}

function PracticeRun({ me, level, onLevel, guest, hasTeam, onAgain }: { me: LocalTeam; level: BotLevel; onLevel: (l: BotLevel) => void; guest: boolean; hasTeam: boolean; onAgain: () => void }) {
    const { openSignIn } = useAuthFlow();
    const router = useRouter();
    const bot = botName(level);
    // The level can be changed until the first turn is committed.
    const [started, setStarted] = useState(false);
    const game = useMemo(() => new LocalGame({
        me,
        bot: { name: botName(level), color: botColor(me.color ?? 0), formation: 0, botLevel: level },
        maxTurns: PRACTICE_TURNS,
        bot_moves: (t) => {
            setStarted(true);
            return botMoves(t.board, t.side, level, crypto.getRandomValues(new BigUint64Array(1))[0]);
        },
    }), [me, level]);
    const [goals, setGoals] = useState<GoalId[]>([]);
    const [news, setNews] = useState<string | null>(null);

    const onTurnPlayed = useCallback((t: PlayedTurn) => {
        const after = game.view.board;
        const before = ballHolder(t.start);
        const now = ballHolder(after);
        const reached: GoalId[] = [];
        if (t.goal === Side.Team1) reached.push('goal');
        if (before?.side === Side.Team2 && now?.side === Side.Team1) reached.push('tackle');
        const passed = t.moves[Side.Team1].find((m: Move) => m.move_type === 'Pass');
        if (passed && now?.side === Side.Team1 && now.id !== passed.player_id) reached.push('pass');
        setGoals((g) => {
            const fresh = reached.filter((r) => !g.includes(r));
            if (fresh.length) setNews(GOALS.find((x) => x.id === fresh[0])!.done);
            return fresh.length ? [...g, ...fresh] : g;
        });
    }, [game]);

    const strip = (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {GOALS.map((g) => {
                const done = goals.includes(g.id);
                return (
                    <span key={g.id} data-testid={`goal-${g.id}`} data-done={done} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 99, border: `1px solid ${done ? '#22c55e' : '#3a3a42'}`, background: done ? '#14532d' : 'transparent', color: done ? '#bbf7d0' : '#c8c8d1', font: '600 12px var(--mf)' }}>
                        <span aria-hidden="true">{done ? '✓' : '○'}</span>{g.label}
                    </span>
                );
            })}
        </div>
    );

    const picker = (
        <div role="group" aria-label="Bot level" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ font: '600 12px var(--mf)', color: '#c8c8d1' }}>Opponent</span>
            {BOT_LEVELS.map((name, i) => {
                const on = i === level;
                return (
                    <button key={name} type="button" data-testid={`level-${i}`} aria-pressed={on} onClick={() => onLevel(i as BotLevel)} style={{ minHeight: 26, padding: '0 10px', borderRadius: 8, border: `1px solid ${on ? '#fff' : '#3a3a42'}`, background: on ? '#fff' : 'transparent', color: on ? '#111' : '#e4e4ea', font: '700 12px var(--mf)', cursor: 'pointer' }}>
                        {name}
                    </button>
                );
            })}
        </div>
    );

    const saveTeam = () => {
        writePracticeTeam({ ...readPracticeTeam(), color: me.color, formation: me.formation });
        // Once the team exists (or the account already had one), go home to play for real.
        openSignIn({ onDone: (kind) => { if (kind === 'team' || kind === 'signin') router.push('/'); } });
    };

    const result = (g: GameView, close: () => void) => {
        const ended = g.status === GameStatus.Surrendered ? 'You ended the match early.' : g.score1 > g.score2 ? `You beat ${bot}!` : g.score1 === g.score2 ? `A draw with ${bot}.` : `${bot} won this time.`;
        return (
            <Overlay testId="practice-result">
                <div style={{ font: '700 12px var(--mf)', color: '#8d8d99', textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'center' }}>Practice match · full time</div>
                <div data-testid="practice-score" style={{ font: '800 44px var(--mf)', textAlign: 'center', margin: '6px 0' }}>{g.score1} : {g.score2}</div>
                <div style={{ textAlign: 'center', font: '700 16px var(--mf)' }}>{ended}</div>
                <div style={{ display: 'flex', justifyContent: 'center', margin: '12px 0 4px' }}>{strip}</div>
                {guest ? (
                    <div style={{ marginTop: 16, padding: 14, borderRadius: 12, background: '#1c1c21', border: '1px solid #2c2c33' }}>
                        <div style={{ font: '700 16px var(--mf)' }}>Keep your team</div>
                        <p style={{ margin: '4px 0 12px', color: '#c8c8d1', lineHeight: 1.45 }}>Create a free account to save your team and play real coaches for rating.</p>
                        <button type="button" data-testid="save-team" style={{ ...button(true), width: '100%' }} onClick={() => { close(); saveTeam(); }}>Save your team and play for real</button>
                    </div>
                ) : (
                    <Link href={hasTeam ? '/play/' : '/'} data-testid="play-real" style={{ ...button(true), marginTop: 16 }}>{hasTeam ? 'Play a real match' : 'Create your team'}</Link>
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <Link href="/how-to-play/" style={button(false)}>How to play</Link>
                    <button type="button" data-testid="practice-again" style={button(false)} onClick={onAgain}>Play the bot again</button>
                </div>
            </Overlay>
        );
    };

    const local: LocalMatch = {
        source: game,
        startBoard: game.startBoard,
        banner: (
            <Banner
                kicker={`Practice · ${PRACTICE_TURNS} turns · no timer`}
                title={news ?? 'Try these in your first match'}
                hint={undefined}
                right={news ? <button type="button" onClick={() => setNews(null)} aria-label="Close" style={{ border: 0, background: 'transparent', color: '#9fb5a6', font: '700 16px var(--mf)', cursor: 'pointer' }}>×</button> : undefined}
            />
        ),
        onTurnPlayed,
        renderResult: result,
        label: `Practice vs ${bot}`,
        exit: { href: '/how-to-play/', label: 'Back to How to play' },
    };
    // The goals sit inside the banner, under its title.
    local.banner = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {local.banner}
            {/* One row where it fits, so the desktop pitch doesn't move down. */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }}>
                {strip}
                {!started && picker}
            </div>
        </div>
    );
    return <GamePage local={local} />;
}
