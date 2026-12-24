'use client';

// Live games: sorted by latest move once, on load. Later updates change the
// cards in place; new games wait behind a "Show" pill so nothing jumps.

import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, nsToMs, Side, type LiveGame } from '@/lib/backend';
import { gameUrl } from '@/lib/routes';
import { BotChip } from '../BotChip';
import { RookieBadge } from '../RookieBadge';
import { Card, LinkButton, Button, Page, RatingPill, Sheet, TeamLine, durationLabel, useNow } from '../lobby/ui';

const POLL_MS = 15_000;
const LIVE_MS = 2 * 60_000;
const LIMIT = 50;

const byLatestMove = (a: LiveGame, b: LiveGame) => Number(b.last_move_at - a.last_move_at);

export function LiveGames() {
    const [games, setGames] = useState<LiveGame[] | null>(null);
    const [pending, setPending] = useState<LiveGame[]>([]);
    const [error, setError] = useState<string | null>(null);
    // By id, so the open sheet follows each poll; a game that ends or goes quiet closes it.
    const [selectedId, setSelectedId] = useState<bigint | null>(null);
    const order = useRef<bigint[] | null>(null);
    const now = useNow();

    useEffect(() => {
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const load = async () => {
            try {
                const fresh = await api().live_games(LIMIT);
                if (stopped) return;
                if (order.current === null) {
                    const sorted = [...fresh].sort(byLatestMove);
                    order.current = sorted.map((g) => g.id);
                    setGames(sorted);
                } else {
                    const known = new Set(order.current);
                    const byId = new Map(fresh.map((g) => [g.id, g]));
                    // Keep the order; drop games that finished or went quiet.
                    order.current = order.current.filter((id) => byId.has(id));
                    setGames(order.current.map((id) => byId.get(id)!));
                    setPending(fresh.filter((g) => !known.has(g.id)).sort(byLatestMove));
                }
                setError(null);
            } catch (e) {
                if (!stopped) setError(errorText(e));
            }
            if (!stopped) timer = setTimeout(load, POLL_MS);
        };
        load();
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, []);

    const selected = selectedId === null ? undefined : [...(games ?? []), ...pending].find((g) => g.id === selectedId);

    const showNew = () => {
        const merged = [...(games ?? []), ...pending].sort(byLatestMove);
        order.current = merged.map((g) => g.id);
        setGames(merged);
        setPending([]);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    return (
        <Page title="Live games">
            {pending.length > 0 && (
                <div className="sticky top-2 z-10 mb-3 flex justify-center">
                    <button type="button" onClick={showNew} data-testid="new-games-pill" className="min-h-[40px] rounded-full bg-green-600 px-4 text-sm font-semibold text-white shadow-lg">
                        {pending.length} new {pending.length === 1 ? 'game' : 'games'} · Show
                    </button>
                </div>
            )}
            {error && <p className="mb-3 text-sm text-bad">{error}</p>}
            {games === null && !error && <p className="text-sm text-gray-200">Loading live games…</p>}
            {games?.length === 0 && (
                <Card className="text-center">
                    <p className="mb-3 text-sm text-ink-2">No games are being played right now.</p>
                    <LinkButton href="/play/" className="w-full">
                        Play one yourself
                    </LinkButton>
                </Card>
            )}
            <div className="space-y-3" data-testid="live-list">
                {games?.map((g) => (
                    <LiveCard key={String(g.id)} game={g} now={now} onOpen={() => setSelectedId(g.id)} />
                ))}
            </div>
            <Sheet open={selected !== undefined} onClose={() => setSelectedId(null)} title="Live game" testId="live-info">
                {selected && <LiveInfo game={selected} now={now} />}
            </Sheet>
        </Page>
    );
}

/** Red LIVE under 2 min since the last move; afterwards a grey "No moves for N min". */
function Activity({ game, now }: { game: LiveGame; now: number }) {
    const idle = now - nsToMs(game.last_move_at);
    if (idle < LIVE_MS) {
        return (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white" data-testid="live-badge">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-surface" aria-hidden="true" /> LIVE
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-3" data-testid="idle-badge">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
            </svg>
            No moves for {durationLabel(Math.floor(idle / 60_000))}
        </span>
    );
}

/** Turn 1 → Half → last turn, with a dot per goal; turns only. */
function Progress({ game }: { game: LiveGame }) {
    const max = Math.max(1, game.max_turns);
    const pct = Math.min(100, (game.turns_played / max) * 100);
    return (
        <div>
            <div className="relative h-2 rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={game.turns_played} aria-label={`Turn ${game.turns_played} of ${max}`}>
                <div className="h-full rounded-full bg-green-600" style={{ width: `${pct}%` }} />
                <span className="absolute left-1/2 top-[-3px] h-[14px] w-px bg-gray-400" aria-hidden="true" />
                {game.goals.map((goal, i) => (
                    <span
                        key={i}
                        title={`Goal, T${goal.turn}`}
                        className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white ${goal.side === Side.Team1 ? 'bg-blue-600' : 'bg-yellow-500'}`}
                        style={{ left: `${Math.min(100, (goal.turn / max) * 100)}%` }}
                    />
                ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-ink-3">
                <span>T1</span>
                <span>Half</span>
                <span>T{max}</span>
            </div>
        </div>
    );
}

function Scorers({ game, side }: { game: LiveGame; side: Side }) {
    const turns = game.goals.filter((g) => g.side === side).map((g) => `T${g.turn}`);
    return <span className="text-[11px] text-ink-3">{turns.length ? `⚽ ${turns.join(', ')}` : ''}</span>;
}

function LiveCard({ game, now, onOpen }: { game: LiveGame; now: number; onOpen: () => void }) {
    return (
        <button type="button" onClick={onOpen} className="block w-full text-left" data-testid="live-card">
            <Card className="transition-colors hover:bg-surface-3">
                <div className="mb-3 flex items-center justify-between">
                    <Activity game={game} now={now} />
                    <span className="text-xs text-ink-3">
                        Turn {game.turns_played} of {game.max_turns}
                    </span>
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                    <div className="min-w-0">
                        <div className="line-clamp-2 break-words font-semibold leading-snug text-ink">{game.team1.name}</div>
                        <div className="flex flex-wrap items-center gap-1"><RatingPill team={game.team1} interactive={false} /><BotChip team={game.team1} /><RookieBadge team={game.team1} /></div>
                        <Scorers game={game} side={Side.Team1} />
                    </div>
                    <div className="text-2xl font-bold tabular-nums text-ink" data-testid="live-score">
                        {game.score1} – {game.score2}
                    </div>
                    <div className="min-w-0 text-right">
                        <div className="line-clamp-2 break-words font-semibold leading-snug text-ink">{game.team2.name}</div>
                        <div className="flex flex-wrap items-center justify-end gap-1"><RatingPill team={game.team2} interactive={false} /><BotChip team={game.team2} /><RookieBadge team={game.team2} /></div>
                        <Scorers game={game} side={Side.Team2} />
                    </div>
                </div>
                <div className="mt-3">
                    <Progress game={game} />
                </div>
            </Card>
        </button>
    );
}

/** Match card for one live game (13): teams with form, then watch or copy. */
function LiveInfo({ game, now }: { game: LiveGame; now: number }) {
    const url = typeof window === 'undefined' ? '' : `${window.location.origin}${gameUrl(game.id)}`;
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            toast.success('Link copied');
        } catch {
            toast.error('Could not copy the link');
        }
    };
    return (
        <div>
            <div className="mb-3 flex items-center justify-between">
                <Activity game={game} now={now} />
                <span className="text-sm font-bold tabular-nums">
                    {game.score1} – {game.score2}
                </span>
            </div>
            <div className="space-y-3 rounded-lg bg-surface-2 p-3">
                <TeamLine team={game.team1} />
                <TeamLine team={game.team2} />
            </div>
            <div className="mt-3">
                <Progress game={game} />
            </div>
            <div className="mt-4 flex gap-2">
                <LinkButton href={gameUrl(game.id)} className="flex-1" data-testid="watch-game">
                    Watch
                </LinkButton>
                <Button kind="secondary" onClick={copy}>
                    Copy link
                </Button>
            </div>
        </div>
    );
}
