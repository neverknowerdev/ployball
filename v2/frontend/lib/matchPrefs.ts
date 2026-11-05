// Per-viewer preferences of the match page, kept in localStorage. Every read
// and write is guarded: storage can be unavailable (private mode, blocked).

import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_TRAIL_STYLE, TrailStyle } from '@/lib/match';

const TRAIL_KEY = 'ployball.trailStyle';
const STRIP_TIP_KEY = 'ployball.stripTip';
const PODIUMS_KEY = 'ployball.podiums';

const isTrail = (v: unknown): v is TrailStyle => Object.values(TrailStyle).includes(v as TrailStyle);

/** The viewer's trail style and a setter that remembers it. */
export function useTrailStyle(): [TrailStyle, (t: TrailStyle) => void] {
    const [style, setStyle] = useState<TrailStyle>(DEFAULT_TRAIL_STYLE);
    useEffect(() => {
        try {
            const saved = localStorage.getItem(TRAIL_KEY);
            if (isTrail(saved)) setStyle(saved);
        } catch {
            // keep the default
        }
    }, []);
    const choose = useCallback((t: TrailStyle) => {
        setStyle(t);
        try {
            localStorage.setItem(TRAIL_KEY, t);
        } catch {
            // lasts until reload
        }
    }, []);
    return [style, choose];
}

/** Whether figures stand on podiums (white = yours, dark = theirs); on by default. */
export function usePodiums(): [boolean, (on: boolean) => void] {
    const [on, setOn] = useState(true);
    useEffect(() => {
        try {
            if (localStorage.getItem(PODIUMS_KEY) === 'off') setOn(false);
        } catch {
            // keep the default
        }
    }, []);
    const choose = useCallback((v: boolean) => {
        setOn(v);
        try {
            localStorage.setItem(PODIUMS_KEY, v ? 'on' : 'off');
        } catch {
            // lasts until reload
        }
    }, []);
    return [on, choose];
}

interface StripTipState {
    shown: number;
    last: number;
    dismissed: boolean;
}

const WEEK = 7 * 86_400_000;

function readStripTip(): StripTipState {
    try {
        const v = JSON.parse(localStorage.getItem(STRIP_TIP_KEY) ?? 'null');
        if (v && typeof v.shown === 'number') return v;
    } catch {
        // fall through
    }
    return { shown: 0, last: 0, dismissed: false };
}

/**
 * The "tap the player again to switch action" toast rules: the first time a
 * strip button is used, at most once more after 7 days, never after "Got it".
 * `matchShown` limits it to once per match. Returns whether to show it now
 * and records that it was shown.
 */
export function takeStripTip(matchShown: boolean): boolean {
    if (matchShown) return false;
    const s = readStripTip();
    const now = Date.now();
    const due = !s.dismissed && (s.shown === 0 || (s.shown === 1 && now - s.last >= WEEK));
    if (!due) return false;
    try {
        localStorage.setItem(STRIP_TIP_KEY, JSON.stringify({ ...s, shown: s.shown + 1, last: now }));
    } catch {
        // shown again next time
    }
    return true;
}

export function dismissStripTipForever(): void {
    try {
        localStorage.setItem(STRIP_TIP_KEY, JSON.stringify({ ...readStripTip(), dismissed: true }));
    } catch {
        // ignore
    }
}
