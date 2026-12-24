"use client";

// The team card that opens from a leaderboard row: rating and its trend,
// record, recent games, your record against them and an invite button.
// White like the home page it opens over.

import React, { useEffect, useMemo, useState } from 'react';
import {
    api,
    formatRating,
    formatRatingDelta,
    GameStatus,
    Outcome,
    Side,
    type GameSummary,
    type GameTeam,
    type HeadToHead,
    type MonthlyStanding,
    type TeamView,
} from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';
import { DEFAULT_TEAM_COLOR, formationOf, kitFromColor, teamColorHex } from '@/lib/kits';
import { gameUrl } from '@/lib/routes';
import { KitShirt } from '../game/KitBadge';
import { BotChip } from './BotChip';
import { ChainBadge } from './ChainBadge';
import { usePlayNav } from './play/nav';

const RECENT = 5;

/** A finished game from this team's side. */
interface Played {
    id: bigint;
    outcome: Outcome;
    gf: number;
    ga: number;
    me: GameTeam;
    them: GameTeam;
}

function fromSide(g: GameSummary, teamId: bigint): Played | null {
    if (g.status === GameStatus.Active || g.status === GameStatus.Abandoned) return null;
    const side = g.team1.team_id === teamId ? Side.Team1 : Side.Team2;
    const [me, them, gf, ga] = side === Side.Team1 ? [g.team1, g.team2, g.score1, g.score2] : [g.team2, g.team1, g.score2, g.score1];
    const outcome = g.winner === undefined ? Outcome.Draw : g.winner === side ? Outcome.Win : Outcome.Loss;
    return { id: g.id, outcome, gf, ga, me, them };
}

const CHIP: Record<Outcome, string> = {
    [Outcome.Win]: 'bg-green-100 text-green-800',
    [Outcome.Draw]: 'bg-gray-100 text-gray-700',
    [Outcome.Loss]: 'bg-red-100 text-red-700',
};
const LETTER: Record<Outcome, string> = { [Outcome.Win]: 'W', [Outcome.Draw]: 'D', [Outcome.Loss]: 'L' };

function ResultChip({ outcome }: { outcome: Outcome }) {
    return <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-xs font-bold ${CHIP[outcome]}`}>{LETTER[outcome]}</span>;
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="rounded-lg bg-gray-50 px-2 py-2 text-center">
            <div className="text-base font-semibold tabular-nums text-gray-900">{children}</div>
            <div className="text-[11px] text-gray-500">{label}</div>
        </div>
    );
}

/** The rating after each rated game, oldest first, with a hover readout. */
function RatingChart({ points }: { points: { rating: number; vs: string }[] }) {
    const [hover, setHover] = useState<number | null>(null);
    const W = 320;
    const H = 84;
    const PAD = 6;
    const values = points.map((p) => p.rating);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const span = Math.max(hi - lo, 20);
    const mid = (hi + lo) / 2;
    const x = (i: number) => PAD + (i * (W - 2 * PAD)) / Math.max(points.length - 1, 1);
    const y = (v: number) => H / 2 - ((v - mid) / span) * (H - 2 * PAD);
    const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.rating).toFixed(1)}`).join(' ');
    const area = `${x(0)},${H} ${line} ${x(points.length - 1)},${H}`;
    const shown = hover ?? points.length - 1;
    const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        const rel = ((e.clientX - r.left) / r.width) * W;
        setHover(Math.max(0, Math.min(points.length - 1, Math.round(((rel - PAD) / (W - 2 * PAD)) * (points.length - 1)))));
    };
    return (
        <div data-testid="team-sheet-chart">
            <div className="mb-1 flex items-baseline justify-between text-[11px] text-gray-500">
                <span>Rating, last {points.length - 1} rated games</span>
                <span className="tabular-nums" aria-live="polite">
                    <span className="font-semibold text-gray-900">{points[shown].rating}</span>
                    {shown > 0 ? ` after ${points[shown].vs}` : ' before'}
                </span>
            </div>
            <svg
                viewBox={`0 0 ${W} ${H}`}
                className="h-[84px] w-full touch-none"
                role="img"
                aria-label={`Rating from ${points[0].rating} to ${points[points.length - 1].rating}`}
                onPointerMove={onMove}
                onPointerDown={onMove}
                onPointerLeave={() => setHover(null)}
                preserveAspectRatio="none"
            >
                <line x1={0} x2={W} y1={y(hi)} y2={y(hi)} stroke="#e5e7eb" strokeDasharray="3 3" />
                <line x1={0} x2={W} y1={y(lo)} y2={y(lo)} stroke="#e5e7eb" strokeDasharray="3 3" />
                <polygon points={area} fill="#2563eb" opacity={0.08} />
                <polyline points={line} fill="none" stroke="#2563eb" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="#9ca3af" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
            </svg>
            <div className="relative -mt-[84px] h-[84px] pointer-events-none" aria-hidden="true">
                <span
                    className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-600 shadow"
                    style={{ left: `${(x(shown) / W) * 100}%`, top: `${(y(points[shown].rating) / H) * 100}%` }}
                />
            </div>
            <div className="mt-0.5 flex justify-between text-[10px] tabular-nums text-gray-400">
                <span>low {lo}</span>
                <span>high {hi}</span>
            </div>
        </div>
    );
}

export interface TeamSheetProps {
    team: TeamView;
    /** The viewer's own team, for "You vs them" and the invite button. */
    myTeam?: TeamView | null;
    onClose: () => void;
}

export function TeamSheet({ team, myTeam, onClose }: TeamSheetProps) {
    const { go } = usePlayNav();
    const [games, setGames] = useState<Played[] | null>(null);
    const [rank, setRank] = useState<bigint | null | undefined>(undefined);
    const [month, setMonth] = useState<MonthlyStanding | null>(null);
    const [h2h, setH2h] = useState<HeadToHead | null>(null);
    // The recent game that is open, showing its Replay / Open buttons.
    const [picked, setPicked] = useState<bigint | null>(null);
    const own = myTeam?.id === team.id;

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    useEffect(() => {
        let stopped = false;
        const b = api();
        b.team_games(team.id, 50)
            .then((gs) => !stopped && setGames(gs.map((g) => fromSide(g, team.id)).filter((g): g is Played => g !== null)))
            .catch(() => !stopped && setGames([]));
        b.team_rank(team.id, null).then((r) => !stopped && setRank(r ?? null)).catch(() => {});
        b.team_month(team.id).then((m) => !stopped && setMonth(m ?? null)).catch(() => {});
        if (myTeam && myTeam.id !== team.id) b.head_to_head(myTeam.id, team.id).then((h) => !stopped && setH2h(h)).catch(() => {});
        return () => {
            stopped = true;
        };
    }, [team.id, myTeam]);

    // Rated games on the current (Glicko-2) scale, oldest first, for the chart.
    const chart = useMemo(() => {
        const rated = (games ?? []).filter((g) => g.me.glicko2 && g.me.rating_after !== undefined).reverse();
        if (rated.length < 2) return null;
        return [
            { rating: Number(rated[0].me.rating_before), vs: '' },
            ...rated.map((g) => ({ rating: Number(g.me.rating_after), vs: g.them.name })),
        ];
    }, [games]);

    const kit = kitFromColor(teamColorHex(team.color, DEFAULT_TEAM_COLOR[Side.Team1]));
    const played = Number(team.games);
    const winPct = played ? Math.round((Number(team.wins) / played) * 100) : 0;
    const best = chart ? Math.max(...chart.map((p) => p.rating)) : undefined;

    const invite = () => {
        onClose();
        go({ kind: 'create', invite: String(team.id) });
    };

    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
            <div className="absolute inset-0 bg-black/50" onClick={onClose} />
            <div
                role="dialog"
                aria-modal="true"
                aria-label={team.name}
                data-testid="team-sheet"
                className="relative flex max-h-[90vh] w-full max-w-md flex-col rounded-t-2xl bg-white shadow-2xl sm:mx-4 sm:rounded-xl"
            >
                <div className="flex items-start gap-3 border-b border-gray-200 px-5 py-4">
                    <KitShirt kit={kit} className="h-11 w-11 shrink-0" />
                    <div className="min-w-0 flex-1">
                        <h2 className="truncate text-lg font-semibold text-gray-900" title={team.name}>{team.name}</h2>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-gray-500">
                            <span>{countryFlag(team.country)} {countryName(team.country)}</span>
                            <ChainBadge chain={team.home_chain} />
                            <span>· {formationOf(team.formation).name}</span>
                        </div>
                    </div>
                    <button onClick={onClose} className="-mr-1 rounded-md p-1 text-gray-400 hover:text-gray-600" aria-label="Close">
                        <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div className="space-y-4 overflow-y-auto px-5 py-4">
                    <div className="flex items-end justify-between gap-3">
                        <div>
                            <div className="text-3xl font-bold tabular-nums text-gray-900" data-testid="team-sheet-rating">
                                {formatRating(team)}
                                <span className="ml-1 text-base font-medium text-gray-400">± {Number(team.rating_deviation)}</span>
                            </div>
                            <div className="text-xs text-gray-500">
                                {month && month.games > 0 && (
                                    <span className={Number(month.gain) > 0 ? 'text-green-700' : Number(month.gain) < 0 ? 'text-red-600' : ''}>
                                        {Number(month.gain) > 0 ? '+' : Number(month.gain) < 0 ? '−' : ''}
                                        {Math.abs(Number(month.gain))} this month
                                    </span>
                                )}
                                {month && month.games > 0 && best !== undefined && ' · '}
                                {best !== undefined && `best ${best}`}
                            </div>
                        </div>
                        <div className="text-right">
                            <div className="text-xl font-bold tabular-nums text-gray-900">{rank ? `#${rank}` : '—'}</div>
                            <div className="text-[11px] text-gray-500">{team.provisional ? 'all time · settling' : 'all time'}</div>
                        </div>
                    </div>

                    {chart && <RatingChart points={chart} />}

                    <div className="grid grid-cols-4 gap-2">
                        <Tile label="Games">{played}</Tile>
                        <Tile label="Won">{played ? `${winPct}%` : '—'}</Tile>
                        <Tile label="Goals">
                            {Number(team.goals_for)}:{Number(team.goals_against)}
                        </Tile>
                        <Tile label="W-D-L">
                            <span className="text-green-700">{Number(team.wins)}</span>-<span>{Number(team.draws)}</span>-<span className="text-red-600">{Number(team.losses)}</span>
                        </Tile>
                    </div>

                    <section>
                        <h3 className="mb-1 text-sm font-semibold text-gray-900">Recent games</h3>
                        {games === null ? (
                            <p className="py-2 text-sm text-gray-500">Loading…</p>
                        ) : games.length === 0 ? (
                            <p className="py-2 text-sm text-gray-500">No finished games yet.</p>
                        ) : (
                            <ul className="divide-y divide-gray-100">
                                {games.slice(0, RECENT).map((g) => {
                                    const delta = formatRatingDelta(g.me);
                                    return (
                                        <li key={String(g.id)}>
                                            <button
                                                type="button"
                                                onClick={() => setPicked(picked === g.id ? null : g.id)}
                                                aria-expanded={picked === g.id}
                                                className={`flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left ${picked === g.id ? 'bg-gray-50' : 'hover:bg-gray-50'}`}
                                                data-testid="team-sheet-game"
                                            >
                                                <ResultChip outcome={g.outcome} />
                                                <span className="min-w-0 flex-1 truncate text-sm">
                                                    <span className="text-gray-500">vs</span> {g.them.name} <BotChip team={g.them} /> <span title={countryName(g.them.country)}>{countryFlag(g.them.country)}</span>
                                                </span>
                                                <span className="text-sm font-semibold tabular-nums">
                                                    {g.gf}–{g.ga}
                                                </span>
                                                <span className={`w-10 text-right text-xs tabular-nums ${delta.startsWith('+') ? 'text-green-700' : delta.startsWith('-') ? 'text-red-600' : 'text-gray-400'}`}>
                                                    {delta ? delta.replace('-', '−') : 'unrated'}
                                                </span>
                                                <svg className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${picked === g.id ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                                    <path fillRule="evenodd" d="M5.2 7.2a.75.75 0 0 1 1.06 0L10 10.94l3.74-3.74a.75.75 0 1 1 1.06 1.06l-4.27 4.27a.75.75 0 0 1-1.06 0L5.2 8.26a.75.75 0 0 1 0-1.06Z" clipRule="evenodd" />
                                                </svg>
                                            </button>
                                            {picked === g.id && (
                                                <div className="flex gap-2 px-1 pb-2 pt-1" data-testid="team-sheet-game-actions">
                                                    <a
                                                        href={`${gameUrl(g.id)}&replay=1`}
                                                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800"
                                                        data-testid="team-sheet-replay"
                                                    >
                                                        <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.3 2.84A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.27l9.34-5.89a1.5 1.5 0 0 0 0-2.54L6.3 2.84Z" /></svg>
                                                        Replay match
                                                    </a>
                                                    <a
                                                        href={gameUrl(g.id)}
                                                        className="flex flex-1 items-center justify-center rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 ring-1 ring-inset ring-gray-300 hover:bg-gray-50"
                                                    >
                                                        Final board &amp; turns
                                                    </a>
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>

                    {myTeam && !own && h2h && (
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-green-50 px-3 py-2 ring-1 ring-green-200" data-testid="team-sheet-h2h">
                            <span className="text-sm font-medium text-gray-900">You vs {team.name}</span>
                            <span className="text-sm tabular-nums">
                                {Number(h2h.played) === 0 ? (
                                    <span className="text-gray-500">Not played yet</span>
                                ) : (
                                    <>
                                        <span className="text-green-700">{Number(h2h.wins)}W</span> <span>{Number(h2h.draws)}D</span>{' '}
                                        <span className="text-red-600">{Number(h2h.losses)}L</span>
                                    </>
                                )}
                            </span>
                        </div>
                    )}
                </div>

                {!own && (
                    <div className="border-t border-gray-200 px-5 py-3">
                        <button
                            onClick={invite}
                            className="w-full rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700"
                            data-testid="team-sheet-invite"
                        >
                            Invite to a game
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
