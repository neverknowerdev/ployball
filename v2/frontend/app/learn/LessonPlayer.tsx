'use client';

// One lesson: a staged position with one goal, played on the normal match page
// against a scripted bot. After each turn the lesson checks its goal; success
// shows what happened and the rule, a miss shows why and plays it again.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import GamePage, { type LocalMatch } from '@/app/game/GamePage';
import { loadEngine } from '@/lib/engine';
import { LocalGame } from '@/lib/practice/localGame';
import { LESSONS, lessonById, lessonsDone, markLessonDone, type Lesson, type LessonVerdict } from '@/lib/practice/lessons';
import type { PlayedTurn } from '@/lib/turns';
import { Side } from '@/lib/backend';
import { Banner, Dots, Overlay, button } from './ui';

export default function LessonPlayer() {
    const params = useSearchParams();
    const id = Number(params.get('lesson') ?? '1');
    const lesson = lessonById(id) ?? LESSONS[0];
    const [ready, setReady] = useState(false);
    useEffect(() => { loadEngine().then(() => setReady(true)); }, []);
    // A new attempt remounts the match with a fresh game.
    const [attempt, setAttempt] = useState(0);
    useEffect(() => setAttempt(0), [lesson.id]);
    if (!ready) return <div className="match-page" />;
    return <LessonRun key={`${lesson.id}-${attempt}`} lesson={lesson} onRetry={() => setAttempt((n) => n + 1)} />;
}

function LessonRun({ lesson, onRetry }: { lesson: Lesson; onRetry: () => void }) {
    const game = useMemo(() => new LocalGame({
        me: { name: 'You', formation: 0, color: 0 },
        bot: { name: 'Bot', formation: 0, color: 1 },
        maxTurns: 10,
        startBoard: lesson.board(),
        bot_moves: lesson.botMoves,
        rolls: lesson.rolls ? () => lesson.rolls! : undefined,
        seed: 1,
    }), [lesson]);
    const normalTurns = useRef(0);
    const [hintIdx, setHintIdx] = useState(0);
    const [penalty, setPenalty] = useState(false);
    const [verdict, setVerdict] = useState<LessonVerdict | null>(null);
    const [done, setDone] = useState<number[]>([]);
    useEffect(() => setDone(lessonsDone()), []);

    const onTurnPlayed = useCallback((t: PlayedTurn) => {
        const turn = normalTurns.current;
        if (!t.wasPenalty) normalTurns.current += 1;
        const v = lesson.check({
            turn,
            wasPenalty: t.wasPenalty,
            goal: t.goal,
            foul: t.foul,
            board: game.view.board,
            moves: t.moves[Side.Team1],
        });
        if (v.kind === 'success') {
            markLessonDone(lesson.id);
            setDone(lessonsDone());
        }
        if (v.kind !== 'continue') setVerdict(v);
        setHintIdx(normalTurns.current);
        setPenalty(!!game.view.board.penalty);
    }, [game, lesson]);

    const hint = penalty && lesson.penaltyHint ? lesson.penaltyHint : lesson.hints[Math.min(hintIdx, lesson.hints.length - 1)];
    const next = lessonById(lesson.id + 1);
    const local: LocalMatch = {
        source: game,
        startBoard: game.startBoard,
        banner: (
            <Banner
                kicker={`Lesson ${lesson.id} of ${LESSONS.length} · ${lesson.title}`}
                title={lesson.goal}
                hint={hint}
                right={<Link href="/how-to-play/" data-testid="lesson-skip" style={{ color: '#9fb5a6', font: '500 12px var(--mf)', whiteSpace: 'nowrap' }}>Skip</Link>}
            />
        ),
        hintMoves: lesson.shownBotMoves,
        onTurnPlayed,
        renderResult: () => null,
        label: `Lesson ${lesson.id}`,
        exit: { href: '/how-to-play/', label: 'Back to lessons' },
        hideGiveUp: true,
        noTips: true,
    };

    return (
        <>
            <GamePage local={local} />
            {verdict?.kind === 'success' && (
                <Overlay testId="lesson-success">
                    <Dots total={LESSONS.length} done={done} />
                    <div style={{ font: '800 22px var(--mf)', marginTop: 12, color: '#4ade80' }}>Well played!</div>
                    <div style={{ font: '700 12px var(--mf)', color: '#8d8d99', textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: 14 }}>What happened</div>
                    <p style={{ margin: '4px 0 0', color: '#e4e4ea', lineHeight: 1.45 }}>{lesson.what}</p>
                    <div style={{ font: '700 12px var(--mf)', color: '#8d8d99', textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: 14 }}>The rule</div>
                    <p style={{ margin: '4px 0 0', color: '#e4e4ea', lineHeight: 1.45 }}>{lesson.rule}</p>
                    <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
                        <button type="button" style={button(false)} onClick={onRetry}>Play again</button>
                        {next
                            ? <Link href={`/learn/?lesson=${next.id}`} data-testid="lesson-next" style={button(true)}>Next: {next.title}</Link>
                            : <Link href="/practice/" data-testid="lesson-practice" style={button(true)}>Play a practice match</Link>}
                    </div>
                </Overlay>
            )}
            {verdict?.kind === 'fail' && (
                <Overlay testId="lesson-fail">
                    <div style={{ font: '800 20px var(--mf)', color: '#fbbf24' }}>Not quite</div>
                    <p style={{ margin: '8px 0 0', color: '#e4e4ea', lineHeight: 1.45 }}>{verdict.why}</p>
                    <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
                        <Link href="/how-to-play/" style={button(false)}>Lessons</Link>
                        <button type="button" data-testid="lesson-retry" style={button(true)} onClick={onRetry}>Try again</button>
                    </div>
                </Overlay>
            )}
        </>
    );
}
