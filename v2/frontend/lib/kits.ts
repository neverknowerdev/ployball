// Team kits: the colours a team's players wear on the pitch.
//
// A team only has to pick one colour (its shirt). Shorts, socks and trim are
// derived from it, so a stored team colour can stay a single hex string. When
// two teams' shirts are too alike, the away side (team 2) switches to its
// alternate kit so the two sides stay easy to tell apart.

import { Side } from '@/lib/backend';

export interface TeamKit {
    /** Main shirt colour, the team's colour. */
    shirt: string;
    /** Shorts, darker than the shirt by default. */
    shorts: string;
    /** Stripes, hoops, sash and headband. */
    trim: string;
    socks: string;
    /** Goalkeeper gloves. */
    gloves: string;
}

export enum Role {
    Goalkeeper = 'GK',
    Defender = 'DF',
    Midfielder = 'MF',
    Forward = 'FW',
}

export const ROLE_NAMES: Record<Role, string> = {
    [Role.Goalkeeper]: 'Goalkeeper',
    [Role.Defender]: 'Defender',
    [Role.Midfielder]: 'Midfielder',
    [Role.Forward]: 'Forward',
};

/** Player ids by role in formation 0: 0 keeper, 1-2 defenders, 3-4 midfielders, 5 forward. */
const FORMATION_ROLES: Record<number, Role[]> = {
    0: [Role.Goalkeeper, Role.Defender, Role.Defender, Role.Midfielder, Role.Midfielder, Role.Forward],
};

/** The role of a player id in a formation (unknown formations use formation 0, as the engine does). */
export function roleOf(playerId: number, formation = 0): Role {
    const roles = FORMATION_ROLES[formation] ?? FORMATION_ROLES[0];
    return roles[playerId] ?? Role.Midfielder;
}

/**
 * The colours a team can pick, chosen to stand out on the green pitch (no
 * greens). The canister stores a team's colour as an index into this list,
 * so only append: never reorder or remove an entry.
 */
export const TEAM_COLORS: { name: string; hex: string }[] = [
    { name: 'Blue', hex: '#2563eb' },
    { name: 'Red', hex: '#dc2626' },
    { name: 'Yellow', hex: '#facc15' },
    { name: 'Orange', hex: '#f97316' },
    { name: 'Purple', hex: '#7c3aed' },
    { name: 'Pink', hex: '#ec4899' },
    { name: 'Sky', hex: '#38bdf8' },
    { name: 'Navy', hex: '#1e3a8a' },
    { name: 'Maroon', hex: '#9f1239' },
    { name: 'White', hex: '#f8fafc' },
    { name: 'Black', hex: '#111827' },
    { name: 'Brown', hex: '#92400e' },
];

/** Whether two palette colours are too alike to tell apart on the pitch. */
export function colorsClash(a: number, b: number): boolean {
    return clash(kitFromColor(TEAM_COLORS[a].hex), kitFromColor(TEAM_COLORS[b].hex));
}

/** Random home and away colours for a new team; the away one is clearly different from home. */
export function randomTeamColors(random: () => number = Math.random): { home: number; away: number } {
    const home = Math.floor(random() * TEAM_COLORS.length);
    const options = TEAM_COLORS.map((_, id) => id).filter((id) => id !== home && !colorsClash(home, id));
    const away = options[Math.floor(random() * options.length)] ?? defaultAwayColorId(home);
    return { home, away };
}

/** A sensible away colour for a home colour: white, or black for a white home kit. */
export function defaultAwayColorId(homeId: number): number {
    return homeId === 9 ? 10 : 9;
}

/** Palette index used when a team never picked one: team 1 blue, team 2 red. */
export const DEFAULT_TEAM_COLOR_ID: Record<Side, number> = {
    [Side.Team1]: 0,
    [Side.Team2]: 1,
};

export const DEFAULT_TEAM_COLOR: Record<Side, string> = {
    [Side.Team1]: TEAM_COLORS[0].hex,
    [Side.Team2]: TEAM_COLORS[1].hex,
};

/** Hex of a stored colour index; unknown or missing ids fall back to `fallback`. */
export function teamColorHex(id: number | undefined | null, fallback: string): string {
    return id !== undefined && id !== null && TEAM_COLORS[id] ? TEAM_COLORS[id].hex : fallback;
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | undefined {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return undefined;
    let h = m[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

const toHex = (rgb: Rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

/** Mixes `hex` towards `target` by `t` (0..1). */
function mix(hex: Rgb, target: Rgb, t: number): Rgb {
    return hex.map((v, i) => v + (target[i] - v) * t) as Rgb;
}

/** Relative luminance, 0 (black) to 1 (white). */
function luminance([r, g, b]: Rgb): number {
    const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Rough perceptual distance between two colours (0 = same, ~765 = black vs white). */
function distance(a: Rgb, b: Rgb): number {
    const rm = (a[0] + b[0]) / 2;
    const [dr, dg, db] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [17, 24, 39];

/** A full kit from one team colour. Invalid colours fall back to grey. */
export function kitFromColor(color: string): TeamKit {
    const shirt = parseHex(color) ?? [107, 114, 128];
    const light = luminance(shirt) > 0.45;
    return {
        shirt: toHex(shirt),
        shorts: toHex(light ? mix(shirt, BLACK, 0.75) : mix(shirt, BLACK, 0.45)),
        trim: toHex(light ? mix(shirt, BLACK, 0.55) : mix(shirt, WHITE, 0.85)),
        socks: toHex(light ? shirt : mix(shirt, BLACK, 0.2)),
        gloves: '#d9f99d',
    };
}

/** The alternate (away) kit: white shirt with the team colour as trim, or dark if the colour is light. */
export function alternateKit(color: string): TeamKit {
    const base = parseHex(color) ?? [107, 114, 128];
    const light = luminance(base) > 0.45;
    const shirt = light ? BLACK : ([248, 250, 252] as Rgb);
    return {
        shirt: toHex(shirt),
        shorts: toHex(light ? mix(base, BLACK, 0.3) : base),
        trim: toHex(base),
        socks: toHex(light ? BLACK : base),
        gloves: '#fde047',
    };
}

/** Below this distance two shirts count as a clash. */
const CLASH_DISTANCE = 150;

function clash(a: TeamKit, b: TeamKit): boolean {
    return distance(parseHex(a.shirt)!, parseHex(b.shirt)!) < CLASH_DISTANCE;
}

/**
 * Kits for both sides of a game. Team 1 (home) always wears its home colour;
 * team 2 (away) switches to its away colour when the home shirts are too
 * alike, and to a derived white/dark kit if its away colour clashes too.
 */
export function resolveKits(color1: string | undefined, color2: string | undefined, away2?: string): Record<Side, TeamKit> {
    return resolveKitsInfo(color1, color2, away2).kits;
}

/** As `resolveKits`, plus whether team 2 had to switch to its away kit. */
export function resolveKitsInfo(color1: string | undefined, color2: string | undefined, away2?: string): { kits: Record<Side, TeamKit>; team2Away: boolean } {
    const k1 = kitFromColor(color1 || DEFAULT_TEAM_COLOR[Side.Team1]);
    let k2 = kitFromColor(color2 || DEFAULT_TEAM_COLOR[Side.Team2]);
    if (clash(k1, k2)) {
        if (away2 && !clash(k1, kitFromColor(away2))) {
            return { kits: { [Side.Team1]: k1, [Side.Team2]: kitFromColor(away2) }, team2Away: true };
        }
        k2 = alternateKit(color2 || DEFAULT_TEAM_COLOR[Side.Team2]);
        // Still too close (e.g. team 1 plays in white): fall back to black.
        if (distance(parseHex(k1.shirt)!, parseHex(k2.shirt)!) < CLASH_DISTANCE) k2 = kitFromColor('#111827');
        return { kits: { [Side.Team1]: k1, [Side.Team2]: k2 }, team2Away: true };
    }
    return { kits: { [Side.Team1]: k1, [Side.Team2]: k2 }, team2Away: false };
}
