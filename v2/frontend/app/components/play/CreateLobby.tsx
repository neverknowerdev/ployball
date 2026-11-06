'use client';

// Create step of the Play modal: public or private, a rating filter, and
// (private) an invited team.

import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, formatRatingValue, ok, type LobbyOpts, type TeamView } from '@/lib/backend';
import { useSession } from '@/app/session';
import { useAuthFlow } from '../AuthFlow';
import { Button, Card, Crest, Label, RatingPill, Screen } from '../lobby/ui';
import { lobbyView, usePlayNav } from './nav';

type EloFilter = 'any' | 'near' | 'custom';
/** "Near me" when settings haven't loaded: ±150 on the Glicko-2 1500 scale. */
const DEFAULT_NEAR = 150n;

/** `invite`: a team id to start a private lobby for (from a team card). */
export function CreateLobby({ invite }: { invite?: string } = {}) {
    const { team, session, isConnected, settings, ensureSignedIn, ready } = useSession();
    const { go } = usePlayNav();
    // The range is a canister setting, so a rating rescale needs no deploy.
    const NEAR = settings?.lobby_near_rating ?? DEFAULT_NEAR;
    // Opened from a team card: start private, and hold Create until the team is loaded.
    const [isPublic, setIsPublic] = useState(!invite);
    const [prefilling, setPrefilling] = useState(Boolean(invite));
    // Default to opponents near your rating once you have a team; 'any' otherwise.
    const [elo, setElo] = useState<EloFilter>(team ? 'near' : 'any');
    const eloTouched = useRef(false);
    useEffect(() => {
        if (team && !eloTouched.current) setElo('near');
    }, [team]);
    const pickElo = (v: EloFilter) => {
        eloTouched.current = true;
        setElo(v);
    };
    const [min, setMin] = useState('');
    const [max, setMax] = useState('');
    const [invited, setInvited] = useState<TeamView | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { openSignIn } = useAuthFlow();
    const signedIn = Boolean(session) || isConnected;

    // Prefill a private lobby for the team picked on a team card.
    useEffect(() => {
        if (!invite) return;
        let stopped = false;
        api()
            .get_team(BigInt(invite))
            .then((t) => {
                if (stopped) return;
                setPrefilling(false);
                // An unknown team or your own: fall back to a plain new lobby.
                if (!t || t.id === team?.id) return setIsPublic(true);
                setInvited(t);
            })
            .catch(() => {
                if (stopped) return;
                setPrefilling(false);
                setError("Couldn't load the team to invite. Pick it below, or create the lobby without an invite.");
            });
        return () => {
            stopped = true;
        };
        // Only on open: later changes to the team don't re-apply the prefill.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invite]);

    const parseRating = (v: string): bigint | undefined => {
        const n = Number(v.replace(',', '.'));
        return v.trim() === '' || !Number.isFinite(n) || n < 0 ? undefined : BigInt(Math.round(n));
    };

    const create = async () => {
        if (!signedIn) return openSignIn();
        setError(null);
        const opts: LobbyOpts = { public: isPublic };
        if (!isPublic && invited) opts.invited_team = invited.id;
        else if (elo === 'near' && team) {
            opts.min_rating = team.rating > NEAR ? team.rating - NEAR : 0n;
            opts.max_rating = team.rating + NEAR;
        } else if (elo === 'custom') {
            opts.min_rating = parseRating(min);
            opts.max_rating = parseRating(max);
            if (opts.min_rating === undefined && opts.max_rating === undefined) return setError('Enter a minimum, a maximum or both.');
        }
        setBusy(true);
        try {
            await ensureSignedIn();
            const l = ok(await api().create_lobby(opts));
            setBusy(false);
            go(lobbyView(l.code));
        } catch (e) {
            setError(errorText(e));
            setBusy(false);
        }
    };

    return (
        <Screen title="Create lobby">
            <Card className="mb-4">
                <Label>Who can join</Label>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Lobby type">
                    <Choice selected={isPublic} onClick={() => setIsPublic(true)} title="Public" text="Listed in Browse" />
                    <Choice selected={!isPublic} onClick={() => setIsPublic(false)} title="Private" text="Only by link or invite" />
                </div>
            </Card>

            {!isPublic && (
                <Card className="mb-4">
                    <Label>Invite a team (optional)</Label>
                    <TeamSearch value={invited} onChange={setInvited} excludeId={team?.id} />
                    <p className="mt-2 text-xs text-ink-3">
                        {invited ? `Only ${invited.name} can join. They see it under Invites.` : 'Without an invite, anyone with the link can join.'}
                    </p>
                </Card>
            )}

            {(isPublic || !invited) && (
                <Card className="mb-4">
                    <Label>Opponent rating</Label>
                    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Rating filter">
                        <Choice selected={elo === 'any'} onClick={() => pickElo('any')} title="Any" />
                        <Choice selected={elo === 'near'} onClick={() => pickElo('near')} title="Near me" text={team ? `±${formatRatingValue(NEAR)}` : undefined} />
                        <Choice selected={elo === 'custom'} onClick={() => pickElo('custom')} title="Custom" />
                    </div>
                    {elo === 'near' && team && (
                        <p className="mt-2 text-xs text-ink-3">
                            Rating {formatRatingValue(team.rating > NEAR ? team.rating - NEAR : 0n)}–{formatRatingValue(team.rating + NEAR)}
                        </p>
                    )}
                    {elo === 'custom' && (
                        <div className="mt-3 grid grid-cols-2 gap-2">
                            <EloInput label="Min rating" value={min} onChange={setMin} placeholder={team ? formatRatingValue(team.rating > NEAR ? team.rating - NEAR : 0n) : '1400'} />
                            <EloInput label="Max rating" value={max} onChange={setMax} placeholder={team ? formatRatingValue(team.rating + NEAR) : '1600'} />
                        </div>
                    )}
                </Card>
            )}

            {error && <p className="mb-3 text-sm text-bad" role="alert">{error}</p>}
            <Button className="w-full" onClick={create} disabled={busy || !ready || prefilling || (signedIn && !team)} data-testid="create-lobby">
                {busy ? 'Creating…' : isPublic ? 'Create public lobby' : 'Create private lobby'}
            </Button>
            {signedIn && !team && <p className="mt-2 text-center text-xs text-ink-3">Create your team on the home page first.</p>}
        </Screen>
    );
}

function Choice({ selected, onClick, title, text }: { selected: boolean; onClick: () => void; title: string; text?: string }) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onClick}
            className={`min-h-[56px] rounded-lg border px-3 py-2 text-left transition-colors ${selected ? 'border-green-600 bg-good-soft' : 'border-line hover:bg-surface-3'}`}
        >
            <span className="block text-sm font-semibold text-ink">{title}</span>
            {text && <span className="block text-xs text-ink-3">{text}</span>}
        </button>
    );
}

function EloInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
    return (
        <label className="block">
            <span className="mb-1 block text-xs text-ink-3">{label}</span>
            <input
                inputMode="numeric"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                className="min-h-[44px] w-full rounded-lg border border-line bg-surface-2 px-3 text-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
        </label>
    );
}

/** Type-ahead team search: debounced, newest answer wins, arrow keys and Enter work. */
function TeamSearch({ value, onChange, excludeId }: { value: TeamView | null; onChange: (t: TeamView | null) => void; excludeId?: bigint }) {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<TeamView[]>([]);
    const [active, setActive] = useState(0);
    const [loading, setLoading] = useState(false);
    const seq = useRef(0);

    useEffect(() => {
        const q = query.trim();
        if (q.length < 2) {
            setResults([]);
            setLoading(false);
            return;
        }
        const mine = ++seq.current;
        setLoading(true);
        const t = setTimeout(async () => {
            try {
                const found = (await api().search_teams(q, 8n)).filter((t) => t.id !== excludeId);
                if (mine !== seq.current) return;
                setResults(found);
                setActive(0);
            } catch (e) {
                if (mine === seq.current) toast.error(errorText(e));
            } finally {
                if (mine === seq.current) setLoading(false);
            }
        }, 200);
        return () => clearTimeout(t);
    }, [query, excludeId]);

    if (value) {
        return (
            <div className="flex items-center gap-3 rounded-lg border border-green-500 bg-good-soft p-3" data-testid="invited-team">
                <Crest name={value.name} size={32} />
                <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                        <span className="line-clamp-2 min-w-0 break-words font-semibold text-ink">{value.name}</span>
                        <RatingPill team={value} className="mt-0.5" />
                    </div>
                </div>
                <button type="button" onClick={() => onChange(null)} className="min-h-[44px] px-2 text-sm text-ink-3 hover:text-ink">
                    Change
                </button>
            </div>
        );
    }

    const pick = (t: TeamView) => {
        onChange(t);
        setQuery('');
        setResults([]);
    };
    const open = query.trim().length >= 2;
    return (
        <div className="relative">
            <input
                role="combobox"
                aria-expanded={open}
                aria-controls="team-search-results"
                aria-label="Search teams by name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
                    else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
                    else if (e.key === 'Enter' && results[active]) {
                        e.preventDefault();
                        pick(results[active]);
                    } else return;
                    e.preventDefault();
                }}
                placeholder="Search teams by name"
                className="min-h-[44px] w-full rounded-lg border border-line bg-surface-2 px-3 text-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
            {open && (
                <ul id="team-search-results" role="listbox" className="mt-2 overflow-hidden rounded-lg border border-line bg-surface-2">
                    {loading && results.length === 0 && <li className="px-3 py-3 text-sm text-ink-3">Searching…</li>}
                    {!loading && results.length === 0 && <li className="px-3 py-3 text-sm text-ink-3">No team matches “{query.trim()}”</li>}
                    {results.map((t, i) => (
                        <li key={String(t.id)} role="option" aria-selected={i === active}>
                            <button
                                type="button"
                                onMouseEnter={() => setActive(i)}
                                onClick={() => pick(t)}
                                className={`flex min-h-[48px] w-full items-center gap-3 px-3 text-left ${i === active ? 'bg-surface-2' : ''}`}
                            >
                                <Crest name={t.name} size={28} />
                                <span className="min-w-0 flex-1 truncate text-ink">{t.name}</span>
                                <RatingPill team={t} interactive={false} />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
