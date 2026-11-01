'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, formatElo, ok, type ChallengeView } from '@/lib/backend';
import { useSession } from '@/app/session';
import { countryFlag } from '@/lib/countries';
import { gameUrl } from '@/lib/routes';
import { ChainBadge } from './ChainBadge';

const POLL_MS = 10_000;

// Public share-link challenges waiting for an opponent.
export const OpenChallenges: React.FC<{ className?: string }> = ({ className = '' }) => {
    const { team, ensureSignedIn } = useSession();
    const [items, setItems] = useState<ChallengeView[]>([]);
    const [joining, setJoining] = useState<string | null>(null);

    useEffect(() => {
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            try {
                const list = await api().open_challenges(20n);
                if (!stopped) setItems(list);
            } catch (e) {
                console.error('Open challenges failed:', e);
            }
            if (!stopped) timer = setTimeout(poll, POLL_MS);
        };
        poll();
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, []);

    const join = useCallback(
        async (c: ChallengeView) => {
            setJoining(c.code);
            try {
                await ensureSignedIn();
                window.location.href = gameUrl(ok(await api().accept_challenge(c.code)));
            } catch (e) {
                toast.error(errorText(e), { position: 'top-center', autoClose: 5000 });
                setJoining(null);
            }
        },
        [ensureSignedIn],
    );

    if (items.length === 0) return null;
    return (
        <div className={`w-full bg-white rounded-lg shadow-sm border border-gray-200 ${className}`}>
            <div className="px-4 pt-3 pb-1">
                <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Open challenges</h3>
            </div>
            <ul className="divide-y divide-gray-100">
                {items.map((c) => {
                    const mine = team?.id === c.host.id;
                    const tooWeak = c.min_elo !== undefined && team !== null && team.elo < c.min_elo;
                    return (
                        <li key={c.code} className="px-4 py-2 flex items-center justify-between gap-3 text-black">
                            <div className="min-w-0">
                                <div className="font-medium truncate">
                                    {countryFlag(c.host.country)} {c.host.name} <ChainBadge chain={c.host.home_chain} />
                                </div>
                                <div className="text-xs text-gray-500">
                                    ELO {formatElo(c.host.elo)}
                                    {c.min_elo !== undefined && ` · needs ${formatElo(c.min_elo)}+`}
                                </div>
                            </div>
                            {mine ? (
                                <span className="text-xs text-gray-500">Yours</span>
                            ) : (
                                <button
                                    onClick={() => join(c)}
                                    disabled={joining !== null || !team || team.active_game !== undefined || tooWeak}
                                    title={!team ? 'Sign in and create a team to join' : tooWeak ? 'Your ELO is too low' : undefined}
                                    className="bg-green-600 text-white px-3 py-1 rounded-lg text-sm hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {joining === c.code ? 'Joining...' : 'Join'}
                                </button>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};
