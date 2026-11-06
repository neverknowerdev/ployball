'use client';

// "Learn to play" for signed-up players in their first games: a small card on
// the home page with the lesson progress (and a line on the match page),
// until 5 games are played or the player closes it (remembered in localStorage).

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { LESSONS, lessonsDone } from '@/lib/practice/lessons';

const HIDE_KEY = 'ployball.hideLearnCard';
/** The card shows until the team has played this many games. */
export const LEARN_CARD_GAMES = 5;

/** The first lesson not done yet (lesson 1 when all are done). */
export function nextLessonHref(): string {
    const done = lessonsDone();
    const next = LESSONS.find((l) => !done.includes(l.id)) ?? LESSONS[0];
    return `/learn/?lesson=${next.id}`;
}

/** Whether the "Learn how to play" prompt is closed (one setting for the home card and the match page). */
export function learnPromptClosed(): boolean {
    try {
        return localStorage.getItem(HIDE_KEY) === '1';
    } catch {
        return false;
    }
}

export function closeLearnPrompt() {
    try {
        localStorage.setItem(HIDE_KEY, '1');
    } catch {
        // hidden until reload
    }
}

export function LearnCard({ games }: { games: number }) {
    const [state, setState] = useState<{ hidden: boolean; done: number; href: string } | null>(null);
    useEffect(() => {
        const hidden = learnPromptClosed();
        const done = lessonsDone().filter((d) => LESSONS.some((l) => l.id === d)).length;
        setState({ hidden, done, href: nextLessonHref() });
    }, []);
    if (!state || state.hidden || games >= LEARN_CARD_GAMES) return null;
    const close = () => {
        closeLearnPrompt();
        setState({ ...state, hidden: true });
    };
    const allDone = state.done >= LESSONS.length;
    return (
        <div className="w-full max-w-md mb-6 bg-white rounded-lg shadow-sm border border-gray-200 p-4 relative" data-testid="learn-card">
            <button type="button" onClick={close} aria-label="Close" data-testid="learn-card-close" className="absolute top-2 right-2 w-8 h-8 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
            <h3 className="text-base font-bold pr-8">{allDone ? 'Brush up your tactics' : 'Learn how to play'}</h3>
            <p className="text-sm text-gray-600 mt-0.5">
                {allDone ? 'All lessons done. Replay one or read the rules any time.' : `${LESSONS.length} short lessons, a minute each. ${state.done} / ${LESSONS.length} done.`}
            </p>
            <div className="grid grid-cols-2 gap-2 mt-3">
                <Link href={state.href} data-testid="learn-card-lessons" className="text-center bg-green-600 hover:bg-green-700 text-white font-bold rounded-lg py-2.5 text-sm">
                    {state.done === 0 ? 'Start lessons' : allDone ? 'Lessons' : 'Next lesson'}
                </Link>
                <Link href="/how-to-play/" data-testid="learn-card-how" className="text-center border-2 border-black text-black hover:bg-gray-50 font-bold rounded-lg py-2 text-sm">How to play</Link>
            </div>
        </div>
    );
}
