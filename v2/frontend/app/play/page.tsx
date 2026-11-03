'use client';

// Play hub: quick match, browse, create, watch, and the open-lobby card.

import { useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok } from '@/lib/backend';
import { gameUrl, lobbyPath } from '@/lib/routes';
import { useSession } from '../session';
import { AuthModal } from '../components/AuthModal';
import { OpenLobbyCard, useMyLobby } from '../components/lobby/OpenLobbyCard';
import { Button, Card, HowToPlay, Screen } from '../components/lobby/ui';

export default function PlayPage() {
    const { session, isConnected, team, teamLoading, ensureSignedIn } = useSession();
    const { lobby, reload } = useMyLobby();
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
            window.location.href = lobbyPath(r.__kind__ === 'Joined' ? r.Joined.code : r.Created.code);
        } catch (e) {
            toast.error(errorText(e));
            setBusy(false);
        }
    };

    return (
        <Screen title="Play">
            {team?.active_game !== undefined && (
                <Card className="mb-4 border-[#FBBF24]/50">
                    <div className="mb-3 text-white">You have a game in progress.</div>
                    <a href={gameUrl(team.active_game)} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#FBBF24] px-4 text-sm font-semibold text-[#2A1D00]">
                        Return to game
                    </a>
                </Card>
            )}
            <OpenLobbyCard lobby={lobby} onChange={reload} />
            {!signedIn && (
                <Card className="mb-4">
                    <div className="mb-3 text-sm text-[#D5E2DA]">Sign in to play. You can browse lobbies and watch live games without an account.</div>
                    <Button className="w-full" onClick={() => setAuthOpen(true)}>
                        Sign in to play
                    </Button>
                </Card>
            )}
            {signedIn && !teamLoading && !team && (
                <Card className="mb-4">
                    <div className="mb-3 text-sm text-[#D5E2DA]">Create your team on the home page to start playing.</div>
                    <a href="/" className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-white/10 text-sm">Create team</a>
                </Card>
            )}
            <div className="space-y-3">
                <button
                    type="button"
                    onClick={quickMatch}
                    disabled={busy || (signedIn && !canPlay)}
                    data-testid="quick-match"
                    className="flex min-h-[72px] w-full flex-col items-start justify-center rounded-2xl bg-[#22C55E] px-5 py-4 text-left text-[#06240F] transition-colors hover:bg-[#34D36C] disabled:cursor-not-allowed disabled:opacity-50"
                >
                    <span className="text-lg font-bold">{busy ? 'Finding a match…' : 'Quick match'}</span>
                    <span className="text-sm opacity-80">Join the best open lobby, or open one for others</span>
                </button>
                <HubLink href="/lobbies/" title="Browse lobbies" text="Pick an opponent from open lobbies" />
                <HubLink href="/lobby/new/" title="Create lobby" text="Public or private, with an Rating range or an invite" disabled={signedIn && !canPlay} />
                <HubLink href="/live/" title="Watch live games" text="Matches being played right now" />
            </div>
            <div className="mt-6">
                <HowToPlay />
            </div>
            <AuthModal isOpen={authOpen} initialMode="login" onClose={() => setAuthOpen(false)} />
        </Screen>
    );
}

function HubLink({ href, title, text, disabled }: { href: string; title: string; text: string; disabled?: boolean }) {
    const cls = 'flex min-h-[64px] w-full items-center justify-between rounded-2xl border border-white/10 bg-[#16261D] px-5 py-3';
    const inner = (
        <>
            <span>
                <span className="block font-semibold text-white">{title}</span>
                <span className="block text-sm text-[#A9BCB1]">{text}</span>
            </span>
            <span aria-hidden="true" className="text-[#A9BCB1]">›</span>
        </>
    );
    return disabled ? (
        <div className={`${cls} opacity-50`} aria-disabled="true">
            {inner}
        </div>
    ) : (
        <a href={href} className={`${cls} hover:bg-[#1B2E23]`}>
            {inner}
        </a>
    );
}
