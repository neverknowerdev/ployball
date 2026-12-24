// Bot opponents: their names, and the hint that wakes the worker that plays
// them online. The bot's brain is `botMoves` in lib/engine.

import { BOT_LEVELS } from '@/lib/engine';

/** The bot's team name for a level (0 Easy, 1 Medium, 2 Hard), e.g. "Hard Bot". */
export const botName = (level: number) => `${BOT_LEVELS[level] ?? 'Practice'} Bot`;

/**
 * Tells the bot worker a bot game just started or the player just moved, so
 * the bot answers sooner than its next poll. Fire and forget: the worker
 * finds the turn by itself if this is lost.
 */
export function wakeBot(): void {
    const url = process.env.NEXT_PUBLIC_BOT_WORKER_URL;
    if (!url) return;
    fetch(`${url.replace(/\/+$/, '')}/wake`, { method: 'POST', mode: 'no-cors', keepalive: true }).catch(() => {});
}
