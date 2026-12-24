// Small "BOT" chip with the level, shown next to a bot's team name. It has its
// own background, so it reads on both the light cards and the dark screens.

import { BOT_LEVELS } from '@/lib/engine';

export function BotChip({ team, className = '' }: { team: { bot_level?: number }; className?: string }) {
    if (team.bot_level === undefined) return null;
    const level = BOT_LEVELS[team.bot_level];
    return (
        <span
            className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-sky-200 px-1 py-0.5 text-[9px] font-bold uppercase leading-none text-sky-950 ${className}`}
            title={level ? `Computer opponent, ${level} level` : 'Computer opponent'}
            data-testid="bot-chip"
        >
            Bot{level ? ` · ${level}` : ''}
        </span>
    );
}
