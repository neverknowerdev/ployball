import { expect, test } from '@playwright/test';
import { fillSignUp, newPlayer, uniqueName } from './helpers';

// Sign up and create team are one action in two steps: the sign-in dialog
// continues to "Your team" instead of closing.

test('email sign-up continues to step 2 with a preselected country; Create team lands on home with the team', async ({ browser }) => {
    // A Brazilian browser: the country is guessed from the language region.
    const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    const page = await ctx.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in' }).first().click();

    // Step 1 shows the indicator once we know it is a new account.
    const email = `${uniqueName('s').replace(/\s/g, '')}@e2e.test`;
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByLabel('Repeat password')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('signup-steps')).toHaveText('1 Account · 2 Team');
    await page.getByLabel('Create a password').fill('correct horse battery');
    await page.getByLabel('Repeat password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Create account' }).click();
    // A new account is offered a passkey once; say "Not now".
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await notNow.click();

    // Step 2: same dialog, indicator, country guessed from the browser, colour and formation preset.
    await expect(page.getByRole('dialog', { name: 'Your team' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('signup-steps')).toHaveText('1 Account · 2 Team');
    await expect(page.locator('#country option:checked')).toHaveText('Brazil');
    await expect(page.getByTestId('country-hint')).toHaveText('Your team plays under this flag on the leaderboard. You can change it.');

    const team = uniqueName('Two Step FC');
    await page.locator('#teamName').fill(team);
    await page.getByTestId('team-form').getByRole('button', { name: 'Create team', exact: true }).click();

    await expect(page.getByRole('dialog', { name: 'Your team' })).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: team })).toBeVisible({ timeout: 60_000 });

    // A new team (under 5 games) sees "Learn how to play" on home and in the account menu.
    await expect(page.getByTestId('learn-card')).toBeVisible();
    await expect(page.getByTestId('learn-card-lessons')).toHaveAttribute('href', /\/learn\/\?lesson=1/);
    await page.getByRole('button', { name: /^Account:/ }).click();
    await expect(page.getByTestId('menu-learn')).toBeVisible();
    await page.getByRole('button', { name: /^Account:/ }).click();
    // Closing the card keeps it closed after a reload.
    await page.getByTestId('learn-card-close').click();
    await expect(page.getByTestId('learn-card')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: team })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('learn-card')).toHaveCount(0);
    await ctx.close();
});

test('closing step 2 keeps the account; Play Now opens the team step again', async ({ browser }) => {
    const page = await newPlayer(browser);
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    await fillSignUp(page);
    await expect(page.getByTestId('team-form')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('dialog', { name: 'Your team' }).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('team-form')).toHaveCount(0);

    await page.getByRole('button', { name: 'Play Now' }).click();
    await expect(page.getByTestId('team-form')).toBeVisible();
    const team = uniqueName('Late Team');
    await page.locator('#teamName').fill(team);
    await page.locator('#country').selectOption({ label: 'Spain' });
    await page.getByTestId('team-form').getByRole('button', { name: 'Create team', exact: true }).click();
    await expect(page.getByRole('heading', { name: team })).toBeVisible({ timeout: 60_000 });
});

test('after a practice match, Save your team signs up, creates the team from the practice and goes home', async ({ browser }) => {
    const page = await newPlayer(browser);
    await page.goto('/practice/');
    await expect(page.getByTestId('player-me-0')).toBeVisible();
    page.once('dialog', (d) => d.accept());
    await page.getByTestId('give-up').click();
    await page.getByTestId('save-team').click();
    await fillSignUp(page);
    await expect(page.getByTestId('team-form')).toBeVisible({ timeout: 30_000 });
    const team = uniqueName('Practice FC');
    await page.locator('#teamName').fill(team);
    await page.getByTestId('team-form').getByRole('button', { name: 'Create team', exact: true }).click();
    await expect(page).toHaveURL(/\/$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: team })).toBeVisible({ timeout: 60_000 });
    // The practice team is used up once the real team exists.
    expect(await page.evaluate(() => localStorage.getItem('ployball.practiceTeam'))).toBeNull();
});
