'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { api, errorText, formatElo, ChallengeStatus, ok, type ChallengeView } from '@/lib/backend';
import { useSession } from '@/app/session';
import { challengeUrl, gameUrl } from '@/lib/routes';

interface ChallengeModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const POLL_MS = 2000;

// "Challenge via link": the host creates an open challenge, shares the link and
// waits here. We poll the challenge until someone accepts, then open the game.
export const ChallengeModal: React.FC<ChallengeModalProps> = ({ isOpen, onClose }) => {
    const { ensureSignedIn } = useSession();
    const [challenge, setChallenge] = useState<ChallengeView | null>(null);
    const [isPublic, setIsPublic] = useState(false);
    const [minElo, setMinElo] = useState('');
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Resume a challenge that is already open (page reloaded).
    useEffect(() => {
        if (!isOpen) return;
        setError(null);
        setCopied(false);
        let stopped = false;
        api()
            .lobby()
            .then((r) => {
                // A challenge created while this was loading wins over the older answer.
                if (!stopped && r.__kind__ === 'Ok') setChallenge((current) => current ?? r.Ok.challenge ?? null);
            })
            .catch(() => {});
        return () => {
            stopped = true;
        };
    }, [isOpen]);

    const code = challenge?.code;
    useEffect(() => {
        if (!isOpen || !code) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            try {
                const c = await api().get_challenge(code);
                if (stopped) return;
                if (c?.status === ChallengeStatus.Accepted && c.game_id !== undefined) {
                    window.location.href = gameUrl(c.game_id);
                    return;
                }
                if (!c || c.status !== ChallengeStatus.Open) {
                    setChallenge(null);
                    setError(c?.status === ChallengeStatus.Expired ? 'The challenge expired.' : 'The challenge is closed.');
                    return;
                }
            } catch (e) {
                console.error('Challenge poll failed:', e);
            }
            if (!stopped) timer = setTimeout(poll, POLL_MS);
        };
        timer = setTimeout(poll, POLL_MS);
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, [isOpen, code]);

    const create = useCallback(async () => {
        setBusy(true);
        setError(null);
        try {
            await ensureSignedIn();
            // The input is in ELO points; the canister stores them ×100.
            const points = minElo.trim() === '' ? undefined : Number(minElo);
            if (points !== undefined && (!Number.isFinite(points) || points < 0)) throw new Error('Minimum ELO must be a number');
            const min_elo = points === undefined ? undefined : BigInt(Math.round(points * 100));
            setChallenge(ok(await api().create_challenge({ min_elo, public: isPublic })));
        } catch (e) {
            setError(errorText(e));
        } finally {
            setBusy(false);
        }
    }, [ensureSignedIn, minElo, isPublic]);

    const cancel = useCallback(async () => {
        if (!challenge) return onClose();
        setBusy(true);
        try {
            ok(await api().cancel_challenge(challenge.code));
            setChallenge(null);
            onClose();
        } catch (e) {
            setError(errorText(e));
        } finally {
            setBusy(false);
        }
    }, [challenge, onClose]);

    if (!isOpen) return null;
    const link = challenge ? challengeUrl(challenge.code) : '';
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setError('Could not copy; select the link and copy it by hand.');
        }
    };
    const share = async () => {
        try {
            await navigator.share({ title: 'PloyBall challenge', text: 'Play me at PloyBall!', url: link });
        } catch {
            // Share sheet dismissed.
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg p-6 max-w-sm w-full mx-4 text-black">
                <h3 className="text-lg font-semibold mb-4 text-center">Challenge via link</h3>
                {!challenge ? (
                    <>
                        <label className="flex items-center gap-2 text-sm mb-3">
                            <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
                            List it publicly in the lobby
                        </label>
                        <label className="block text-sm mb-4">
                            Minimum ELO (optional)
                            <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                value={minElo}
                                onChange={(e) => setMinElo(e.target.value)}
                                placeholder="e.g. 100"
                                className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                            />
                        </label>
                        <p className="text-xs text-gray-500 mb-4">Anyone with the link can accept for 24 hours. Private challenges are not listed anywhere.</p>
                        {error && <p className="text-red-500 text-sm mb-3">{error}</p>}
                        <div className="flex gap-3">
                            <button onClick={create} disabled={busy} className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50">
                                {busy ? 'Creating...' : 'Create link'}
                            </button>
                            <button onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-300 hover:bg-gray-100">Close</button>
                        </div>
                    </>
                ) : (
                    <>
                        <p className="text-sm text-gray-600 mb-2 text-center">
                            {challenge.public ? 'Public' : 'Private'}
                            {challenge.min_elo !== undefined && ` · ELO ${formatElo(challenge.min_elo)}+`}. Send this link to your opponent:
                        </p>
                        <input readOnly value={link} onFocus={(e) => e.target.select()} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-3" />
                        <div className="flex gap-3 mb-4">
                            <button onClick={copy} className="flex-1 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">{copied ? 'Copied' : 'Copy'}</button>
                            {canShare && <button onClick={share} className="flex-1 bg-black text-white px-4 py-2 rounded-lg hover:bg-gray-800">Share</button>}
                        </div>
                        <div className="flex items-center justify-center gap-2 text-sm text-gray-600 mb-4">
                            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                            Waiting for an opponent...
                        </div>
                        {error && <p className="text-red-500 text-sm mb-3">{error}</p>}
                        <div className="flex gap-3">
                            <button onClick={cancel} disabled={busy} className="flex-1 border border-red-500 text-red-600 px-4 py-2 rounded-lg hover:bg-red-50 disabled:opacity-50">Cancel challenge</button>
                            <button onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-300 hover:bg-gray-100">Hide</button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};
