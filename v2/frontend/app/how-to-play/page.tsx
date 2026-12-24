'use client';

// How to play: the game in six short clips (recorded from the lessons on the
// real match page), the roles, the lessons and the practice match, and every
// rule as text folded away at the bottom. Works signed out.

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { LESSONS, PRACTICE_TURNS, lessonsDone } from '@/lib/practice/lessons';

const CLIPS: { src: string; title: string; text: string; lesson: number }[] = [
    { src: 'run-shoot', title: 'Run, then shoot', text: 'Players run up to 2 cells. Only a shot scores, so get the goal in reach first.', lesson: 1 },
    { src: 'pass', title: 'Pass around defenders', text: 'A player in the path of a pass tries to intercept it. Pass where they aren’t.', lesson: 2 },
    { src: 'tackle', title: 'Tackle where the ball goes', text: 'A tackle wins the ball 4 times in 5. Aim at the cell the carrier runs to.', lesson: 3 },
    { src: 'stay-tackle', title: 'Stay and tackle', text: 'In Tackle mode, tap Stay and tackle: the player keeps its cell and wins the ball 4 times in 5 from anyone who runs in.', lesson: 4 },
    { src: 'same-time', title: 'Both coaches move at once', text: 'Moves are revealed together. You don’t react, you predict.', lesson: 5 },
    { src: 'line-up', title: 'Never line up three', text: 'Three in a row or column is a foul: the other team gets a penalty kick.', lesson: 6 },
];

const ROLES: { role: string; badge: string; shot: string; pass: number; tackle: string; note: string }[] = [
    { role: 'Forward', badge: 'FW', shot: '5', pass: 3, tackle: '–', note: 'Longest shot' },
    { role: 'Midfielder', badge: 'MF', shot: '4', pass: 5, tackle: '1', note: 'Longest pass' },
    { role: 'Defender', badge: 'DF', shot: '2', pass: 3, tackle: '1–2', note: 'Best tackler' },
    { role: 'Keeper', badge: 'GK', shot: '–', pass: 2, tackle: '1', note: 'Saves on the goal line' },
];

function Clip({ src, title, text, lesson, n }: (typeof CLIPS)[number] & { n: number }) {
    return (
        <figure className="h-full bg-white rounded-xl shadow-sm overflow-hidden flex flex-col" data-testid={`clip-${src}`}>
            <video className="w-full aspect-[400/708] bg-[#14301f] object-cover" src={`/media/how/${src}.mp4`} muted loop autoPlay playsInline preload="metadata" aria-label={title} />
            <figcaption className="p-3 flex-1 flex flex-col">
                <div className="font-bold text-sm"><span className="text-green-700 mr-1">{n}.</span>{title}</div>
                <p className="text-xs text-gray-600 mt-0.5 flex-1">{text}</p>
                <Link href={`/learn/?lesson=${lesson}`} className="mt-2 text-xs font-bold text-green-700 hover:text-green-800">Try it →</Link>
            </figcaption>
        </figure>
    );
}

function Rule({ title, children }: { title: string; children: ReactNode }) {
    return (
        <details className="group border-t border-gray-100 first:border-t-0">
            <summary className="flex cursor-pointer list-none items-center justify-between py-3 font-semibold text-sm">
                {title}
                <span className="text-gray-400 transition-transform group-open:rotate-45 text-lg leading-none">+</span>
            </summary>
            <div className="pb-3 text-sm text-gray-700 leading-relaxed [&_li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5">{children}</div>
        </details>
    );
}

export default function HowToPlay() {
    const [done, setDone] = useState<number[]>([]);
    useEffect(() => setDone(lessonsDone()), []);
    // Opened from the old rules page (/rules-of-game/ sends here with #rules).
    const [rulesOpen, setRulesOpen] = useState(false);
    useEffect(() => {
        if (window.location.hash === '#rules') setRulesOpen(true);
    }, []);
    const nextLesson = LESSONS.find((l) => !done.includes(l.id)) ?? LESSONS[0];
    const allDone = LESSONS.every((l) => done.includes(l.id));
    const doneCount = done.filter((d) => LESSONS.some((l) => l.id === d)).length;

    return (
        <main className="min-h-screen flex flex-col items-center px-4 pb-12">
            <Link href="/" className="mt-6 mb-2 hover:opacity-80 transition-opacity" aria-label="Home">
                <img src="/logo2.png" alt="PloyBall" className="h-20" />
            </Link>
            <div className="w-full max-w-2xl flex flex-col gap-4">
                <header className="text-center text-white">
                    <h1 className="text-2xl font-bold">How to play</h1>
                    <p className="text-sm opacity-90 mt-1">Football meets chess. 6 players a side, both coaches plan at the same time, then the moves play out together.</p>
                </header>

                <ul className="grid grid-cols-2 gap-2 text-xs text-white" aria-label="A match">
                    {['45 turns, most goals wins', 'One order per player per turn', 'Duels are dice rolls', '1 minute per turn when rated'].map((f) => (
                        <li key={f} className="rounded-lg bg-black/25 px-3 py-2 font-semibold">{f}</li>
                    ))}
                </ul>

                <section aria-label="The game in six clips">
                    <div className="flex items-baseline justify-between text-white mb-2">
                        <h2 className="font-bold">The game in 6 clips</h2>
                        <span className="text-xs opacity-80 sm:hidden">swipe →</span>
                    </div>
                    <div className="-mx-4 px-4 flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-3 sm:overflow-visible">
                        {CLIPS.map((c, i) => (
                            <div key={c.src} className="w-[62%] flex-none snap-start sm:w-auto">
                                <Clip {...c} n={i + 1} />
                            </div>
                        ))}
                    </div>
                </section>

                <section className="bg-white rounded-xl shadow-sm p-4" aria-label="Roles">
                    <h2 className="font-bold">Who does what</h2>
                    <p className="text-xs text-gray-600">Everyone runs 2 cells. Reach in cells, straight or diagonal:</p>
                    <div className="grid grid-cols-4 gap-2 mt-3 text-center">
                        {ROLES.map((r) => (
                            <div key={r.badge} className="rounded-lg bg-slate-100 p-2">
                                <div className="text-[11px] font-bold text-white bg-slate-700 rounded px-1.5 py-0.5 inline-block">{r.badge}</div>
                                <div className="text-xs font-semibold mt-1">{r.role}</div>
                                <dl className="text-[11px] text-slate-700 mt-1 grid grid-cols-[auto_1fr] gap-x-1 text-left mx-auto w-fit">
                                    <dt>Shot</dt><dd className="font-bold text-right">{r.shot}</dd>
                                    <dt>Pass</dt><dd className="font-bold text-right">{r.pass}</dd>
                                    <dt>Tackle</dt><dd className="font-bold text-right">{r.tackle}</dd>
                                </dl>
                                <div className="text-[10px] text-slate-500 mt-1 leading-tight">{r.note}</div>
                            </div>
                        ))}
                    </div>
                </section>

                <section className="grid sm:grid-cols-2 gap-3">
                    <div className="bg-white rounded-xl shadow-sm p-4 flex flex-col" data-testid="lessons">
                        <div className="flex items-baseline justify-between">
                            <h2 className="font-bold">Lessons</h2>
                            <span className="text-xs text-gray-500" data-testid="lessons-progress">{doneCount} / {LESSONS.length} done</span>
                        </div>
                        <ol className="mt-2 flex gap-1.5">
                            {LESSONS.map((l) => {
                                const ok = done.includes(l.id);
                                return (
                                    <li key={l.id} className="flex-1">
                                        <Link href={`/learn/?lesson=${l.id}`} data-testid={`lesson-${l.id}`} title={l.title} aria-label={`Lesson ${l.id}: ${l.title}`} className={`flex h-8 items-center justify-center rounded-md text-sm font-bold ${ok ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                                            {ok ? '✓' : l.id}
                                        </Link>
                                    </li>
                                );
                            })}
                        </ol>
                        <p className="text-xs text-gray-600 mt-2 flex-1">About a minute each, no sign-up.</p>
                        <Link href={`/learn/?lesson=${nextLesson.id}`} data-testid="start-lessons" className="mt-3 block text-center bg-green-600 hover:bg-green-700 text-white font-bold rounded-lg py-2.5 text-sm">
                            {allDone ? 'Play the lessons again' : doneCount ? `Continue: ${nextLesson.title}` : 'Start the lessons'}
                        </Link>
                    </div>
                    <div className="bg-white rounded-xl shadow-sm p-4 flex flex-col">
                        <h2 className="font-bold">Practice match</h2>
                        <p className="text-xs text-gray-600 mt-1 flex-1">A full match against the Easy, Medium or Hard Bot: {PRACTICE_TURNS} turns, no timer, not rated, no sign-up.</p>
                        <Link href="/practice/" data-testid="start-practice" className="mt-3 block text-center bg-black hover:bg-gray-800 text-white font-bold rounded-lg py-2.5 text-sm">Play a practice match</Link>
                    </div>
                </section>

                <details id="rules" className="bg-white rounded-xl shadow-sm px-4 group/rules" open={rulesOpen} onToggle={(e) => setRulesOpen((e.target as HTMLDetailsElement).open)} data-testid="all-rules">
                    <summary className="flex cursor-pointer list-none items-center justify-between py-4">
                        <span>
                            <span className="font-bold block">All rules</span>
                            <span className="text-xs text-gray-500">Every rule as text, for when you want the details</span>
                        </span>
                        <span className="text-sm font-semibold text-green-700">{rulesOpen ? 'Hide' : 'Show'}</span>
                    </summary>
                    <div className="pb-2 border-t border-gray-100">
                        <Rule title="Pitch and teams">
                            <ul>
                                <li>The pitch is 15 × 11 cells. Each goal is 5 cells wide, just outside the pitch.</li>
                                <li>Each team has 6 players: a keeper and five others whose roles come from the formation: 2-2-1 (default), 3-1-1, 1-3-1 or 2-1-2. Change it any time in Team settings; it applies from your next game.</li>
                                <li>Shirt numbers: 1 keeper, 2–4 defenders, 6–8 midfielders, 9–11 forwards.</li>
                            </ul>
                        </Rule>
                        <Rule title="A turn">
                            <ul>
                                <li>Both coaches plan at the same time and press Ready. When both are ready, the moves are revealed and played together.</li>
                                <li>Give each player one order, or none. A turn with no orders is allowed.</li>
                                <li>Tap a player to see where it can go; tap it again to switch between Run, Tackle, Pass and Shot. Tap a planned player to undo its move.</li>
                                <li>A move always ends on another cell, along a straight or diagonal line. Two teammates can’t end on the same cell.</li>
                            </ul>
                        </Rule>
                        <Rule title="Moves">
                            <ul>
                                <li><b>Run</b>: up to 2 cells, for everyone. A ball carrier takes the ball along.</li>
                                <li><b>Pass</b>: the ball carrier sends the ball along a line (forward 3, midfielder 5, defender 3, keeper 2). A pass can’t go into the goal.</li>
                                <li><b>Shot</b>: only at a cell of the opponent’s goal within reach (forward 5, midfielder 4, defender 2). The keeper can’t shoot. Only a shot scores.</li>
                                <li><b>Tackle</b>: a player without the ball moves 1 cell to win it (defenders and the keeper sometimes 2). Forwards can’t tackle. A keeper tackle on its own goal line is a Save.</li>
                                <li><b>Stay and tackle</b>: in Tackle mode, the Stay and tackle button above the red cells keeps the player on its own cell, ready to tackle anyone who comes in (80%). It never puts the player off balance.</li>
                                <li><b>Off balance</b>: after any moving tackle a midfielder, and after a 2-cell tackle a defender, can’t tackle on the next turn (red dot).</li>
                                <li>A player with no order stays where it is and defends like a runner (30%). Every move except Stay and tackle goes to another cell.</li>
                            </ul>
                        </Rule>
                        <Rule title="Duels and interceptions">
                            <ul>
                                <li>When players of both teams meet on the ball’s cell, or a player stands in the path of a pass or shot, a dice roll decides who gets the ball.</li>
                                <li>A player who tackled (Stay and tackle included) wins 80% of the time; one who ran or had no order, 30%. Against a shot it’s 10 less (70% and 20%).</li>
                                <li>A loose ball between two equal moves is 50/50; a tackle beats a run 80/20.</li>
                                <li>If an interception fails, the ball carries on and the next player in the way rolls.</li>
                                <li>The roll and the chance are shown when the turn plays, and in History.</li>
                            </ul>
                        </Rule>
                        <Rule title="Goals, fouls and penalties">
                            <ul>
                                <li>A shot that reaches the goal scores. Both teams go back to their start, and the team that conceded kicks off.</li>
                                <li>3 or more players of one team next to each other in a row or column at the end of a turn is a foul, and the other team gets a penalty. If both teams lined up, the fouls cancel.</li>
                                <li>Penalty: the kicker shoots at one of 3 goal cells and the keeper picks one of 3. Same lane is always a save; otherwise it’s a goal. Penalty kicks don’t count toward the 45 turns.</li>
                            </ul>
                        </Rule>
                        <Rule title="End of the match and time">
                            <ul>
                                <li>A match lasts 45 turns. Most goals wins; equal goals is a draw.</li>
                                <li>Each turn has 1 minute. If your opponent doesn’t move in time and you did, you may claim a 3:0 win. Until you claim it, their late move still counts.</li>
                                <li>You can give up at any time.</li>
                            </ul>
                        </Rule>
                        <Rule title="Rating">
                            <ul>
                                <li>Teams are rated with Glicko-2. New teams start at 1500 and are marked Rookie (rating with a “?”) until it settles, after a handful of games.</li>
                                <li>Only win, draw or loss counts, not the score. Beating a stronger team gains more.</li>
                                <li>Finished games, timeout wins and surrenders are rated, except a surrender before the first turn. Only the first 3 games between the same two teams in 24 hours count.</li>
                            </ul>
                        </Rule>
                    </div>
                </details>
            </div>
        </main>
    );
}
