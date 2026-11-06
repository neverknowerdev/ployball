import { expect, test } from '@playwright/test';
import { newPlayer, startMatch } from './helpers';

// The match page's message places: teach-once tips over the pitch, the status
// line with its Turn chip, the claim-win sheet, and what a spectator sees.

test('tips teach once, the status line and Turn chip, claim sheet, spectator view', async ({ browser }) => {
    const { a, b } = await startMatch(browser, 'Ui');

    // A new player is shown where to start. "Hide all tips" turns tips off; the style menu turns them back on.
    await expect(a.getByTestId('tip')).toHaveAttribute('data-tip', 'select');
    // In a team's first games the status line offers the lessons; closing it hides it for good.
    await expect(a.getByTestId('status-line')).toContainText('Learn how to play');
    await a.getByTestId('status-close').click();
    await expect(a.getByTestId('status-line')).toHaveAttribute('data-tone', 'empty');
    expect(await a.evaluate(() => localStorage.getItem('ployball.hideLearnCard'))).toBe('1');
    await a.getByTestId('tip-menu').click();
    await a.getByTestId('tip-hide-all').click();
    await expect(a.getByTestId('tip')).toHaveCount(0);
    await a.getByTestId('style-button').click();
    await expect(a.getByTestId('style-tips-off')).toHaveAttribute('aria-pressed', 'true');
    await a.getByTestId('style-tips-on').click();
    await a.getByTestId('style-button').click();
    await expect(a.getByTestId('tip')).toHaveAttribute('data-tip', 'select');

    // Selecting a player is what the first tip teaches: it goes, and the next tip (switching action)
    // takes its place for the rest of the turn. "Got it" marks a tip done and the next one that
    // applies shows: with a move planned, the undo tip. Taps reach the pitch through the tip.
    await a.getByTestId('card-1').click();
    await expect(a.getByTestId('tip')).toHaveAttribute('data-tip', 'cycle');
    await a.locator('[data-testid^="target-"]').first().click();
    await expect(a.getByTestId('tip')).toHaveAttribute('data-tip', 'cycle');
    await a.getByTestId('tip-menu').click();
    await a.getByTestId('tip-done').click();
    await expect(a.getByTestId('tip')).toHaveAttribute('data-tip', 'undo');
    await a.getByTestId('tip-menu').click();
    await a.getByTestId('tip-done').click();
    await expect(a.locator('[data-testid="tip"][data-tip="undo"]')).toHaveCount(0);
    // Done tips stay done after a reload (stored on the device).
    await a.reload();
    await expect(a.getByTestId('pitch')).toBeVisible({ timeout: 30_000 });
    await expect(a.locator('[data-testid="tip"][data-tip="select"]')).toHaveCount(0);

    // A spectator: no cards or action buttons, a LIVE line with both teams' state.
    const gameUrl = a.url();
    const viewer = await newPlayer(browser);
    await viewer.goto(gameUrl);
    await expect(viewer.getByTestId('pitch')).toBeVisible({ timeout: 30_000 });
    await expect(viewer.getByTestId('status-line')).toHaveAttribute('data-tone', 'live');
    await expect(viewer.getByTestId('status-line')).toContainText('thinking');
    await expect(viewer.getByTestId('cards')).toHaveCount(0);
    await expect(viewer.getByTestId('strip')).toHaveCount(0);

    // Both send; after the turn the Turn chip opens that turn in History.
    await a.getByTestId('ready').click();
    await expect(a.getByTestId('status-line')).toContainText('Locked in');
    await expect(viewer.getByTestId('status-line')).toContainText('is ready');
    await b.getByTestId('ready').click();
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'resolving', { timeout: 30_000 });
    await expect(a.getByTestId('playing')).toBeDisabled();
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning', { timeout: 30_000 });
    await expect(a.getByTestId('turn-chip')).toContainText('Turn 1');
    await a.getByTestId('turn-chip').click();
    await expect(a.getByTestId('history-panel')).toBeVisible();
    await expect(a.getByTestId('history-toggle-1')).toBeVisible();
    await a.getByTestId('history-close').click();

    // A sends turn 2, then B's clock runs out (the browser clock jumps ahead):
    // Claim win opens the sheet; Keep waiting closes it; claiming early is refused
    // by the canister and shows in the status line.
    await expect(a.getByTestId('history-panel')).toBeHidden();
    await a.getByTestId('ready').click();
    await expect(a.getByTestId('ready')).toHaveText(/Waiting for .+ · \d+s/);
    await a.clock.setFixedTime(Date.now() + 15 * 60_000);
    await expect(a.getByTestId('status-line')).toContainText('out of time');
    await a.getByTestId('claim-win').click();
    await expect(a.getByTestId('claim-sheet')).toContainText('Fair play');
    await a.getByTestId('claim-cancel').click();
    await expect(a.getByTestId('claim-sheet')).toHaveCount(0);
    await a.getByTestId('claim-win').click();
    await a.getByTestId('claim-confirm').click();
    await expect(a.getByTestId('status-line')).toHaveAttribute('data-tone', 'error');
    await expect(a.getByTestId('status-line')).toContainText('Could not claim the win');
});
