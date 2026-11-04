// Team name rules, mirroring the canister's `clean_name`; the canister stays
// the authority and its error is shown when it disagrees.

export const TEAM_NAME_MIN = 3;
export const TEAM_NAME_MAX = 24;

/** Collapses runs of whitespace, as the canister does. */
export function cleanTeamName(raw: string): string {
    return raw.split(/\s+/).filter(Boolean).join(' ');
}

/** Why this name can't be used, or undefined when it can. */
export function teamNameProblem(raw: string): string | undefined {
    const name = cleanTeamName(raw);
    if (!name) return 'Team name is required';
    if (name.length < TEAM_NAME_MIN || name.length > TEAM_NAME_MAX) return `Team name must be ${TEAM_NAME_MIN}-${TEAM_NAME_MAX} characters`;
    if (!/^[\p{L}\p{N} _.'-]+$/u.test(name)) return "Team name may use letters, numbers, spaces and - _ . '";
    return undefined;
}
