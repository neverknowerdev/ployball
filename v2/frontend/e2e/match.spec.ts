import { expect, test } from '@playwright/test';
import { findHolder, startMatch } from './helpers';

// The match page on a phone-sized viewport (the config's Pixel 7): planning by
// tapping, Ready with nothing planned, the resolution animation, History, replay.
// Tips may float over the bottom of the pitch; taps pass through them.

test('plan by tap, cycle, revert; Ready with 0 moves; resolution returns to planning; History replay', async ({ browser }) => {
    const { a, b } = await startMatch(browser);
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning');

    // Tap a player: its targets show; tap a target to plan; the planned player is marked.
    const holder = await findHolder(a);
    await a.getByTestId(`player-me-${holder}`).click();
    await expect(a.getByTestId(`player-me-${holder}`)).toHaveAttribute('data-selected', 'true');
    await expect(a.locator('[data-testid^="target-"]').first()).toBeVisible();
    // Tap again: the next available action (run, then pass for the ball carrier).
    await expect(a.getByTestId('strip-run')).toHaveAttribute('data-active', 'true');
    await a.getByTestId(`player-me-${holder}`).click();
    await expect(a.getByTestId('strip-pass')).toHaveAttribute('data-active', 'true');
    await a.locator('[data-testid^="target-"]').first().click();
    await expect(a.getByTestId(`player-me-${holder}`)).toHaveAttribute('data-planned', 'pass');
    await expect(a.getByTestId('ready')).toContainText('1 planned');

    // Tapping the planned player undoes it.
    await a.getByTestId(`player-me-${holder}`).click();
    await expect(a.getByTestId(`player-me-${holder}`)).not.toHaveAttribute('data-planned', /.+/);
    await expect(a.getByTestId('ready')).toHaveText('Ready');

    // Plan a run for a different player and send it; the other side sends nothing.
    const other = (holder + 1) % 6 === 0 ? 1 : (holder + 1) % 6;
    await a.getByTestId(`player-me-${other}`).click();
    await a.locator('[data-testid^="target-"]').first().click();
    await expect(a.getByTestId(`player-me-${other}`)).toHaveAttribute('data-planned', 'run');
    await a.getByTestId('ready').click();
    await expect(a.getByTestId('ready')).toHaveText(/Waiting for .+ · \d+s/);
    await expect(b.getByTestId('ready')).toHaveText('Ready');
    await b.getByTestId('ready').click();

    // The turn plays, then both are straight back to planning the next one.
    // (Both pages play it at once, so B may be done by the time A's animation ends.)
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'resolving', { timeout: 30_000 });
    await expect(a.getByTestId('playing')).toBeDisabled();
    for (const page of [a, b]) {
        await expect(page.getByTestId('turn-chip')).toContainText('Turn 1', { timeout: 60_000 });
        await expect(page.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning', { timeout: 30_000 });
        await expect(page.getByTestId('ready')).toHaveText('Ready');
    }

    // Plan something for turn 2, then open History: the turn is listed; replay it and exit.
    await a.getByTestId(`player-me-${other}`).click();
    await a.locator('[data-testid^="target-"]').first().click();
    await expect(a.getByTestId('ready')).toContainText('1 planned');
    await a.getByTestId('history-button').click();
    await expect(a.getByTestId('history-panel')).toBeVisible();
    await a.getByTestId('history-toggle-1').click();
    await expect(a.getByTestId('history-events-1')).toBeVisible();
    await a.getByTestId('history-replay-1').click();
    await expect(a.getByTestId('status-line')).toContainText('Replay · Turn 1');
    await expect(a.getByTestId('turn-step')).toContainText('Turn 1 of 1');
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'replay');
    await a.getByTestId('replay-next').click();
    await a.getByTestId('replay-speed').click();
    await a.getByTestId('replay-exit').click();
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning');
    // The plan made before the replay is still there.
    await expect(a.getByTestId('ready')).toContainText('1 planned');
    await expect(a.getByTestId(`player-me-${other}`)).toHaveAttribute('data-planned', 'run');

    // B gives up. The finished game offers a match replay, which a team card links to with ?replay=1.
    b.once('dialog', (d) => d.accept());
    await b.getByRole('button', { name: 'Give up' }).click();
    await expect(b.getByTestId('replay-match')).toBeVisible({ timeout: 30_000 });
    await b.goto(`${b.url()}&replay=1`);
    await expect(b.getByTestId('status-line')).toContainText('Match replay · Turn 1 of 1', { timeout: 30_000 });
    await expect(b.getByTestId('match-page')).toHaveAttribute('data-mode', 'replay');
});

test('stay and tackle: the pill plans a tackle on the own cell; tapping the player still switches action', async ({ browser }) => {
    const { a, b } = await startMatch(browser, 'Stay');
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning');
    // A defender without the ball can tackle (slot 1 or 2 is a defender).
    const holder = await findHolder(a);
    const df = holder === 1 ? 2 : 1;
    const player = a.getByTestId(`player-me-${df}`);

    // Run mode: no pill. Tap again for Tackle: the pill shows above the red cells.
    await player.click();
    await expect(a.getByTestId('strip-run')).toHaveAttribute('data-active', 'true');
    await expect(a.getByTestId('stay-tackle')).toHaveCount(0);
    await player.click();
    await expect(a.getByTestId('strip-tackle')).toHaveAttribute('data-active', 'true');
    await expect(a.getByTestId('stay-tackle')).toBeVisible();
    // The pill sits above every tackle target, so it covers none of them.
    const pill = (await a.getByTestId('stay-tackle').boundingBox())!;
    for (const t of await a.locator('[data-testid^="target-"]').all()) {
        const box = (await t.boundingBox())!;
        expect(pill.y + pill.height <= box.y + 1 || pill.y >= box.y + box.height - 1).toBe(true);
    }
    // Tapping the player still switches action (back to Run), and the pill goes.
    await player.click();
    await expect(a.getByTestId('strip-run')).toHaveAttribute('data-active', 'true');
    await expect(a.getByTestId('stay-tackle')).toHaveCount(0);

    // Tackle from the strip, then Stay and tackle: planned as a tackle that stays on its cell.
    await a.getByTestId('strip-tackle').click();
    await a.getByTestId('stay-tackle').click();
    await expect(player).toHaveAttribute('data-planned', 'tackle');
    await expect(a.getByTestId('ready')).toContainText('1 planned');
    await expect(a.getByTestId('stay-tackle')).toHaveCount(0);
    // Tapping the planned player undoes it, as with any move; plan it again.
    await player.click();
    await expect(player).not.toHaveAttribute('data-planned', /.+/);
    await player.click();
    await player.click();
    await a.getByTestId('stay-tackle').click();
    await expect(player).toHaveAttribute('data-planned', 'tackle');

    // The canister accepts it; after the turn the defender is not off balance (a tackle on the own cell never unbalances).
    await a.getByTestId('ready').click();
    await b.getByTestId('ready').click();
    await expect(a.getByTestId('turn-chip')).toContainText('Turn 1', { timeout: 60_000 });
    await expect(a.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning', { timeout: 30_000 });
    await expect(player).not.toHaveAttribute('data-off-balance', 'true');
    await player.click();
    await player.click();
    await expect(a.getByTestId('stay-tackle')).toBeVisible();
});
