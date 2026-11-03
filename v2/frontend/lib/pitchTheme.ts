// How players are drawn on the pitch. A per-viewer preference, kept in
// localStorage; the game itself doesn't depend on it.

import { useCallback, useEffect, useState } from 'react';

export enum PitchTheme {
    /** Side-on footballers standing on team-colour discs. */
    Figures = 'figures',
    /** Footballers seen from above, like the pitch. */
    TopDown = 'topdown',
    /** Team-colour discs with the role inside. */
    Tokens = 'tokens',
}

export const PITCH_THEMES: { id: PitchTheme; label: string }[] = [
    { id: PitchTheme.Figures, label: 'Players' },
    { id: PitchTheme.TopDown, label: 'Top view' },
    { id: PitchTheme.Tokens, label: 'Tokens' },
];

export const DEFAULT_PITCH_THEME = PitchTheme.Figures;
const STORAGE_KEY = 'ployball.pitchTheme';

const isTheme = (v: unknown): v is PitchTheme => Object.values(PitchTheme).includes(v as PitchTheme);

/** The viewer's chosen theme and a setter that remembers it. */
export function usePitchTheme(): [PitchTheme, (t: PitchTheme) => void] {
    const [theme, setTheme] = useState<PitchTheme>(DEFAULT_PITCH_THEME);
    useEffect(() => {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (isTheme(saved)) setTheme(saved);
        } catch {
            // Storage unavailable: keep the default.
        }
    }, []);
    const choose = useCallback((t: PitchTheme) => {
        setTheme(t);
        try {
            localStorage.setItem(STORAGE_KEY, t);
        } catch {
            // Private mode: the choice lasts until reload.
        }
    }, []);
    return [theme, choose];
}
