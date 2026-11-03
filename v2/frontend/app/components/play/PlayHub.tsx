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
import { Button, Card, HowToPlay, NavButton, Screen } from '../lobby/ui';
import { BROWSE, CREATE, LIVE, NavLink, lobbyView, usePlayNav, type PlayView } from './nav';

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
                <Card className="mb-4 border-yellow-400 bg-yellow-50">
                    <div className="mb-3 text-gray-900">You have a game in progress.</div>
                    <a href={gameUrl(team.active_game)} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-yellow-600 px-4 text-sm font-medium text-white hover:bg-yellow-700">
                        Return to game
                    </a>
                </Card>
            )}
            <OpenLobbyCard lobby={lobby} onChange={reload} />
            {!signedIn && (
                <Card className="mb-4">
                    <div className="mb-3 text-sm text-gray-700">Sign in to play. You can browse lobbies and watch live games without an account.</div>
                    <Button className="w-full" onClick={() => setAuthOpen(true)}>
                        Sign in to play
                    </Button>
                </Card>
            )}
            {signedIn && !teamLoading && !team && (
                <Card className="mb-4">
                    <div className="mb-3 text-sm text-gray-700">Create your team on the home page to start playing.</div>
                    <NavButton to={null} kind="secondary" className="w-full">
                        Create team
                    </NavButton>
                </Card>
            )}
            <div className="space-y-3">
                <button
                    type="button"
                    onClick={quickMatch}
                    disabled={busy || (signedIn && !canPlay)}
                    data-testid="quick-match"
                    className="flex min-h-[72px] w-full flex-col items-start justify-center rounded-lg bg-green-600 px-5 py-4 text-left text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                    <span className="text-lg font-bold">{busy ? 'Finding a match…' : 'Quick match'}</span>
                    <span className="text-sm opacity-80">Join the best open lobby, or open one for others</span>
                </button>
                <HubLink to={BROWSE} title="Browse lobbies" text="Pick an opponent from open lobbies" />
                <HubLink to={CREATE} title="Create lobby" text="Public or private, with a rating range or an invite" disabled={signedIn && !canPlay} />
                <HubLink to={LIVE} title="Watch live games" text="Matches being played right now" />
            </div>
            <div className="mt-6">
                <HowToPlay />
            </div>
            <AuthModal isOpen={authOpen} initialMode="login" onClose={() => setAuthOpen(false)} />
        </Screen>
    );
}

function HubLink({ to, title, text, disabled }: { to: PlayView; title: string; text: string; disabled?: boolean }) {
    const cls = 'flex min-h-[64px] w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-5 py-3';
    const inner = (
        <>
            <span>
                <span className="block font-semibold text-gray-900">{title}</span>
                <span className="block text-sm text-gray-500">{text}</span>
            </span>
            <span aria-hidden="true" className="text-gray-500">›</span>
        </>
    );
    return disabled ? (
        <div className={`${cls} opacity-50`} aria-disabled="true">
            {inner}
        </div>
    ) : (
        <NavLink to={to} className={`${cls} hover:bg-gray-50`}>
            {inner}
        </NavLink>
    );
}
