import { expect, test } from '@playwright/test';
import { createPublicLobby, newPlayer, signUpWithTeam, uniqueName } from './helpers';

// Quick match joins the newest open lobby in the whole canister, so this test
// runs on its own, after the parallel ones (see the "solo" project in
// playwright.config.ts): another test's fresh lobby would win otherwise.

test('quick match joins the newest fitting lobby and asks to start', async ({ browser }) => {
    const a = await newPlayer(browser);
    const b = await newPlayer(browser);
    const ta = uniqueName('Quick Foxes');
    const tb = uniqueName('Quick Hares');
    await signUpWithTeam(a, ta);
    await signUpWithTeam(b, tb);
    // Equal rating everywhere, so the newest open lobby wins: A's.
    await createPublicLobby(a);
    await b.goto('/play/');
    await b.getByTestId('quick-match').click();
    await expect(b.getByTestId('matchup')).toContainText(ta);
    await expect(b.getByTestId('start-waiting')).toContainText(`Waiting for ${ta}`);
    await expect(a.getByTestId('start-confirm')).toContainText(`${tb} is ready`, { timeout: 15_000 });
    await a.getByTestId('confirm-start').click();
    await expect(a).toHaveURL(/\/game\//);
    await expect(b).toHaveURL(/\/game\//, { timeout: 15_000 });
});
