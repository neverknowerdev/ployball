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

/** Colours a team can pick from. Any #rrggbb works; these are the suggested ones. */
export const TEAM_COLORS = [
    '#2563eb', // blue
    '#dc2626', // red
    '#16a34a', // green
    '#f59e0b', // amber
    '#7c3aed', // purple
    '#0891b2', // teal
    '#ec4899', // pink
    '#111827', // black
    '#f8fafc', // white
    '#ea580c', // orange
];

export const DEFAULT_TEAM_COLOR: Record<Side, string> = {
    [Side.Team1]: '#2563eb',
    [Side.Team2]: '#dc2626',
};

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

/**
 * Kits for both sides of a game. Team 1 always wears its own colour; team 2
 * switches to its alternate kit when the shirts are too alike.
 */
export function resolveKits(color1: string | undefined, color2: string | undefined): Record<Side, TeamKit> {
    const k1 = kitFromColor(color1 || DEFAULT_TEAM_COLOR[Side.Team1]);
    let k2 = kitFromColor(color2 || DEFAULT_TEAM_COLOR[Side.Team2]);
    if (distance(parseHex(k1.shirt)!, parseHex(k2.shirt)!) < CLASH_DISTANCE) {
        k2 = alternateKit(color2 || DEFAULT_TEAM_COLOR[Side.Team2]);
        // Still too close (e.g. team 1 plays in white): fall back to black.
        if (distance(parseHex(k1.shirt)!, parseHex(k2.shirt)!) < CLASH_DISTANCE) k2 = kitFromColor('#111827');
    }
    return { [Side.Team1]: k1, [Side.Team2]: k2 };
}
