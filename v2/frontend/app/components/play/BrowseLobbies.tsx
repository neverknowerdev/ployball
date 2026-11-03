'use client';

// Browse step of the Play modal: public lobbies newest first with their age,
// and invites for my team.

import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok, type LobbyList, type LobbyView } from '@/lib/backend';
import { useSession } from '@/app/session';
import { Button, Card, NavButton, Screen, TeamLine, createdAgo, ratingFits, ratingRangeLabel, useNow } from '../lobby/ui';
import { CREATE, lobbyView, usePlayNav } from './nav';

type Filter = 'fits' | 'all' | 'invites';
const POLL_MS = 10_000;

export function BrowseLobbies() {
    const { team, session, isConnected, ensureSignedIn } = useSession();
    const { go } = usePlayNav();
    const [list, setList] = useState<LobbyList | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<Filter>('fits');
    const [joining, setJoining] = useState<string | null>(null);
    const now = useNow();

    // Re-read with the session key once signed in: invites depend on the caller.
    useEffect(() => {
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const load = async () => {
            try {
                const l = await api().list_lobbies();
                if (stopped) return;
                setList(l);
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
    }, [session?.user.id]);

    const join = async (l: LobbyView) => {
        if (!session && !isConnected) {
            go(lobbyView(l.code));
            return;
        }
        setJoining(l.code);
        try {
            await ensureSignedIn();
            ok(await api().join_lobby(l.code));
            setJoining(null);
            go(lobbyView(l.code));
        } catch (e) {
            toast.error(errorText(e));
            setJoining(null);
        }
    };

    const shown: LobbyView[] = !list
        ? []
        : filter === 'invites'
          ? list.invites
          : filter === 'fits' && team
            ? list.lobbies.filter((l) => ratingFits(l, team.rating))
            : list.lobbies;
    const chips: [Filter, string][] = [
        ['fits', 'Fits my rating'],
        ['all', 'All'],
        ['invites', `Invites${list?.invites.length ? ` (${list.invites.length})` : ''}`],
    ];

    return (
        <Screen title="Browse lobbies" right={<NavButton to={CREATE} kind="secondary" className="min-h-[36px] px-3 py-1">Create</NavButton>}>
            <div className="mb-4 flex gap-2" role="tablist">
                {chips.map(([key, label]) => (
                    <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={filter === key}
                        onClick={() => setFilter(key)}
                        className={`min-h-[40px] rounded-full px-4 text-sm ${filter === key ? 'bg-green-600 font-medium text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
            {!list && !error && <p className="text-sm text-gray-500">Loading lobbies…</p>}
            {list && shown.length === 0 && (
                <Card className="text-center">
                    <p className="mb-3 text-sm text-gray-700">
                        {filter === 'invites' ? 'No invites for your team right now.' : filter === 'fits' && list.lobbies.length ? 'No open lobby fits your rating right now.' : 'No open lobbies right now.'}
                    </p>
                    <NavButton to={CREATE} className="w-full">
                        Create a lobby
                    </NavButton>
                </Card>
            )}
            <div className="space-y-3" data-testid="lobby-list">
                {shown.map((l) => {
                    const fits = !team || ratingFits(l, team.rating);
                    return (
                        <Card key={l.code} testId="lobby-item">
                            <TeamLine team={l.host} />
                            <div className="mt-3 flex items-center justify-between gap-2">
                                <div className="text-xs text-gray-500">
                                    <div>{createdAgo(l.created_at, now)}</div>
                                    <div>
                                        {l.invited ? 'Invite for your team' : ratingRangeLabel(l)}
                                        {!fits && ' · outside your rating'}
                                    </div>
                                </div>
                                <Button onClick={() => join(l)} disabled={joining !== null || !fits} className="shrink-0 px-6">
                                    {joining === l.code ? 'Joining…' : 'Join'}
                                </Button>
                            </div>
                        </Card>
                    );
                })}
            </div>
        </Screen>
    );
}
