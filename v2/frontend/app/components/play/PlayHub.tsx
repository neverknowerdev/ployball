'use client';

// First step of the Play modal: quick match, browse, create, watch, and the
// open-lobby card.

import { useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok, type Lobby } from '@/lib/backend';
import { gameUrl } from '@/lib/routes';
import { useSession } from '@/app/session';
import { AuthModal } from '../AuthModal';
import { OpenLobbyCard } from '../lobby/OpenLobbyCard';
import { Button, Card, NavButton, Screen } from '../lobby/ui';
import { BROWSE, CREATE, lobbyView, usePlayNav } from './nav';

export function PlayHub({ lobby, reload }: { lobby: Lobby | null; reload: () => void }) {
    const { session, isConnected, team, teamLoading, ensureSignedIn } = useSession();
    const { go } = usePlayNav();
    const [busy, setBusy] = useState(false);
    const [authOpen, setAuthOpen] = useState(false);
    const signedIn = Boolean(session) || isConnected;
    const canPlay = signedIn && Boolean(team) && team?.active_game === undefined;

    const quickMatch = async () => {
        if (!signedIn) return setAuthOpen(true);
        setBusy(true);
        try {
            await ensureSignedIn();
            const r = ok(await api().quick_match());
            setBusy(false);
            go(lobbyView(r.__kind__ === 'Joined' ? r.Joined.code : r.Created.code));
        } catch (e) {
            toast.error(errorText(e));
            setBusy(false);
        }
    };

    return (
        <Screen title="Play" back={null}>
            {team?.active_game !== undefined && (
                <Card className="mb-3 border-yellow-400 bg-yellow-50">
                    <div className="mb-3 text-gray-900">You have a game in progress.</div>
                    <a href={gameUrl(team.active_game)} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-yellow-600 px-4 text-sm font-medium text-white hover:bg-yellow-700">
                        Return to game
                    </a>
                </Card>
            )}
            <OpenLobbyCard lobby={lobby} onChange={reload} />
            {!signedIn && (
                <Card className="mb-3">
                    <div className="mb-3 text-sm text-gray-700">Sign in to play. You can browse lobbies without an account.</div>
                    <Button className="w-full" onClick={() => setAuthOpen(true)}>
                        Sign in to play
                    </Button>
                </Card>
            )}
            {signedIn && !teamLoading && !team && (
                <Card className="mb-3">
                    <div className="mb-3 text-sm text-gray-700">Create your team on the home page to start playing.</div>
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
                className="flex min-h-[56px] w-full flex-col items-center justify-center rounded-lg bg-green-600 px-5 py-3 text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
                <span className="text-lg font-bold">{busy ? 'Finding a match…' : 'Quick match'}</span>
                <span className="text-xs opacity-90">Join the best open lobby, or open one for others</span>
            </button>
            <div className="mt-3 grid grid-cols-2 gap-2">
                <NavButton to={BROWSE} kind="secondary">
                    Browse lobbies
                </NavButton>
                {signedIn && !canPlay ? (
                    <Button kind="secondary" disabled>
                        Create game
                    </Button>
                ) : (
                    <NavButton to={CREATE} kind="secondary">
                        Create game
                    </NavButton>
                )}
            </div>
            <AuthModal isOpen={authOpen} initialMode="login" onClose={() => setAuthOpen(false)} />
        </Screen>
    );
}
