'use client';

// First step of the Play modal: a pitch banner with what's happening now,
// Quick match as the one main action, Browse and Create as plain secondary buttons.

import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok, type Lobby } from '@/lib/backend';
import { gameUrl } from '@/lib/routes';
import { useSession } from '@/app/session';
import { AuthModal } from '../AuthModal';
import { OpenLobbyCard } from '../lobby/OpenLobbyCard';
import { Button, Card, Crest, NavButton, RatingPill, Screen } from '../lobby/ui';
import { BROWSE, CREATE, lobbyView, usePlayNav } from './nav';

export function PlayHub({ lobby, reload }: { lobby: Lobby | null; reload: () => void }) {
    const { session, isConnected, team, teamLoading, ensureSignedIn } = useSession();
    const { go } = usePlayNav();
    const [busy, setBusy] = useState(false);
    const [authOpen, setAuthOpen] = useState(false);
    const signedIn = Boolean(session) || isConnected;
    const canPlay = signedIn && Boolean(team) && team?.active_game === undefined;

    // What's happening right now, for the banner and the Browse tile.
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
        <Screen title="Play" back={null} banner={<Banner liveNow={liveNow} openLobbies={openLobbies} />}>
            {team && (
                <div className="mb-3 flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2 text-sm" data-testid="playing-as">
                    <Crest name={team.name} size={28} />
                    <span className="text-gray-500">Playing as</span>
                    <span className="truncate font-bold text-black">{team.name}</span>
                    <RatingPill team={team} className="ml-auto" />
                </div>
            )}
            {team?.active_game !== undefined && (
                <Card className="mb-3 border-yellow-400 bg-yellow-50">
                    <div className="mb-3 text-gray-900">⏱️ You have a game in progress.</div>
                    <a href={gameUrl(team.active_game)} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-yellow-600 px-4 text-sm font-medium text-white hover:bg-yellow-700">
                        Return to game
                    </a>
                </Card>
            )}
            <OpenLobbyCard lobby={lobby} onChange={reload} />
            {!signedIn && (
                <Card className="mb-3">
                    <div className="mb-3 text-sm text-gray-700">👋 Sign in to play. You can browse lobbies without an account.</div>
                    <Button className="w-full" onClick={() => setAuthOpen(true)}>
                        Sign in to play
                    </Button>
                </Card>
            )}
            {signedIn && !teamLoading && !team && (
                <Card className="mb-3">
                    <div className="mb-3 text-sm text-gray-700">🛡️ Create your team on the home page to start playing.</div>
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
                className="group flex min-h-[64px] w-full items-center gap-3 rounded-xl bg-gradient-to-b from-green-500 to-green-700 px-4 py-3 text-left text-white shadow-[0_4px_0_0_#14532d] transition-transform hover:brightness-110 active:translate-y-[3px] active:shadow-[0_1px_0_0_#14532d] disabled:cursor-not-allowed disabled:opacity-50"
            >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/20 text-2xl transition-transform group-hover:rotate-180" aria-hidden="true">
                    ⚽
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-lg font-extrabold uppercase tracking-wide">{busy ? 'Finding a match…' : 'Quick match'}</span>
                    <span className="block text-xs text-green-50">Jump into the best open lobby</span>
                </span>
                <span className="text-2xl" aria-hidden="true">
                    ⚡
                </span>
            </button>
            <div className="mt-3 grid grid-cols-2 gap-2">
                <NavButton to={BROWSE} kind="secondary" className="gap-2">
                    <span aria-hidden="true">🔍</span> Browse lobbies
                </NavButton>
                {signedIn && !canPlay ? (
                    <Button kind="secondary" disabled className="gap-2">
                        <span aria-hidden="true">➕</span> Create game
                    </Button>
                ) : (
                    <NavButton to={CREATE} kind="secondary" className="gap-2">
                        <span aria-hidden="true">➕</span> Create game
                    </NavButton>
                )}
            </div>
            <AuthModal isOpen={authOpen} initialMode="login" onClose={() => setAuthOpen(false)} />
        </Screen>
    );
}

/** A little pitch: grass stripes, the halfway line, two players and a bouncing ball. */
function Banner({ liveNow, openLobbies }: { liveNow: number | null; openLobbies: number | null }) {
    return (
        <div
            className="relative h-[150px] overflow-hidden text-white"
            style={{ background: 'repeating-linear-gradient(90deg, #15803d 0 36px, #16a34a 36px 72px)' }}
            data-testid="play-banner"
        >
            {/* pitch lines */}
            <div className="absolute inset-2 rounded-md border-2 border-white/50" aria-hidden="true" />
            <div className="absolute bottom-2 left-1/2 top-2 w-0.5 -translate-x-1/2 bg-white/50" aria-hidden="true" />
            <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/50" aria-hidden="true" />
            {/* players and ball */}
            <img src="/Player1.png" alt="" className="play-run absolute bottom-3 left-[14%] h-20 w-20 drop-shadow-lg" />
            <img src="/Player2.png" alt="" className="play-run-late absolute bottom-3 right-[14%] h-20 w-20 -scale-x-100 drop-shadow-lg" />
            <img src="/ball.svg" alt="" className="play-ball absolute bottom-6 left-1/2 h-7 w-7 rounded-full bg-white p-0.5 shadow-md" />
            {/* title and what's happening now */}
            <div className="absolute left-4 top-3">
                <h1 className="text-2xl font-extrabold tracking-wide drop-shadow">Kick off!</h1>
            </div>
            <div className="absolute bottom-2 left-0 right-0 flex justify-center gap-2 text-[11px] font-semibold">
                {liveNow !== null && liveNow > 0 && (
                    <a href="/live/" className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2 py-0.5 hover:bg-black/60">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
                        {liveNow} live now
                    </a>
                )}
                {openLobbies !== null && openLobbies > 0 && <span className="rounded-full bg-black/40 px-2 py-0.5">🏟️ {openLobbies} waiting for a rival</span>}
            </div>
        </div>
    );
}
