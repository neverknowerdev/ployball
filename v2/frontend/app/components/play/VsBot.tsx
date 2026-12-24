'use client';

// Playing a bot online: which levels the canister offers, starting a game, and
// the Play hub's "Play vs bot" option with its level picker.

import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { api, errorText, ok } from '@/lib/backend';
import { wakeBot } from '@/lib/bots';
import { BOT_LEVELS, type BotLevel } from '@/lib/engine';
import { gameUrl } from '@/lib/routes';
import { useSession } from '@/app/session';
import { useAuthFlow } from '../AuthFlow';

const DESCRIPTION: Record<BotLevel, string> = {
    0: 'Learning the game',
    1: 'Plays with a plan',
    2: 'Thinks ahead',
};

/** The levels that can be played now; empty while bot games are switched off. */
export function useBotLevels(): BotLevel[] {
    const [levels, setLevels] = useState<BotLevel[]>([]);
    useEffect(() => {
        let stopped = false;
        api()
            .bot_teams()
            .then((teams) => !stopped && setLevels(teams.flatMap((t) => (t.bot_level === undefined ? [] : [t.bot_level as BotLevel]))))
            .catch(() => {});
        return () => {
            stopped = true;
        };
    }, []);
    return levels;
}

/** Starts a game against a bot and opens it. `starting` is the level being started. */
export function usePlayBot() {
    const { ensureSignedIn } = useSession();
    const [starting, setStarting] = useState<BotLevel | null>(null);
    const play = async (level: BotLevel) => {
        setStarting(level);
        try {
            await ensureSignedIn();
            const game = ok(await api().play_bot(level));
            wakeBot();
            window.location.href = gameUrl(game.id);
        } catch (e) {
            toast.error(errorText(e));
            setStarting(null);
        }
    };
    return { play, starting };
}

export function VsBot({ signedIn, disabled }: { signedIn: boolean; disabled: boolean }) {
    const levels = useBotLevels();
    const { play, starting } = usePlayBot();
    const { openSignIn } = useAuthFlow();
    const [open, setOpen] = useState(false);
    if (!levels.length) return null;
    return (
        <div className="mt-2">
            <button
                type="button"
                onClick={() => (signedIn ? setOpen((o) => !o) : openSignIn())}
                disabled={disabled}
                aria-expanded={open}
                data-testid="play-vs-bot"
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/25 bg-white/5 px-4 text-sm font-semibold text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
                <span aria-hidden="true">🤖</span> Play vs bot
            </button>
            {open && !disabled && (
                <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Bot level">
                    {levels.map((level) => (
                        <button
                            key={level}
                            type="button"
                            onClick={() => play(level)}
                            disabled={starting !== null}
                            data-testid={`play-bot-${level}`}
                            className="flex min-h-[64px] flex-col items-center justify-center rounded-lg border border-white/25 bg-white/5 px-2 py-2 text-center text-white hover:border-green-400 hover:bg-white/10 disabled:opacity-60"
                        >
                            <span className="text-sm font-bold">{starting === level ? 'Starting…' : BOT_LEVELS[level]}</span>
                            <span className="mt-0.5 text-[11px] leading-tight text-white/60">{DESCRIPTION[level]}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
