// EXPERIMENT (not used by the game yet): every palette colour has a light
// "home" shade and a dark "away" shade, so a team keeps its own colour in
// both kits. When two teams share a colour, one wears light and the other
// dark. Used by /pitch-preview to judge whether this can replace the
// separately chosen away colour.

import type { TeamKit } from './kits';

type Rgb = [number, number, number];

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (c: Rgb) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v + (b[i] - v) * t) as Rgb;
const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [17, 24, 39];

function luminance([r, g, b]: Rgb): number {
    const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Same perceptual distance as lib/kits.ts. */
export function distance(a: string, b: string): number {
    const [x, y] = [parse(a), parse(b)];
    const rm = (x[0] + y[0]) / 2;
    const [dr, dg, db] = [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
    return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

/** Light home shade: a pale tint of the colour, with the full colour as trim and shorts. */
export function lightKit(hex: string): TeamKit {
    const c = parse(hex);
    const pale = luminance(c) > 0.45;
    // Already-light colours (white, yellow, sky) stay as they are; black becomes a light grey.
    const shirt = luminance(c) < 0.02 ? mix(c, WHITE, 0.7) : pale ? c : mix(c, WHITE, 0.55);
    return {
        shirt: toHex(shirt),
        shorts: toHex(pale || luminance(c) < 0.02 ? mix(c, INK, 0.6) : c),
        trim: toHex(pale ? mix(c, INK, 0.6) : c),
        socks: toHex(pale ? shirt : c),
        gloves: '#d9f99d',
    };
}

/** Dark away shade: a deep version of the colour, with the bright colour as trim. */
export function darkKit(hex: string): TeamKit {
    const c = parse(hex);
    // White becomes slate; black stays black with grey trim.
    const isWhite = luminance(c) > 0.85;
    const isBlack = luminance(c) < 0.02;
    const shirt = isWhite ? ([71, 85, 105] as Rgb) : isBlack ? c : mix(c, INK, 0.62);
    return {
        shirt: toHex(shirt),
        shorts: toHex(mix(shirt, INK, 0.5)),
        trim: toHex(isWhite ? WHITE : isBlack ? ([156, 163, 175] as Rgb) : c),
        socks: toHex(isWhite || isBlack ? shirt : c),
        gloves: '#fde047',
    };
}
