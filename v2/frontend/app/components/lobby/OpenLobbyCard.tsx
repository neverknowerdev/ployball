'use client';

// "Your open lobby" card on the home page and the Play hub, and the poll
// behind it: the caller's hosted or joined lobby, and a jump into the game as
// soon as one starts.

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok, type Lobby, type LobbyView } from '@/lib/backend';
import { gameUrl, lobbyPath } from '@/lib/routes';
import { useSession } from '@/app/session';
import { Button, Card, LinkButton, createdAgo, durationLabel, minutesSince, useNow } from './ui';

const POLL_MS = 4000;

/** Polls the signed-in team's lobby overview; opens the game when one starts. */
export function useMyLobby(): { lobby: Lobby | null; reload: () => void } {
    const { session, team } = useSession();
    const [lobby, setLobby] = useState<Lobby | null>(null);
    const [tick, setTick] = useState(0);
    const knownGame = useRef<bigint | undefined>(undefined);

    useEffect(() => {
        if (!session || !team) {
            setLobby(null);
            return;
        }
        knownGame.current = team.active_game;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            try {
                const l = ok(await api().lobby());
                if (stopped) return;
                if (l.active_game !== undefined && l.active_game !== knownGame.current) {
                    window.location.href = gameUrl(l.active_game);
                    return;
                }
                setLobby(l);
            } catch (e) {
                console.error('Lobby poll failed:', e);
            }
            if (!stopped) timer = setTimeout(poll, POLL_MS);
        };
        poll();
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, [session, team?.id, team?.active_game, tick]);

    return { lobby, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/**
 * The team's own lobby (waiting, opponent joined, unlisted) and the lobby it is
 * seated in. A team can have both at once, so both cards render; the seat
 * comes first while its host is asking to start.
 */
export function OpenLobbyCard({ lobby, onChange }: { lobby: Lobby | null; onChange: () => void }) {
    const { team } = useSession();
    if (!lobby) return null;
    const hosting = lobby.hosting ? <HostingCard key="hosting" lobby={lobby.hosting} onChange={onChange} /> : null;
    const joined = lobby.joined ? <JoinedCard key="joined" lobby={lobby.joined} /> : null;
    const seatFirst = !!(lobby.joined?.start_request && team && lobby.joined.start_request.by !== team.id);
    return <>{seatFirst ? [joined, hosting] : [hosting, joined]}</>;
}

function HostingCard({ lobby: h, onChange }: { lobby: LobbyView; onChange: () => void }) {
    const now = useNow();
    const [busy, setBusy] = useState(false);
    const { team } = useSession();

    const act = async (fn: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await fn();
            onChange();
        } catch (e) {
            toast.error(errorText(e));
        } finally {
            setBusy(false);
        }
    };

    const open = <LinkButton href={lobbyPath(h.code)} kind="secondary" className="flex-1">Open lobby</LinkButton>;
    const theyAsked = h.start_request && team && h.start_request.by !== team.id;
    if (h.guest) {
        return (
            <Card className="mb-4 border-[#22C55E]/50" testId="open-lobby-card">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-[#22C55E]">Opponent joined</div>
                <div className="mb-3 text-white">
                    <span className="font-semibold">{h.guest.name}</span> {theyAsked ? 'wants to start the game' : 'is in your lobby'}
                </div>
                <LinkButton href={lobbyPath(h.code)} className="w-full">
                    Start game
                </LinkButton>
            </Card>
        );
    }
    if (h.public && !h.listed) {
        return (
            <Card className="mb-4" testId="open-lobby-card">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-[#FBBF24]">Lobby unlisted</div>
                <div className="mb-1 text-white">Nobody joined for {durationLabel(minutesSince(h.created_at, now))}.</div>
                <div className="mb-3 text-sm text-[#A9BCB1]">It is hidden from Browse but your link still works.</div>
                <div className="flex gap-2">
                    <Button className="flex-1" disabled={busy} onClick={() => act(async () => ok(await api().relist_lobby(h.code)))}>
                        List again
                    </Button>
                    <Button kind="secondary" className="flex-1" disabled={busy} onClick={() => act(async () => ok(await api().close_lobby(h.code)))}>
                        Close
                    </Button>
                </div>
            </Card>
        );
    }
    const left = Math.max(0, Math.ceil((Number(h.listed_until / 1_000_000n) - now) / 60_000));
    return (
        <Card className="mb-4" testId="open-lobby-card">
            <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#A9BCB1]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#22C55E]" aria-hidden="true" />
                Your lobby is open
            </div>
            <div className="mb-3 text-sm text-[#D5E2DA]">
                {createdAgo(h.created_at, now)}
                {h.public ? ` · ${left} min left in Browse` : h.invited ? ` · invite for ${h.invited.name}` : ' · private, by link'}
            </div>
            <div className="flex gap-2">{open}</div>
        </Card>
    );
}

function JoinedCard({ lobby: j }: { lobby: LobbyView }) {
    const { team } = useSession();
    const theyAsked = j.start_request && team && j.start_request.by !== team.id;
    return (
        <Card className={`mb-4 ${theyAsked ? 'border-[#22C55E]/50' : ''}`} testId="joined-lobby-card">
            <div className={`mb-1 text-xs font-semibold uppercase tracking-wider ${theyAsked ? 'text-[#22C55E]' : 'text-[#A9BCB1]'}`}>
                You joined a lobby
            </div>
            <div className="mb-3 text-white">
                <span className="font-semibold">{j.host.name}</span>
                {theyAsked ? ' wants to start the game' : <>&apos;s lobby</>}
            </div>
            <LinkButton href={lobbyPath(j.code)} className="w-full">
                {theyAsked ? 'Confirm start' : 'Open lobby'}
            </LinkButton>
        </Card>
    );
}
