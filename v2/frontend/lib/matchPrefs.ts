// Per-viewer preferences of the match page, kept in localStorage. Every read
// and write is guarded: storage can be unavailable (private mode, blocked).

import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_TRAIL_STYLE, TrailStyle } from '@/lib/match';

const TRAIL_KEY = 'ployball.trailStyle';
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
