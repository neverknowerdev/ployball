"use client";

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api, errorText, formatRating, formatRatingRange, Side, type TeamView, type MonthlyStanding } from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';
import { kitFromColor, teamColorHex, DEFAULT_TEAM_COLOR } from '@/lib/kits';
import { KitShirt } from '../game/KitBadge';
import { ChainBadge } from './ChainBadge';

type Tab = 'month' | 'all';

/** One row of either board: the team plus what the right column shows. */
interface Row {
    team: TeamView;
    value: string;
    /** Wins, draws, losses (this month on the monthly board). */
    wdl?: [number, number, number];
    sub?: string;
    valueClass?: string;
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
const MORE = 20;

function gainText(gain: bigint | number): string {
    const g = Number(gain);
    return g > 0 ? `+${g}` : g < 0 ? `−${-g}` : '0';
}

function gainClass(gain: bigint | number): string {
    const g = Number(gain);
    return g > 0 ? 'text-green-700' : g < 0 ? 'text-red-600' : 'text-gray-500';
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
                const [teams, count, rank] = await Promise.all([
                    b.leaderboard(0n, limit),
                    b.ranked_teams(),
                    userTeamId !== undefined ? b.team_rank(userTeamId) : Promise.resolve(undefined),
                ]);
                if (stale()) return;
                setRows(teams.map((t) => ({ team: t, value: formatRating(t), wdl: [Number(t.wins), Number(t.draws), Number(t.losses)] })));
                setTotal(Number(count));
                setMine({ rank: rank ?? undefined });
            }
            setError(null);
        } catch (err) {
            if (stale()) return;
            setError(`Failed to fetch leaderboard: ${errorText(err)}`);
        }
    }, [tab, userTeamId]);

    useEffect(() => {
        generation.current += 1;
        fetchBoard();
        const t = setInterval(fetchBoard, 30_000);
        return () => clearInterval(t);
    }, [fetchBoard]);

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
        } else if (mine.rank !== undefined) {
            pos = String(mine.rank);
            value = formatRating(userTeam);
            wdl = [Number(userTeam.wins), Number(userTeam.draws), Number(userTeam.losses)];
            note = '';
        } else {
            value = formatRating(userTeam);
            note = userTeam.provisional ? 'Unranked: rating still settling' : 'Unranked: play a rated game to get back on';
        }
        ownRow = line({ team: userTeam, value, valueClass, wdl, sub: note }, pos, true);
    }

    function line(row: Row, pos: string, own: boolean) {
        const { team } = row;
        const kit = kitFromColor(teamColorHex(team.color, DEFAULT_TEAM_COLOR[Side.Team1]));
        const medal = !own && (pos === '1' ? 'text-yellow-600' : pos === '2' ? 'text-gray-500' : pos === '3' ? 'text-amber-700' : '');
        return (
            <li
                key={`${own ? 'me' : 'r'}-${String(team.id)}`}
                className={`flex items-center gap-2 rounded-md px-1.5 py-1.5 ${own ? 'bg-green-50 ring-1 ring-green-200' : ''}`}
                data-testid={own ? 'leaderboard-own-row' : 'leaderboard-row'}
            >
                <span className={`w-6 shrink-0 text-right text-sm font-bold tabular-nums ${medal || 'text-gray-500'}`}>{pos}</span>
                <KitShirt kit={kit} className="h-5 w-5 shrink-0" />
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1">
                        <span className="truncate text-sm font-medium" title={team.name}>{team.name}</span>
                        <span className="shrink-0 cursor-help text-sm" title={countryName(team.country)}>{countryFlag(team.country)}</span>
                        <ChainBadge chain={team.home_chain} className="shrink-0" />
                    </span>
                    {(row.wdl || row.sub) && (
                        <span className="block text-[11px] leading-tight text-gray-500">
                            {row.wdl && <Record wdl={row.wdl} />}
                            {row.wdl && row.sub ? ' · ' : ''}
                            {row.sub}
                        </span>
                    )}
                </span>
                {row.value && (
                    <span className={`shrink-0 text-sm font-semibold tabular-nums ${row.valueClass ?? ''}`} title={tab === 'all' ? formatRatingRange(team) : undefined}>
                        {row.value}
                    </span>
                )}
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
                    <h3 className="text-base font-semibold">Leaderboard</h3>
                    <div role="tablist" aria-label="Leaderboard period" className="flex rounded-lg bg-gray-100 p-0.5">
                        {tabBtn('month', 'This month')}
                        {tabBtn('all', 'All time')}
                    </div>
                </div>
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
                                    : 'No ranked teams yet. Play a few rated games to get a place.'}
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
                            : 'Settled ratings · played in the last 30 days'}
                    </span>
                    {rows && total > SHOWN && (
                        <button className="shrink-0 font-semibold text-gray-700 hover:text-gray-900" onClick={() => setExpanded(!expanded)}>
                            {expanded ? 'Show less' : `Top ${Math.min(total, MORE)}`}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
