// Game sound effects. Client-only and SSR-safe: audio elements are created
// lazily on first use, and every failure (autoplay policy, blocked storage) is
// swallowed so sound never breaks the game.
export type SoundName = 'move' | 'goal' | 'game-end';

const VOLUME = 0.5;
const MUTE_KEY = 'ployball:sound-muted';

const cache: Partial<Record<SoundName, HTMLAudioElement>> = {};
let muted: boolean | null = null;

export function isMuted(): boolean {
    if (muted === null) {
        try {
            muted = window.localStorage.getItem(MUTE_KEY) === '1';
        } catch {
            muted = false;
        }
    }
    return muted;
}

export function setMuted(value: boolean) {
    muted = value;
    try {
        window.localStorage.setItem(MUTE_KEY, value ? '1' : '0');
    } catch {
        // Storage unavailable: the choice lasts for this page view only.
    }
}

export function playSound(name: SoundName) {
    if (typeof window === 'undefined' || isMuted()) return;
    try {
        const audio = (cache[name] ??= Object.assign(new Audio(`/sounds/${name}.mp3`), { volume: VOLUME, preload: 'auto' }));
        audio.currentTime = 0;
        audio.play().catch(() => {});
    } catch {
        // No audio support.
    }
}
