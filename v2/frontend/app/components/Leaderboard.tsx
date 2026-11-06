"use client";

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api, errorText, formatRating, formatRatingRange, formatRatingValue, Side, type TeamView, type MonthlyStanding, type BoardFilter } from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';
import { kitFromColor, teamColorHex, DEFAULT_TEAM_COLOR } from '@/lib/kits';
import { KitShirt } from '../game/KitBadge';
import { ChainBadge } from './ChainBadge';
import { TeamSheet } from './TeamSheet';

type Tab = 'month' | 'all';

/** One row of either board: the team plus what the right column shows. */
interface Row {
    team: TeamView;
    value: string;
    /** Wins, draws, losses (this month on the monthly board). */
    wdl?: [number, number, number];
    sub?: string;
    valueClass?: string;
    /** All-time board: rating still settling, or no rated game in 30 days. */
    settling?: boolean;
    inactive?: boolean;
}

/** Small grey/amber tags after a team's record on the all-time board. */
function Tag({ kind }: { kind: 'settling' | 'inactive' | 'new' }) {
    const t = {
        settling: ['bg-amber-50 text-amber-800 ring-amber-200', 'settling', 'Rating still settling: it can move a lot in the next games'],
        inactive: ['bg-gray-100 text-gray-600 ring-gray-200', 'inactive', `No rated game in the last ${RANKED_ACTIVE_DAYS} days`],
        new: ['bg-gray-100 text-gray-600 ring-gray-200', 'no games yet', 'Has not played a rated game yet'],
    }[kind];
    return (
        <span className={`ml-1 first:ml-0 inline-flex items-center rounded px-1 text-[10px] font-medium leading-4 ring-1 ring-inset ${t[0]}`} title={t[2]}>
            {t[1]}
        </span>
    );
}

/** "12W 2D 1L" in green, grey and red. */
function Record({ wdl }: { wdl: [number, number, number] }) {
    const [w, d, l] = wdl;
    return (
        <span className="tabular-nums" title={`${w} won, ${d} drawn, ${l} lost`}>
            <span className="text-green-700">{w}W</span> <span>{d}D</span> <span className="text-red-600">{l}L</span>
        </span>
    );
}

interface LeaderboardProps {
    userTeam?: TeamView | null;
}

const SHOWN = 5;
const RANKED_ACTIVE_DAYS = 30;
const SETTLED_RANGE = 110;
const RATED_PER_PAIR_PER_DAY = 3;
const MORE = 20;

function gainText(gain: bigint | number): string {
    const g = Number(gain);
    return g > 0 ? `+${g}` : g < 0 ? `−${-g}` : '0';
}

function gainClass(gain: bigint | number): string {
    const g = Number(gain);
    return g > 0 ? 'text-green-700' : g < 0 ? 'text-red-600' : 'text-gray-500';
}

function InfoSection({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section>
            <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
            <div className="mt-1 space-y-1.5 text-sm leading-snug text-gray-600">{children}</div>
        </section>
    );
}

/** "How the leaderboard works": what the rating is and who gets a place. */
function LeaderboardInfo({ minGames, onClose }: { minGames: number; onClose: () => void }) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
            <div className="absolute inset-0 bg-black/50" onClick={onClose} />
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="leaderboard-info-title"
                data-testid="leaderboard-info"
                className="relative flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl bg-white shadow-2xl sm:mx-4 sm:rounded-xl"
            >
                <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
                    <h2 id="leaderboard-info-title" className="text-lg font-semibold text-gray-900">How the leaderboard works</h2>
                    <button onClick={onClose} className="-mr-1 rounded-md p-1 text-gray-400 hover:text-gray-600" aria-label="Close">
                        <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
                <div className="space-y-4 overflow-y-auto px-5 py-4">
                    <InfoSection title="Your rating">
                        <p>Every team starts at 1500. Win and it goes up, lose and it goes down. Beating a stronger team earns more than beating a weaker one, and a draw against a stronger team still earns a little.</p>
                        <p>
                            The rating also knows how sure it is. <span className="font-semibold text-gray-800">1650 ± 60</span> means your real level is most likely in that range.
                            New teams and teams back from a long break move fast; the range narrows as you play.
                        </p>
                        <p>
                            A <span className="font-semibold text-gray-800">?</span> after a rating means it is still settling (range above ±{SETTLED_RANGE}).
                        </p>
                    </InfoSection>
                    <InfoSection title="This month">
                        <p>Ranks teams by the rating they gained this month, so a strong team can&apos;t top it with one game.</p>
                        <ul className="list-disc space-y-1 pl-5">
                            <li>Play at least {minGames} rated games this month to get a place.</li>
                            <li>Only games played with a settled rating count towards the gain.</li>
                            <li>Equal gains: the better record wins (more wins, then more draws, then fewer losses).</li>
                            <li>A new month starts on the 1st at 00:00 UTC.</li>
                        </ul>
                    </InfoSection>
                    <InfoSection title="All time">
                        <p>Every team, by rating. Teams that haven&apos;t played yet come last. Two tags help you read it:</p>
                        <ul className="list-disc space-y-1 pl-5">
                            <li>
                                <Tag kind="settling" /> the rating is still settling (shown with a ?), so it can still move a lot.
                            </li>
                            <li>
                                <Tag kind="inactive" /> no rated game in the last {RANKED_ACTIVE_DAYS} days. These rows are greyed out.
                            </li>
                        </ul>
                        <p>Use the filters to hide either kind.</p>
                    </InfoSection>
                    <InfoSection title="Which games are rated">
                        <ul className="list-disc space-y-1 pl-5">
                            <li>Every finished game, including wins by timeout and by surrender.</li>
                            <li>Conceding before the first turn is not rated: it counts as an accidental match.</li>
                            <li>The same two teams get at most {RATED_PER_PAIR_PER_DAY} rated games against each other in 24 hours.</li>
                        </ul>
                    </InfoSection>
                    <p className="text-xs text-gray-500">Ratings use Glicko-2, the system many chess sites use. One board for every chain.</p>
                </div>
            </div>
        </div>
    );
}

// The home page board: a few lines, this month by default, all-time next to it.
// One board for every chain; the badge shows where each team plays from.
export function Leaderboard({ userTeam }: LeaderboardProps) {
    const [tab, setTab] = useState<Tab>('month');
    const [expanded, setExpanded] = useState(false);
    const [rows, setRows] = useState<Row[] | null>(null);
    const [total, setTotal] = useState(0);
    const [minGames, setMinGames] = useState(5);
    const [mine, setMine] = useState<{ rank?: bigint; month?: MonthlyStanding } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [info, setInfo] = useState(false);
    // All-time filters; both off lists every team.
    const [settledOnly, setSettledOnly] = useState(false);
    const [activeOnly, setActiveOnly] = useState(false);
    const closeInfo = useCallback(() => setInfo(false), []);
    const [opened, setOpened] = useState<TeamView | null>(null);
    const closeTeam = useCallback(() => setOpened(null), []);

    const userTeamId = userTeam?.id;
    // Bumped whenever the tab or team changes, so a late answer for the old one is dropped.
    const generation = useRef(0);
    const fetchBoard = useCallback(async () => {
        const gen = generation.current;
        const stale = () => gen !== generation.current;
        try {
            const b = api();
            const limit = BigInt(MORE);
            if (tab === 'month') {
                const [board, standing] = await Promise.all([
                    b.monthly_leaderboard(0n, limit),
                    userTeamId !== undefined ? b.team_month(userTeamId) : Promise.resolve(undefined),
                ]);
                if (stale()) return;
                setRows(board.entries.map((e) => ({
                    team: e.team,
                    value: gainText(e.gain),
                    valueClass: gainClass(e.gain),
                    wdl: [e.wins, e.draws, e.losses],
                    sub: 'this month',
                })));
                setTotal(Number(board.total));
                setMinGames(board.min_games);
                setMine(standing ? { rank: standing.rank ?? undefined, month: standing } : null);
            } else {
                const filter: BoardFilter = { settled_only: settledOnly, active_only: activeOnly };
                const [board, rank] = await Promise.all([
                    b.leaderboard(0n, limit, filter),
                    userTeamId !== undefined ? b.team_rank(userTeamId, filter) : Promise.resolve(undefined),
                ]);
                if (stale()) return;
                setRows(board.entries.map((e) => ({
                    team: e.team,
                    value: `${formatRatingValue(e.team.rating)}${e.settled ? '' : '?'}`,
                    wdl: e.team.games > 0n ? [Number(e.team.wins), Number(e.team.draws), Number(e.team.losses)] : undefined,
                    settling: !e.settled,
                    inactive: !e.active,
                })));
                setTotal(Number(board.total));
                setMine({ rank: rank ?? undefined });
            }
            setError(null);
        } catch (err) {
            if (stale()) return;
            setError(`Failed to fetch leaderboard: ${errorText(err)}`);
        }
    }, [tab, userTeamId, settledOnly, activeOnly]);

    useEffect(() => {
        generation.current += 1;
        fetchBoard();
        const t = setInterval(fetchBoard, 30_000);
        return () => clearInterval(t);
    }, [fetchBoard]);

    const toggle = (set: (f: (v: boolean) => boolean) => void) => {
        set((v) => !v);
        setRows(null);
        setMine(null);
    };

    const pick = (t: Tab) => {
        if (t === tab) return;
        setTab(t);
        setRows(null);
        setMine(null);
        setExpanded(false);
    };

    const visible = rows ? rows.slice(0, expanded ? MORE : SHOWN) : [];
    const userInList = !!userTeam && visible.some((r) => r.team.id === userTeam.id);

    // The player's own line under the top teams: their place, or why they have none yet.
    let ownRow: React.ReactNode = null;
    if (userTeam && rows && !userInList && mine) {
        let pos = '—';
        let value = '';
        let valueClass = '';
        let note: string;
        let wdl: [number, number, number] | undefined;
        if (tab === 'month') {
            const m = mine.month;
            const games = m?.games ?? 0;
            if (m && mine.rank !== undefined) {
                pos = String(mine.rank);
                value = gainText(m.gain);
                valueClass = gainClass(m.gain);
                wdl = [m.wins, m.draws, m.losses];
                note = 'this month';
            } else {
                note = `${games} of ${minGames} games this month`;
            }
        } else {
            value = formatRating(userTeam);
            wdl = userTeam.games > 0n ? [Number(userTeam.wins), Number(userTeam.draws), Number(userTeam.losses)] : undefined;
            if (mine.rank !== undefined) {
                pos = String(mine.rank);
                note = '';
            } else {
                // Only a filter can leave a team out of the all-time board.
                note = settledOnly && userTeam.provisional ? 'Hidden: rating still settling' : 'Hidden by the filter';
            }
        }
        ownRow = line({ team: userTeam, value, valueClass, wdl, sub: note || undefined }, pos, true);
    }

    function line(row: Row, pos: string, own: boolean) {
        const { team } = row;
        const kit = kitFromColor(teamColorHex(team.color, DEFAULT_TEAM_COLOR[Side.Team1]));
        const medal = !own && (pos === '1' ? 'text-yellow-600' : pos === '2' ? 'text-gray-500' : pos === '3' ? 'text-amber-700' : '');
        return (
            <li key={`${own ? 'me' : 'r'}-${String(team.id)}`} data-testid={own ? 'leaderboard-own-row' : 'leaderboard-row'}>
                <button
                    type="button"
                    onClick={() => setOpened(team)}
                    title={`Open ${team.name}'s team card`}
                    className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${own ? 'bg-green-50 ring-1 ring-green-200 hover:bg-green-100' : 'hover:bg-gray-50'} ${row.inactive && !own ? 'opacity-60' : ''}`}
                >
                <span className={`w-6 shrink-0 text-right text-sm font-bold tabular-nums ${medal || 'text-gray-500'}`}>{pos}</span>
                <KitShirt kit={kit} className="h-5 w-5 shrink-0" />
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1">
                        <span className="truncate text-sm font-medium" title={team.name}>{team.name}</span>
                        <span className="shrink-0 cursor-help text-sm" title={countryName(team.country)}>{countryFlag(team.country)}</span>
                        <ChainBadge chain={team.home_chain} className="shrink-0" />
                    </span>
                    {(row.wdl || row.sub || row.settling || row.inactive) && (
                        <span className="block text-[11px] leading-tight text-gray-500">
                            {row.wdl && <Record wdl={row.wdl} />}
                            {row.wdl && row.sub ? ' · ' : ''}
                            {row.sub}
                            {!row.wdl && !own && <Tag kind="new" />}
                            {row.wdl && row.settling && <Tag kind="settling" />}
                            {row.wdl && row.inactive && <Tag kind="inactive" />}
                        </span>
                    )}
                </span>
                {row.value && (
                    <span className={`shrink-0 text-sm font-semibold tabular-nums ${row.valueClass ?? ''}`} title={tab === 'all' ? formatRatingRange(team) : undefined}>
                        {row.value}
                    </span>
                )}
                </button>
            </li>
        );
    }

    const tabBtn = (t: Tab, label: string) => (
        <button
            role="tab"
            aria-selected={tab === t}
            onClick={() => pick(t)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${tab === t ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
        >
            {label}
        </button>
    );

    return (
        <div className="w-full max-w-md bg-white rounded-lg shadow-sm border border-gray-200 relative" data-testid="leaderboard">
            {!rows && !error && (
                <div className="h-0.5 bg-gray-200 rounded-t-lg overflow-hidden">
                    <div className="h-full bg-blue-500 animate-pulse-loading"></div>
                </div>
            )}
            <div className="p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                        <h3 className="text-base font-semibold">Leaderboard</h3>
                        <button
                            onClick={() => setInfo(true)}
                            aria-label="How the leaderboard works"
                            title="How the leaderboard works"
                            data-testid="leaderboard-info-button"
                            className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                        >
                            <svg className="h-[18px] w-[18px]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.25v3.25a.75.75 0 0 0 1.5 0V9.75A.75.75 0 0 0 10 9H9Z" clipRule="evenodd" />
                            </svg>
                        </button>
                    </div>
                    <div role="tablist" aria-label="Leaderboard period" className="flex rounded-lg bg-gray-100 p-0.5">
                        {tabBtn('month', 'This month')}
                        {tabBtn('all', 'All time')}
                    </div>
                </div>
                {tab === 'all' && (
                    <div className="mb-1 flex items-center gap-1.5" role="group" aria-label="Filter teams">
                        {([
                            ['Settled only', settledOnly, setSettledOnly],
                            [`Active in ${RANKED_ACTIVE_DAYS} days`, activeOnly, setActiveOnly],
                        ] as const).map(([label, on, set]) => (
                            <button
                                key={label}
                                type="button"
                                aria-pressed={on}
                                onClick={() => toggle(set)}
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset transition-colors ${on ? 'bg-gray-900 text-white ring-gray-900' : 'bg-white text-gray-600 ring-gray-300 hover:text-gray-900'}`}
                            >
                                {on ? '✓ ' : ''}
                                {label}
                            </button>
                        ))}
                    </div>
                )}
                {error ? (
                    <p className="py-3 text-center text-sm text-red-500">{error}</p>
                ) : !rows ? (
                    <p className="py-3 text-center text-sm text-gray-500">Loading…</p>
                ) : (
                    <ul className="flex flex-col">
                        {visible.map((r, i) => line(r, String(i + 1), false))}
                        {visible.length === 0 && (
                            <li className="py-3 text-center text-sm text-gray-500">
                                {tab === 'month'
                                    ? `No team has ${minGames} rated games this month yet.`
                                    : settledOnly || activeOnly
                                      ? 'No team matches these filters yet.'
                                      : 'No teams yet.'}
                            </li>
                        )}
                        {ownRow && (
                            <>
                                {visible.length > 0 && <li aria-hidden="true" className="my-1 border-t border-gray-100" />}
                                {ownRow}
                            </>
                        )}
                    </ul>
                )}
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-gray-500">
                    <span>
                        {tab === 'month'
                            ? `Rating gained this month · ${minGames}+ rated games`
                            : settledOnly && activeOnly
                              ? `Settled ratings · played in the last ${RANKED_ACTIVE_DAYS} days`
                              : settledOnly
                                ? 'Settled ratings only'
                                : activeOnly
                                  ? `Played in the last ${RANKED_ACTIVE_DAYS} days`
                                  : 'Every team by rating'}
                    </span>
                    {rows && total > SHOWN && (
                        <button className="shrink-0 font-semibold text-gray-700 hover:text-gray-900" onClick={() => setExpanded(!expanded)}>
                            {expanded ? 'Show less' : `Top ${Math.min(total, MORE)}`}
                        </button>
                    )}
                </div>
            </div>
            {info && <LeaderboardInfo minGames={minGames} onClose={closeInfo} />}
            {opened && <TeamSheet team={opened} myTeam={userTeam} onClose={closeTeam} />}
        </div>
    );
}
