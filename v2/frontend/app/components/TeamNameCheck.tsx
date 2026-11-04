'use client';

// Live "is this team name free?" check for the team name fields. It runs when
// the field loses focus, asks the canister (a query, usually well under a
// second), and shows "Checking…" meanwhile. The canister still decides on
// create/rename; this only tells the player early.

import { useCallback, useRef, useState } from 'react';
import { api } from '@/lib/backend';
import { cleanTeamName, teamNameProblem } from '@/lib/teamName';

export type NameCheck =
    | { kind: 'idle' }
    | { kind: 'checking' }
    | { kind: 'free' }
    | { kind: 'taken' }
    | { kind: 'invalid'; text: string };

/** `current` is the team's own name (Team settings); it is never reported. */
export function useTeamNameCheck(current?: string) {
    const [status, setStatus] = useState<NameCheck>({ kind: 'idle' });
    const seq = useRef(0);

    const check = useCallback(
        async (raw: string) => {
            const id = ++seq.current;
            const name = cleanTeamName(raw);
            if (!name || (current !== undefined && name === current)) return setStatus({ kind: 'idle' });
            const problem = teamNameProblem(name);
            if (problem) return setStatus({ kind: 'invalid', text: problem });
            setStatus({ kind: 'checking' });
            try {
                const r = await api().team_name_status(name);
                if (id !== seq.current) return; // the player typed again meanwhile
                if (r.__kind__ === 'Taken') setStatus({ kind: 'taken' });
                else if (r.__kind__ === 'Invalid') setStatus({ kind: 'invalid', text: r.Invalid });
                // Free, or the player's own name in another capitalisation.
                else setStatus({ kind: 'free' });
            } catch {
                // Offline or a canister hiccup: say nothing, the save will check.
                if (id === seq.current) setStatus({ kind: 'idle' });
            }
        },
        [current],
    );

    /** Call on every keystroke: an old answer no longer applies. */
    const reset = useCallback(() => {
        seq.current++;
        setStatus({ kind: 'idle' });
    }, []);

    return { status, check, reset };
}

/**
 * The line under a team name field. `dark` uses the Play flow's tokens.
 * The line keeps its height while idle: the check starts on blur, which is
 * the mousedown of a click on a button below, and a line appearing then
 * would push the button away before mouseup and swallow the click.
 */
export function TeamNameHint({ status, dark }: { status: NameCheck; dark?: boolean }) {
    if (status.kind === 'idle') return <p className="mt-1 min-h-5" aria-hidden="true" />;
    const muted = dark ? 'text-ink-3' : 'text-gray-500';
    const good = dark ? 'text-good' : 'text-green-700';
    const bad = dark ? 'text-bad' : 'text-red-600';
    return (
        <p className="mt-1 flex min-h-5 items-center gap-1.5 text-sm leading-5" role="status" aria-live="polite" data-testid="team-name-check">
            {status.kind === 'checking' && (
                <>
                    <span className={`h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent ${muted}`} aria-hidden="true" />
                    <span className={muted}>Checking…</span>
                </>
            )}
            {status.kind === 'free' && <span className={good}>✓ This name is free</span>}
            {status.kind === 'taken' && <span className={bad}>This name is taken, try another</span>}
            {status.kind === 'invalid' && <span className={bad}>{status.text}</span>}
        </p>
    );
}
