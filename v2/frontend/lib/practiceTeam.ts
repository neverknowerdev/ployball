// A team the player set up during the practice match, kept in the browser until
// they sign up. The sign-up's "Your team" step prefills from it and clears it
// once the team is created.
//
// localStorage key `ployball.practiceTeam`, JSON: { name?: string, color?: number, formation?: number }

export interface PracticeTeam {
    name?: string;
    color?: number;
    formation?: number;
}

const KEY = 'ployball.practiceTeam';

export function readPracticeTeam(): PracticeTeam | null {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return null;
        const v = JSON.parse(raw);
        if (!v || typeof v !== 'object') return null;
        const t: PracticeTeam = {};
        if (typeof v.name === 'string' && v.name.trim()) t.name = v.name;
        if (Number.isInteger(v.color) && v.color >= 0) t.color = v.color;
        if (Number.isInteger(v.formation) && v.formation >= 0) t.formation = v.formation;
        return t;
    } catch {
        return null;
    }
}

export function writePracticeTeam(t: PracticeTeam): void {
    try {
        localStorage.setItem(KEY, JSON.stringify(t));
    } catch {
        // storage blocked or full: the practice team just isn't remembered
    }
}

export function clearPracticeTeam(): void {
    try {
        localStorage.removeItem(KEY);
    } catch {
        // ignore
    }
}
