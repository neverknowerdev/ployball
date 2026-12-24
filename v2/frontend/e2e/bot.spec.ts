import { expect, test } from '@playwright/test';
import { newPlayer, signUpWithTeam, uniqueName } from './helpers';

// A game against a bot on the local network. The bot is played by the bot
// runner (v2/bot-worker, `npm run local`), which CI starts after creating the
// three bots; set E2E_BOTS=1 to run this where that runner is up.
test.skip(!process.env.E2E_BOTS, 'needs the bots and the bot runner (E2E_BOTS=1)');

test('play vs Easy bot: the bot is labelled, thinks, moves, and turns resolve', async ({ browser }) => {
    const a = await newPlayer(browser);
    await signUpWithTeam(a, uniqueName('Bot Sparrows'));
    await a.goto('/play/');
    await a.getByTestId('play-vs-bot').click();
    await expect(a.getByTestId('play-bot-2')).toBeVisible();
    await a.getByTestId('play-bot-0').click();
    await expect(a).toHaveURL(/\/game\//, { timeout: 30_000 });
    await expect(a.getByTestId('pitch')).toBeVisible({ timeout: 30_000 });
    await expect(a.getByTestId('team-opp')).toContainText('Easy Bot');
    await expect(a.getByTestId('team-opp').getByTestId('bot-chip')).toBeVisible();

    // Two turns: Ready with no moves, and the bot answers within a few seconds.
    for (const turn of [1, 2]) {
        await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning', { timeout: 30_000 });
        await a.getByTestId('ready').click();
        await expect(a.getByTestId('turn-chip')).toContainText(`Turn ${turn}`, { timeout: 60_000 });
    }

    // Giving up ends the game; the player can start another one straight away.
    a.once('dialog', (d) => d.accept());
    await a.getByTestId('give-up').click();
    await expect(a.getByTestId('result-modal')).toBeVisible({ timeout: 30_000 });
    await a.goto('/play/');
    await a.getByTestId('play-vs-bot').click();
    await a.getByTestId('play-bot-1').click();
    await expect(a).toHaveURL(/\/game\//, { timeout: 30_000 });
    await expect(a.getByTestId('team-opp')).toContainText('Medium Bot', { timeout: 30_000 });
});
