// Team kits: the colours a team's players wear on the pitch.
//
// A team picks one colour. In every game the home side (team 1) wears a light
// shade of its colour and the away side (team 2) a dark shade, so the two
// sides are always easy to tell apart, even when both teams chose the same
// colour. Shorts, socks and trim are derived from the colour too.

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

const { Goalkeeper: GK, Defender: DF, Midfielder: MF, Forward: FW } = Role;

/**
 * The formations a team can line up in, by id (the canister stores the id).
 * Roles by player id match the engine's `formation_roles`: player 0 is always
 * the keeper and player 5 always a forward.
 */
export const FORMATIONS: { id: number; name: string; label: string; roles: Role[] }[] = [
    { id: 0, name: '2-2-1', label: 'Balanced', roles: [GK, DF, DF, MF, MF, FW] },
    { id: 1, name: '3-1-1', label: 'Wall', roles: [GK, DF, DF, DF, MF, FW] },
    { id: 2, name: '1-3-1', label: 'Diamond', roles: [GK, DF, MF, MF, MF, FW] },
    { id: 3, name: '2-1-2', label: 'Twin strikers', roles: [GK, DF, DF, MF, FW, FW] },
];

export const DEFAULT_FORMATION = 0;

/** The formation with this id; unknown ids use formation 0, as the engine does. */
export function formationOf(id: number | undefined): (typeof FORMATIONS)[number] {
    return FORMATIONS[id ?? 0] ?? FORMATIONS[0];
}

/** The role of a player id in a formation (unknown formations use formation 0, as the engine does). */
export function roleOf(playerId: number, formation = 0): Role {
    return formationOf(formation).roles[playerId] ?? Role.Midfielder;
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

/** A random colour for a new team. */
export function randomTeamColor(random: () => number = Math.random): number {
    return Math.floor(random() * TEAM_COLORS.length);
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

/** Light home shade: a pale tint of the colour, with the full colour as trim and shorts. */
export function homeKit(color: string): TeamKit {
    const c = parseHex(color) ?? [107, 114, 128];
    const pale = luminance(c) > 0.45;
    const black = luminance(c) < 0.02;
    // Already-light colours (white, yellow, sky) stay as they are; black becomes a light grey.
    const shirt = black ? mix(c, WHITE, 0.7) : pale ? c : mix(c, WHITE, 0.55);
    return {
        shirt: toHex(shirt),
        shorts: toHex(pale || black ? mix(c, BLACK, 0.6) : c),
        trim: toHex(pale ? mix(c, BLACK, 0.6) : c),
        socks: toHex(pale ? shirt : c),
        gloves: '#d9f99d',
    };
}

/** Dark away shade: a deep version of the colour, with the bright colour as trim. */
export function awayKit(color: string): TeamKit {
    const c = parseHex(color) ?? [107, 114, 128];
    const white = luminance(c) > 0.85;
    const black = luminance(c) < 0.02;
    // White becomes slate; black stays black with grey trim.
    const shirt: Rgb = white ? [71, 85, 105] : black ? c : mix(c, BLACK, 0.62);
    return {
        shirt: toHex(shirt),
        shorts: toHex(mix(shirt, BLACK, 0.5)),
        trim: toHex(white ? WHITE : black ? [156, 163, 175] : c),
        socks: toHex(white || black ? shirt : c),
        gloves: '#fde047',
    };
}

/** Kits for both sides of a game: team 1 (home) light, team 2 (away) dark. */
export function resolveKits(color1: string | undefined, color2: string | undefined): Record<Side, TeamKit> {
    return {
        [Side.Team1]: homeKit(color1 || DEFAULT_TEAM_COLOR[Side.Team1]),
        [Side.Team2]: awayKit(color2 || DEFAULT_TEAM_COLOR[Side.Team2]),
    };
}

/** Perceptual distance between two hex colours (0 = same); used by the palette tests. */
export function colorDistance(a: string, b: string): number {
    return distance(parseHex(a)!, parseHex(b)!);
}
