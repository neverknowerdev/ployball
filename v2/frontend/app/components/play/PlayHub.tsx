'use client';

// First step of the Play modal, on the home page's grid: Quick match as the one main action,
// Browse and Create as plain secondary buttons, and what's happening now.

import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok, type Lobby } from '@/lib/backend';
import { gameUrl } from '@/lib/routes';
import { useSession } from '@/app/session';
import { useAuthFlow } from '../AuthFlow';
import { OpenLobbyCard } from '../lobby/OpenLobbyCard';
import { RookieBadge } from '../RookieBadge';
import { Button, Card, Crest, NavButton, RatingPill, Screen } from '../lobby/ui';
import { BROWSE, CREATE, lobbyView, usePlayNav } from './nav';
import { VsBot } from './VsBot';

export function PlayHub({ lobby, reload }: { lobby: Lobby | null; reload: () => void }) {
    const { session, isConnected, team, teamLoading, ensureSignedIn } = useSession();
    const { go } = usePlayNav();
    const [busy, setBusy] = useState(false);
    const { openSignIn } = useAuthFlow();
    const signedIn = Boolean(session) || isConnected;
    const canPlay = signedIn && Boolean(team) && team?.active_game === undefined;

    // What's happening right now, shown under the buttons.
    const [liveNow, setLiveNow] = useState<number | null>(null);
    const [openLobbies, setOpenLobbies] = useState<number | null>(null);
    useEffect(() => {
        let stopped = false;
        api().live_games(50).then((g) => !stopped && setLiveNow(g.length)).catch(() => {});
        api().list_lobbies().then((l) => !stopped && setOpenLobbies(l.lobbies.length)).catch(() => {});
        return () => {
            stopped = true;
        };
    }, []);

    const quickMatch = async () => {
        if (!signedIn) return openSignIn();
        setBusy(true);
        try {
            await ensureSignedIn();
            const r = ok(await api().quick_match());
            setBusy(false);
            go(r.__kind__ === 'Joined' ? lobbyView(r.Joined.code) : lobbyView(r.Created.code, true));
        } catch (e) {
            toast.error(errorText(e));
            setBusy(false);
        }
    };

    return (
        <Screen title="Play" back={null}>
            {team && (
                <div className="mb-3 flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm" data-testid="playing-as">
                    <Crest name={team.name} size={28} />
                    <span className="shrink-0 text-white/60">Playing as</span>
                    <span className="min-w-0 truncate font-bold text-white" title={team.name}>{team.name}</span>
                    <RookieBadge team={team} />
                    <RatingPill team={team} className="ml-auto" />
                </div>
            )}
            {team?.active_game !== undefined && (
                <Card className="mb-3 border-yellow-400 bg-warn-soft">
                    <div className="mb-3 text-ink">⏱️ You have a game in progress.</div>
                    <a href={gameUrl(team.active_game)} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-yellow-600 px-4 text-sm font-medium text-white hover:bg-yellow-700">
                        Return to game
                    </a>
                </Card>
            )}
            <OpenLobbyCard lobby={lobby} onChange={reload} />
            {signedIn && !teamLoading && !team && (
                <Card className="mb-3">
                    <div className="mb-3 text-sm text-ink-2">🛡️ Create your team on the home page to start playing.</div>
                    <NavButton to={null} kind="secondary" className="w-full">
                        Create team
                    </NavButton>
                </Card>
            )}
            <button
                type="button"
                onClick={quickMatch}
                disabled={busy || (signedIn && !canPlay)}
                data-testid="quick-match"
                className="group flex min-h-[64px] w-full items-center gap-3 rounded-xl bg-green-600 px-4 py-3 text-left text-white shadow-[0_4px_0_0_#14532d] transition-transform hover:bg-green-500 active:translate-y-[3px] active:shadow-[0_1px_0_0_#14532d] disabled:cursor-not-allowed disabled:opacity-60"
            >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/20 text-2xl transition-transform group-hover:rotate-180" aria-hidden="true">
                    ⚽
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-lg font-extrabold uppercase tracking-wide">{busy ? 'Finding a match…' : 'Quick match'}</span>
                    <span className="block text-xs text-green-50">{signedIn ? 'Jump into the best open lobby' : 'Sign in, then jump into a lobby'}</span>
                </span>
                <span className="text-2xl" aria-hidden="true">
                    ⚡
                </span>
            </button>
            <div className="mt-3 grid grid-cols-2 gap-2">
                <NavButton to={BROWSE} kind="secondary" className="gap-2 !border-white/25 !bg-white/5 !text-white hover:!bg-white/10">
                    <span aria-hidden="true">🔍</span> Browse lobbies
                </NavButton>
                {signedIn && !canPlay ? (
                    <Button kind="secondary" disabled className="gap-2">
                        <span aria-hidden="true">➕</span> Create game
                    </Button>
                ) : (
                    <NavButton to={CREATE} kind="secondary" className="gap-2 !border-white/25 !bg-white/5 !text-white hover:!bg-white/10">
                        <span aria-hidden="true">➕</span> Create game
                    </NavButton>
                )}
            </div>
            <VsBot signedIn={signedIn} disabled={signedIn && !canPlay} />
            <a href="/practice/" data-testid="practice-bot" className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/25 bg-white/5 px-4 text-sm font-semibold text-white hover:bg-white/10">
                <span aria-hidden="true">🤖</span> Practice vs bot · no rating, no timer
            </a>
            {(!!liveNow || !!openLobbies) && (
                <div className="mt-4 flex justify-center gap-4 text-xs text-white/60">
                    {!!liveNow && (
                        <a href="/live/" className="inline-flex items-center gap-1 hover:text-white hover:underline">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" aria-hidden="true" />
                            {liveNow} live now
                        </a>
                    )}
                    {!!openLobbies && <span>🏟️ {openLobbies} open {openLobbies === 1 ? 'lobby' : 'lobbies'}</span>}
                </div>
            )}
        </Screen>
    );
}

