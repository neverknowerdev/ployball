'use client';

// How to play: the lessons, the practice match, a short video and the rules,
// all without signing in. Linked from the home page and the account menu.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { LESSONS, PRACTICE_TURNS, lessonsDone } from '@/lib/practice/lessons';

const STEPS = [
    { n: 1, title: 'Plan', text: 'Give each of your 6 players one order: run, pass, shoot or tackle.' },
    { n: 2, title: 'Reveal', text: 'Both coaches plan at the same time. Moves are revealed together.' },
    { n: 3, title: 'Win the clash', text: 'Duels are dice rolls; good positions win more often. Most goals after 45 turns wins.' },
];

export default function HowToPlay() {
    const [done, setDone] = useState<number[]>([]);
    useEffect(() => setDone(lessonsDone()), []);
    const nextLesson = LESSONS.find((l) => !done.includes(l.id)) ?? LESSONS[0];
    const allDone = LESSONS.every((l) => done.includes(l.id));

    return (
        <main className="min-h-screen flex flex-col items-center px-4 pb-12">
            <Link href="/" className="mt-6 mb-2 hover:opacity-80 transition-opacity" aria-label="Home">
                <img src="/logo2.png" alt="PloyBall" className="h-24" />
            </Link>
            <div className="w-full max-w-md flex flex-col gap-4">
                <h1 className="text-2xl font-bold text-white text-center">How to play</h1>

                <section className="bg-white rounded-xl shadow-sm p-5">
                    <span className="inline-block text-xs font-bold tracking-wide text-green-700 bg-green-100 rounded-full px-2 py-0.5">FOOTBALL MEETS CHESS</span>
                    <div className="grid grid-cols-3 gap-2 mt-3">
                        {STEPS.map((s) => (
                            <div key={s.n} className="bg-slate-100 rounded-lg p-2 text-center">
                                <div className="text-lg font-bold">{s.n}</div>
                                <div className="text-xs font-semibold">{s.title}</div>
                                <div className="text-[11px] text-slate-600 mt-1 leading-snug">{s.text}</div>
                            </div>
                        ))}
                    </div>
                    <video className="w-full rounded-lg mt-3 bg-black" src="/media/gameplay.mp4" muted loop autoPlay playsInline controls preload="metadata" />
                </section>

                <section className="bg-white rounded-xl shadow-sm p-5" data-testid="lessons">
                    <div className="flex items-baseline justify-between">
                        <h2 className="text-lg font-bold">Learn to play</h2>
                        <span className="text-sm text-gray-500" data-testid="lessons-progress">{done.filter((d) => LESSONS.some((l) => l.id === d)).length} / {LESSONS.length} done</span>
                    </div>
                    <p className="text-sm text-gray-600 mt-1">Five short lessons, about a minute each. No sign-up.</p>
                    <ol className="mt-3 flex flex-col gap-2">
                        {LESSONS.map((l) => {
                            const ok = done.includes(l.id);
                            return (
                                <li key={l.id}>
                                    <Link href={`/learn/?lesson=${l.id}`} data-testid={`lesson-${l.id}`} className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 hover:bg-gray-50">
                                        <span className={`w-7 h-7 flex-none rounded-full flex items-center justify-center text-sm font-bold ${ok ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{ok ? '✓' : l.id}</span>
                                        <span className="flex-1 min-w-0">
                                            <span className="block font-semibold text-sm">{l.title}</span>
                                            <span className="block text-xs text-gray-500">{l.teaches}</span>
                                        </span>
                                    </Link>
                                </li>
                            );
                        })}
                    </ol>
                    <Link href={`/learn/?lesson=${nextLesson.id}`} data-testid="start-lessons" className="mt-3 block text-center bg-green-600 hover:bg-green-700 text-white font-bold rounded-lg py-3">
                        {allDone ? 'Play the lessons again' : done.length ? `Continue: ${nextLesson.title}` : 'Start the lessons'}
                    </Link>
                </section>

                <section className="bg-white rounded-xl shadow-sm p-5">
                    <h2 className="text-lg font-bold">Practice match</h2>
                    <p className="text-sm text-gray-600 mt-1">A full match against Rookie Bot: {PRACTICE_TURNS} turns, no timer, not rated. Nothing is saved unless you want to keep your team.</p>
                    <Link href="/practice/" data-testid="start-practice" className="mt-3 block text-center bg-black hover:bg-gray-800 text-white font-bold rounded-lg py-3">Play Rookie Bot</Link>
                </section>

                <section className="bg-white rounded-xl shadow-sm p-5">
                    <h2 className="text-lg font-bold">Rules</h2>
                    <p className="text-sm text-gray-600 mt-1">Every rule in detail: roles and reach, duels and odds, fouls, penalties and rating.</p>
                    <Link href="/rules-of-game/" className="mt-3 block text-center border border-gray-300 hover:bg-gray-50 font-semibold rounded-lg py-3">Read the full rules</Link>
                </section>
            </div>
        </main>
    );
}
