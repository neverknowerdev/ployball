'use client';

// One lobby, by link, for everyone: the host's room, the guest's seat, the
// start request dialogs, and the visitor's way in (sign in, create a team,
// join). A started lobby offers to watch the game.

import { DEFAULT_FORMATION, DEFAULT_TEAM_COLOR_ID, formationOf, homeKit, randomTeamColor, TEAM_COLORS } from '@/lib/kits';
import { KitShirt } from '@/app/game/KitBadge';
import { TeamColorField } from '../TeamColorPicker';
import { FormationPicker } from '../FormationPicker';
import { TeamNameHint, useTeamNameCheck } from '../TeamNameCheck';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, LobbyStatus, nsToMs, ok, Side, type HeadToHead, type LobbyView, type TeamView } from '@/lib/backend';
import { gameUrl, lobbyUrl } from '@/lib/routes';
import { useSession } from '@/app/session';
import { useAuthFlow } from '../AuthFlow';
import { Button, Card, FormDots, HowToPlay, Label, LinkButton, NavButton, Screen, TeamLine, createdAgo, FIELD, ratingFits, ratingRangeLabel, useNow, useSecondsLeft } from '../lobby/ui';
import { BROWSE, CREATE, HUB, usePlayNav } from './nav';
import { useBotLevels, usePlayBot } from './VsBot';
import countriesData from '../../../public/countryList.json';

const POLL_MS = 2000;
/** How long Quick match waits for a player before it offers a bot. */
const BOT_OFFER_MS = 30_000;

export function LobbyRoom({ code, quick }: { code: string; quick?: boolean }) {
    const { team, teamLoading, session, isConnected, settings, ensureSignedIn, refresh } = useSession();
    const { go } = usePlayNav();
    const [lobby, setLobby] = useState<LobbyView | null | undefined>(undefined);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const { openSignIn } = useAuthFlow();
    const [timedOut, setTimedOut] = useState(false);
    const [h2h, setH2h] = useState<HeadToHead | null>(null);
    const lastRequest = useRef<bigint | undefined>(undefined);
    const now = useNow();

    const apply = useCallback((l: LobbyView | null) => {
        setLobby(l);
        // A request that vanished without a game after its deadline timed out.
        // One that vanished earlier was cancelled or declined: no notice.
        const req = l?.start_request?.expires_at;
        const last = lastRequest.current;
        if (last !== undefined && req === undefined && l?.status === LobbyStatus.Open && nsToMs(last) <= Date.now() + 1500) setTimedOut(true);
        if (req !== undefined) setTimedOut(false);
        lastRequest.current = req;
    }, []);

    useEffect(() => {
        if (!code) {
            setLobby(null);
            return;
        }
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            let again = true;
            try {
                const l = await api().get_lobby(code);
                if (stopped) return;
                apply(l);
                setLoadError(null);
                again = l?.status === LobbyStatus.Open;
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
    }, [code, apply]);

    const signedIn = Boolean(session) || isConnected;
    const isHost = Boolean(team && lobby && team.id === lobby.host.id);
    const isGuest = Boolean(team && lobby?.guest && team.id === lobby.guest.id);
    const opponent: TeamView | undefined = !lobby ? undefined : isHost ? lobby.guest : isGuest ? lobby.host : undefined;

    // Players go straight into the game once it starts.
    useEffect(() => {
        if (lobby?.status === LobbyStatus.Started && lobby.game_id !== undefined && (isHost || isGuest)) {
            window.location.href = gameUrl(lobby.game_id);
        }
    }, [lobby?.status, lobby?.game_id, isHost, isGuest]);

    // Head to head between my team and the other one (host, or my opponent).
    const h2hA = team?.id;
    const h2hB = opponent?.id ?? (lobby && !isHost ? lobby.host.id : undefined);
    useEffect(() => {
        if (h2hA === undefined || h2hB === undefined || h2hA === h2hB) return setH2h(null);
        let stopped = false;
        api()
            .head_to_head(h2hA, h2hB)
            .then((h) => !stopped && setH2h(h))
            .catch(() => {});
        return () => {
            stopped = true;
        };
    }, [h2hA, h2hB]);

    const act = async (fn: () => Promise<LobbyView | void>) => {
        setBusy(true);
        try {
            await ensureSignedIn();
            const l = await fn();
            if (l) apply(l);
        } catch (e) {
            toast.error(errorText(e));
        } finally {
            setBusy(false);
        }
    };
    const start = () => act(async () => ok(await api().lobby_start(code)));
    const cancelStart = () => act(async () => ok(await api().lobby_cancel_start(code)));
    const join = () => act(async () => ok(await api().join_lobby(code)));
    const leave = () =>
        act(async () => {
            ok(await api().leave_lobby(code));
            go(HUB);
        });
    const close = () =>
        act(async () => {
            ok(await api().close_lobby(code));
            go(HUB);
        });
    const relist = () => act(async () => ok(await api().relist_lobby(code)));

    let body: React.ReactNode;
    let title: string | undefined;
    if (lobby === undefined) {
        body = loadError ? <p className="text-sm text-bad">{loadError}</p> : <p className="text-sm text-ink-3">Loading lobby…</p>;
    } else if (lobby === null) {
        body = <Notice title="Lobby not found" text="This link is not valid. Ask your opponent for a new one." />;
    } else if (lobby.status === LobbyStatus.Started) {
        body = <StartedView lobby={lobby} />;
    } else if (lobby.status === LobbyStatus.Closed) {
        body = <Notice title="Lobby closed" text={`${lobby.host.name} closed this lobby, or one of the teams started another game.`} />;
    } else if (lobby.status === LobbyStatus.Expired) {
        body = <Notice title="Lobby expired" text="Lobbies stay open for 24 hours. Ask for a new link or find another game." />;
    } else if (isHost && !lobby.guest) {
        title = lobby.public ? 'Your lobby' : 'Your private lobby';
        body = (
            <>
                {quick && team?.active_game === undefined && <BotOffer />}
                <HostWaiting lobby={lobby} maxTurns={settings?.max_turns} now={now} busy={busy} onClose={close} onRelist={relist} />
            </>
        );
    } else if (isHost || isGuest) {
        title = 'Lobby';
        body = (
            <>
                {timedOut && (
                    <Card className="mb-4 border-yellow-400 bg-warn-soft" testId="start-timed-out">
                        <div className="font-semibold text-ink">Start request timed out</div>
                        <div className="text-sm text-ink-3">Nobody lost their seat. Either of you can ask to start again.</div>
                    </Card>
                )}
                <Matchup lobby={lobby} h2h={h2h} maxTurns={settings?.max_turns} myId={team?.id} />
                <div className="mt-4 space-y-2">
                    <Button className="w-full" onClick={start} disabled={busy} data-testid="start-game">
                        Start game
                    </Button>
                    {isHost ? (
                        <Button kind="danger" className="w-full" onClick={close} disabled={busy}>
                            Close lobby
                        </Button>
                    ) : (
                        <Button kind="danger" className="w-full" onClick={leave} disabled={busy}>
                            Leave lobby
                        </Button>
                    )}
                </div>
                {lobby.start_request && opponent && (
                    <StartDialog lobby={lobby} total={Number(settings?.start_request_secs ?? 30n)} mine={lobby.start_request.by === team?.id} opponent={opponent} busy={busy} onConfirm={start} onCancel={cancelStart} />
                )}
            </>
        );
    } else {
        // A visitor: sign in, create a team, then join.
        const taken = Boolean(lobby.guest);
        const notInvited = lobby.invited !== undefined && team !== null && lobby.invited.id !== team.id;
        const outside = team !== null && !ratingFits(lobby, team.rating);
        body = (
            <>
                <Invite lobby={lobby} now={now} maxTurns={settings?.max_turns} />
                {h2h && h2h.played > 0n && <H2HLine h2h={h2h} className="mt-3" />}
                <div className="mt-4">
                    {taken ? (
                        <Card className="text-center text-sm text-ink-2">Someone already took the seat in this lobby.</Card>
                    ) : !signedIn ? (
                        <Button className="w-full" onClick={() => openSignIn({ team: false })} data-testid="sign-in-to-play">
                            Sign in to play
                        </Button>
                    ) : teamLoading ? (
                        <p className="text-center text-sm text-ink-3">Loading your team…</p>
                    ) : !team ? (
                        <InlineTeam onCreated={refresh} ensureSignedIn={ensureSignedIn} />
                    ) : team.active_game !== undefined ? (
                        <LinkButton href={gameUrl(team.active_game)} kind="secondary" className="w-full">
                            Finish your current game first
                        </LinkButton>
                    ) : notInvited ? (
                        <Card className="text-center text-sm text-ink-2">This lobby is an invite for {lobby.invited?.name}.</Card>
                    ) : outside ? (
                        <Card className="text-center text-sm text-ink-2">Your team&apos;s rating is outside this lobby&apos;s range ({ratingRangeLabel(lobby)}).</Card>
                    ) : (
                        <Button className="w-full" onClick={join} disabled={busy} data-testid="join-lobby">
                            {busy ? 'Joining…' : `Join as ${team.name}`}
                        </Button>
                    )}
                </div>
                <div className="mt-4">
                    <HowToPlay />
                </div>
            </>
        );
    }

    return (
        <Screen title={title ?? 'Lobby'}>
            {body}
        </Screen>
    );
}

/**
 * Shown in Quick match when no player turned up for a while. Starting the bot
 * game also takes the team out of its lobby.
 */
function BotOffer() {
    const levels = useBotLevels();
    const { play, starting } = usePlayBot();
    const [waited, setWaited] = useState(false);
    useEffect(() => {
        const t = setTimeout(() => setWaited(true), BOT_OFFER_MS);
        return () => clearTimeout(t);
    }, []);
    if (!waited || !levels.length) return null;
    const level = levels.includes(1) ? 1 : levels[0];
    return (
        <Button className="mb-4 w-full" onClick={() => play(level)} disabled={starting !== null} data-testid="bot-offer">
            {starting === null ? 'No one around? Play vs bot' : 'Starting…'}
        </Button>
    );
}

function Notice({ title, text }: { title: string; text: string }) {
    return (
        <Card className="text-center" testId="lobby-notice">
            <h2 className="mb-1 text-lg font-semibold">{title}</h2>
            <p className="mb-4 text-sm text-ink-3">{text}</p>
            <div className="flex gap-2">
                <NavButton to={BROWSE} kind="secondary" className="flex-1">
                    Browse lobbies
                </NavButton>
                <NavButton to={CREATE} className="flex-1">
                    Create lobby
                </NavButton>
            </div>
        </Card>
    );
}

function Details({ lobby, maxTurns }: { lobby: LobbyView; maxTurns?: number }) {
    return (
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-lg bg-surface-2 px-3 py-2">
                <dt className="text-[11px] uppercase tracking-wider text-ink-3">Opponent rating</dt>
                <dd className="text-ink">{lobby.invited ? `Invite: ${lobby.invited.name}` : ratingRangeLabel(lobby)}</dd>
            </div>
            <div className="rounded-lg bg-surface-2 px-3 py-2">
                <dt className="text-[11px] uppercase tracking-wider text-ink-3">Match length</dt>
                <dd className="text-ink">{maxTurns ? `${maxTurns} turns` : '…'}</dd>
            </div>
        </dl>
    );
}

/** The visitor's invite card (8). */
function Invite({ lobby, now, maxTurns }: { lobby: LobbyView; now: number; maxTurns?: number }) {
    return (
        <Card testId="lobby-invite">
            <Label>{lobby.invited ? 'You are invited to play' : 'Lobby invite'}</Label>
            <TeamLine team={lobby.host} testId="host-team" />
            <div className="mt-2 text-xs text-ink-3">
                {createdAgo(lobby.created_at, now)} · {String(lobby.host.games)} matches · {String(lobby.host.wins)}W {String(lobby.host.draws)}D {String(lobby.host.losses)}L
            </div>
            <Details lobby={lobby} maxTurns={maxTurns} />
        </Card>
    );
}

/** Host waiting for a guest (3 / 3b). */
function HostWaiting({ lobby, maxTurns, now, busy, onClose, onRelist }: { lobby: LobbyView; maxTurns?: number; now: number; busy: boolean; onClose: () => void; onRelist: () => void }) {
    const [copied, setCopied] = useState(false);
    const url = lobbyUrl(lobby.code);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch {
            toast.error('Could not copy. Select the link and copy it.');
        }
    };
    const left = Math.max(0, Math.ceil((Number(lobby.listed_until / 1_000_000n) - now) / 60_000));
    return (
        <>
            <Card className="mb-4" testId="host-waiting">
                <div className="mb-3 flex items-center gap-2 text-sm text-ink-2">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-green-600" aria-hidden="true" />
                    Waiting for an opponent
                </div>
                <TeamLine team={lobby.host} />
                <div className="mt-3 text-xs text-ink-3" data-testid="lobby-visibility">
                    {createdAgo(lobby.created_at, now)} ·{' '}
                    {lobby.invited
                        ? `Invite for ${lobby.invited.name}`
                        : lobby.public
                          ? lobby.listed
                              ? `Listed in Browse for ${left} more min`
                              : 'Hidden from Browse, the link still works'
                          : 'Private: only people with the link can join'}
                </div>
                {lobby.invited && (
                    <div className="mt-3 rounded-lg bg-surface-2 p-3">
                        <TeamLine team={lobby.invited} />
                    </div>
                )}
                <Details lobby={lobby} maxTurns={maxTurns} />
            </Card>
            <Card className="mb-4">
                <Label>Share link</Label>
                <div className="flex gap-2">
                    <input readOnly value={url} aria-label="Lobby link" data-testid="lobby-link" onFocus={(e) => e.currentTarget.select()} className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-sm text-ink" />
                    <Button kind="secondary" onClick={copy}>
                        {copied ? 'Copied' : 'Copy'}
                    </Button>
                </div>
            </Card>
            <div className="space-y-2">
                {lobby.public && !lobby.listed && (
                    <Button className="w-full" onClick={onRelist} disabled={busy}>
                        List again
                    </Button>
                )}
                <Button kind="danger" className="w-full" onClick={onClose} disabled={busy}>
                    Close lobby
                </Button>
            </div>
        </>
    );
}

function H2HLine({ h2h, className = '' }: { h2h: HeadToHead; className?: string }) {
    return (
        <div className={`flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-sm ${className}`} data-testid="head-to-head">
            <span className="text-ink-3">Head to head</span>
            {h2h.played === 0n ? (
                <span className="text-ink">First meeting</span>
            ) : (
                <span className="flex items-center gap-2 text-ink">
                    {String(h2h.wins)}W {String(h2h.draws)}D {String(h2h.losses)}L <FormDots form={h2h.last} />
                </span>
            )}
        </div>
    );
}

/** Both teams, the lobby details and head to head (5b). */
function Matchup({ lobby, h2h, maxTurns, myId }: { lobby: LobbyView; h2h: HeadToHead | null; maxTurns?: number; myId?: bigint }) {
    return (
        <Card testId="matchup">
            <TeamLine team={lobby.host} right={<Tag text={lobby.host.id === myId ? 'You' : 'Host'} />} />
            <div className="my-3 flex items-center gap-3 text-xs text-ink-3">
                <span className="h-px flex-1 bg-surface-3" />
                VS
                <span className="h-px flex-1 bg-surface-3" />
            </div>
            {lobby.guest && <TeamLine team={lobby.guest} right={<Tag text={lobby.guest.id === myId ? 'You' : 'Guest'} />} />}
            <Details lobby={lobby} maxTurns={maxTurns} />
            {h2h && <H2HLine h2h={h2h} className="mt-2" />}
        </Card>
    );
}

function Tag({ text }: { text: string }) {
    return <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-2">{text}</span>;
}

/** "Game is about to start" (4 / 6): the asker waits, the other confirms. */
function StartDialog({ lobby, total, mine, opponent, busy, onConfirm, onCancel }: { lobby: LobbyView; total: number; mine: boolean; opponent: TeamView; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
    const left = useSecondsLeft(lobby.start_request?.expires_at);
    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center" data-layer="top">
            <div role="dialog" aria-modal="true" aria-label="Game is about to start" data-testid={mine ? 'start-waiting' : 'start-confirm'} className="theme-dark w-full max-w-md rounded-t-xl p-5 text-ink shadow-2xl ring-2 ring-white/90 sm:mx-3 sm:rounded-xl" style={{ background: FIELD }}>
                <h2 className="mb-1 text-lg font-semibold">Game is about to start</h2>
                <p className="mb-4 text-sm text-ink-2">
                    {mine ? (
                        <>
                            Waiting for <span className="font-semibold text-ink">{opponent.name}</span> to confirm.
                        </>
                    ) : (
                        <>
                            <span className="font-semibold text-ink">{opponent.name}</span> is ready. Start the game now?
                        </>
                    )}
                </p>
                <div className="mb-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className="h-full bg-green-600 transition-[width] duration-200" style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
                </div>
                <div className="mb-4 text-right text-xs text-ink-3" data-testid="start-seconds">
                    {left} s
                </div>
                {mine ? (
                    <Button kind="secondary" className="w-full" onClick={onCancel} disabled={busy}>
                        Cancel
                    </Button>
                ) : (
                    <div className="flex gap-2">
                        <Button kind="secondary" className="flex-1" onClick={onCancel} disabled={busy}>
                            Not now
                        </Button>
                        <Button className="flex-1" onClick={onConfirm} disabled={busy} data-testid="confirm-start">
                            Start game
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}

/** The link after the game started (11): the match and a way to watch. */
function StartedView({ lobby }: { lobby: LobbyView }) {
    return (
        <>
            <Card testId="lobby-started">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-bad">
                    <span className="h-2 w-2 rounded-full bg-red-600" aria-hidden="true" /> Game in progress
                </div>
                <TeamLine team={lobby.host} />
                <div className="my-2 text-center text-xs text-ink-3">vs</div>
                {lobby.guest && <TeamLine team={lobby.guest} />}
                <p className="mt-3 text-sm text-ink-3">This lobby already started its game. You can watch it live, no sign-in needed.</p>
            </Card>
            <div className="mt-4 space-y-2">
                {lobby.game_id !== undefined && (
                    <LinkButton href={gameUrl(lobby.game_id)} className="w-full" data-testid="watch-live">
                        Watch live
                    </LinkButton>
                )}
                <NavButton to={HUB} kind="secondary" className="w-full">
                    Quick match
                </NavButton>
                <HowToPlay />
            </div>
        </>
    );
}

type Country = { index: number; name: string; code: string };

/** Team creation right on the link page (9). */
function InlineTeam({ onCreated, ensureSignedIn }: { onCreated: () => Promise<void>; ensureSignedIn: () => Promise<unknown> }) {
    const [name, setName] = useState('');
    const [country, setCountry] = useState('');
    // Colour and formation are optional here: a random colour and 2-2-1,
    // shown folded under the form; both can be changed later in Settings.
    // The random pick happens after the first render so the static HTML and
    // the browser agree (no hydration mismatch).
    const [color, setColor] = useState(DEFAULT_TEAM_COLOR_ID[Side.Team1]);
    useEffect(() => setColor(randomTeamColor()), []);
    const [formation, setFormation] = useState(DEFAULT_FORMATION);
    const [more, setMore] = useState(false);
    const nameCheck = useTeamNameCheck();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (name.trim().length < 2) return setError('Team name needs at least 2 characters.');
        if (!country) return setError('Pick a country.');
        setBusy(true);
        setError(null);
        try {
            await ensureSignedIn();
            ok(await api().create_team(name.trim(), Number(country), color, formation));
            await onCreated();
        } catch (err) {
            setError(errorText(err));
            setBusy(false);
        }
    };
    return (
        <Card testId="inline-team">
            <Label>One more step: create your team</Label>
            <form onSubmit={submit} className="space-y-2">
                <label className="block">
                    <span className="mb-1 block text-xs text-ink-3">Team name</span>
                    <input value={name} onChange={(e) => { setName(e.target.value); nameCheck.reset(); }} onBlur={(e) => nameCheck.check(e.target.value)} maxLength={30} className="min-h-[44px] w-full rounded-lg border border-line bg-surface-2 px-3 text-ink focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                    <TeamNameHint status={nameCheck.status} dark />
                </label>
                <label className="block">
                    <span className="mb-1 block text-xs text-ink-3">Country</span>
                    <select value={country} onChange={(e) => setCountry(e.target.value)} className="min-h-[44px] w-full rounded-lg border border-line bg-surface-2 px-3 text-ink focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                        <option value="">Select a country</option>
                        {(countriesData as Country[]).map((c) => (
                            <option key={c.index} value={c.index}>
                                {c.name}
                            </option>
                        ))}
                    </select>
                </label>
                <button
                    type="button"
                    onClick={() => setMore(!more)}
                    aria-expanded={more}
                    data-testid="inline-team-more"
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 text-left text-sm text-ink"
                >
                    <KitShirt kit={homeKit(TEAM_COLORS[color].hex)} className="h-7 w-7 shrink-0" />
                    <span className="min-w-0 flex-1 leading-tight">
                        <span className="block">Colour and formation</span>
                        <span className="block text-xs text-ink-3">{TEAM_COLORS[color].name}, {formationOf(formation).name} · optional</span>
                    </span>
                    <svg className={`h-4 w-4 shrink-0 transition-transform ${more ? 'rotate-180' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                        <path d="M6 9l6 6 6-6" />
                    </svg>
                </button>
                {more && (
                    <div className="space-y-3 rounded-lg bg-white p-3 text-gray-900" data-testid="inline-team-options">
                        <div>
                            <span className="mb-1.5 block text-sm font-medium text-gray-700">Team colour</span>
                            <TeamColorField value={color} onChange={setColor} disabled={busy} compact />
                        </div>
                        <div>
                            <span className="mb-1.5 block text-sm font-medium text-gray-700">Formation</span>
                            <FormationPicker value={formation} onChange={setFormation} disabled={busy} color={homeKit(TEAM_COLORS[color].hex).shirt} compact />
                        </div>
                    </div>
                )}
                {error && <p className="text-sm text-bad" role="alert">{error}</p>}
                <Button type="submit" className="w-full" disabled={busy}>
                    {busy ? 'Creating…' : 'Create team'}
                </Button>
            </form>
        </Card>
    );
}
