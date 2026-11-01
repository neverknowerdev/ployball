'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { api, errorText, formatElo, ChallengeStatus, ok, type ChallengeView } from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';
import { homeChainName } from '@/lib/chains';
import { gameUrl } from '@/lib/routes';
import { useSession } from '../session';
import { AuthModal } from '../components/AuthModal';
import { ChainBadge } from '../components/ChainBadge';
import '../theme.css';

const POLL_MS = 5000;

export default function ChallengePage() {
    const code = useSearchParams().get('code')?.trim() ?? '';
    const { team, teamLoading, session, isConnected, ensureSignedIn } = useSession();
    const [challenge, setChallenge] = useState<ChallengeView | null | undefined>(undefined);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [joining, setJoining] = useState(false);
    const [authOpen, setAuthOpen] = useState(false);

    // Re-read the challenge while it is open: it can be accepted, cancelled or expire.
    useEffect(() => {
        if (!code) {
            setChallenge(null);
            return;
        }
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            let again = true;
            try {
                const c = await api().get_challenge(code);
                if (stopped) return;
                setChallenge(c);
                setLoadError(null);
                again = c?.status === ChallengeStatus.Open;
            } catch (e) {
                if (!stopped) setLoadError(errorText(e));
            }
            if (!stopped && again) timer = setTimeout(poll, POLL_MS);
        };
        poll();
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, [code]);

    const signedIn = Boolean(session) || isConnected;
    const isHost = Boolean(team && challenge && team.id === challenge.host.id);
    const tooWeak = Boolean(team && challenge?.min_elo !== undefined && team.elo < challenge.min_elo);

    const accept = useCallback(async () => {
        setJoining(true);
        try {
            await ensureSignedIn();
            window.location.href = gameUrl(ok(await api().accept_challenge(code)));
        } catch (e) {
            toast.error(errorText(e), { position: 'top-center', autoClose: 5000 });
            setJoining(false);
        }
    }, [code, ensureSignedIn]);

    let body;
    if (challenge === undefined) {
        body = loadError ? <p className="text-red-500 text-sm">{loadError}</p> : <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto" />;
    } else if (challenge === null) {
        body = <Notice title="Challenge not found" text="This link is not valid. Ask your opponent for a new one." />;
    } else {
        const h = challenge.host;
        const card = (
            <div className="mb-4">
                <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Challenge from</div>
                <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xl font-bold truncate">{h.name}</h2>
                    <span className="text-sm font-semibold text-white bg-blue-600 px-2 py-1 rounded-md">ELO {formatElo(h.elo)}</span>
                </div>
                <div className="text-xs text-gray-600 mt-1 flex items-center gap-1" title={`${countryName(h.country)} · plays from ${homeChainName(h.home_chain)}`}>
                    {countryFlag(h.country)} <ChainBadge chain={h.home_chain} />
                </div>
                <div className="text-sm text-gray-700 mt-2">
                    {String(h.games)} matches · {String(h.wins)}W {String(h.draws)}D {String(h.losses)}L
                </div>
                {challenge.min_elo !== undefined && <div className="text-sm mt-2">Requires ELO {formatElo(challenge.min_elo)} or more</div>}
            </div>
        );
        if (challenge.status === ChallengeStatus.Accepted) {
            body = (
                <>
                    {card}
                    {challenge.game_id !== undefined && (team?.active_game === challenge.game_id || isHost) ? (
                        <a href={gameUrl(challenge.game_id)} className="block text-center bg-yellow-600 text-white px-4 py-2 rounded-lg hover:bg-yellow-700">Open the game</a>
                    ) : (
                        <p className="text-sm text-gray-600">This challenge has already been accepted and the game has started.</p>
                    )}
                </>
            );
        } else if (challenge.status === ChallengeStatus.Cancelled) {
            body = <Notice title="Challenge cancelled" text={`${h.name} withdrew this challenge.`} />;
        } else if (challenge.status === ChallengeStatus.Expired) {
            body = <Notice title="Challenge expired" text="Challenges stay open for 24 hours. Ask for a new link." />;
        } else {
            body = (
                <>
                    {card}
                    {!signedIn ? (
                        <>
                            <p className="text-sm text-gray-600 mb-3">Sign in to accept this challenge.</p>
                            <button onClick={() => setAuthOpen(true)} className="w-full bg-black text-white px-4 py-2 rounded-lg hover:bg-gray-800 font-semibold">Sign in</button>
                        </>
                    ) : teamLoading ? (
                        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600 mx-auto" />
                    ) : !team ? (
                        <p className="text-sm text-gray-600">
                            You need a team to play. <a href="/" className="text-blue-600 underline">Create one</a>, then come back to this link.
                        </p>
                    ) : isHost ? (
                        <p className="text-sm text-gray-600">This is your own challenge. Send the link to your opponent; the game opens when they accept.</p>
                    ) : team.active_game !== undefined ? (
                        <a href={gameUrl(team.active_game)} className="block text-center bg-yellow-600 text-white px-4 py-2 rounded-lg hover:bg-yellow-700">Finish your current game first</a>
                    ) : tooWeak ? (
                        <p className="text-sm text-red-500">Your team (ELO {formatElo(team.elo)}) is below the minimum for this challenge.</p>
                    ) : (
                        <button onClick={accept} disabled={joining} className="w-full bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 font-semibold disabled:opacity-50">
                            {joining ? 'Starting...' : `Accept as ${team.name}`}
                        </button>
                    )}
                </>
            );
        }
    }

    return (
        <div className="min-h-screen w-full flex flex-col items-center p-4 font-sans mini-app-theme">
            <a href="/" className="mb-6">
                <img src="/logo2.png" alt="PloyBall Logo" className="w-[160px]" />
            </a>
            <div className="w-full max-w-md bg-white rounded-lg shadow-sm border border-gray-200 p-6 text-black">{body}</div>
            <a href="/" className="mt-4 text-sm text-gray-300 hover:text-white underline">Back to PloyBall</a>
            <AuthModal isOpen={authOpen} initialMode="login" onClose={() => setAuthOpen(false)} onDone={() => toast.success('Signed in.', { position: 'top-center', autoClose: 3000 })} />
            <ToastContainer position="top-center" autoClose={5000} />
        </div>
    );
}

function Notice({ title, text }: { title: string; text: string }) {
    return (
        <div className="text-center">
            <h2 className="text-lg font-semibold mb-1">{title}</h2>
            <p className="text-sm text-gray-600">{text}</p>
        </div>
    );
}
