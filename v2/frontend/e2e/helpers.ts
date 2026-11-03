import { expect, type Browser, type Page } from '@playwright/test';

const run = Date.now().toString(36).slice(-5);
let n = 0;
/** A team name no other test run used: names are unique across the game. */
export const uniqueName = (base: string) => `${base} ${run}${++n}`;

/** A fresh browser context, as another person on another device. */
export async function newPlayer(browser: Browser): Promise<Page> {
    const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    return ctx.newPage();
}

/** Fills the email sign-up form in the open auth modal. */
export async function fillSignUp(page: Page, email = `${uniqueName('p').replace(/\s/g, '')}@e2e.test`) {
    // The modal may open on sign-in and switch to sign-up right after
    // mounting, so wait for either form and only switch when still needed.
    const create = page.getByRole('button', { name: 'Create an account' });
    const confirm = page.locator('#confirm');
    await expect(confirm.or(create)).toBeVisible();
    await page.waitForTimeout(300);
    if (!(await confirm.isVisible())) await create.click({ timeout: 5_000 });
    await expect(confirm).toBeVisible();
    await page.locator('#email').fill(email);
    await page.locator('#password').fill('correct horse battery');
    await page.locator('#confirm').fill('correct horse battery');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.locator('#email')).toBeHidden({ timeout: 60_000 });
    return email;
}

/** Signs up on the home page and creates a team there. */
export async function signUpWithTeam(page: Page, team: string, country = 'Brazil') {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    await fillSignUp(page);
    await page.getByRole('button', { name: 'Create Team' }).click();
    await page.locator('#teamName').fill(team);
    await page.locator('#country').selectOption({ label: country });
    await page.locator('.modal button[type="submit"], form button[type="submit"]').last().click();
    await expect(page.getByRole('heading', { name: team })).toBeVisible({ timeout: 60_000 });
}

/** Creates a public lobby with no rating filter from the Play hub; returns its code. */
export async function createPublicLobby(page: Page): Promise<string> {
    await page.goto('/play/');
    await page.getByRole('link', { name: /Create lobby/ }).click();
    await expect(page.getByRole('heading', { name: 'Create lobby' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.getByTestId('create-lobby').click();
    await expect(page.getByTestId('host-waiting')).toBeVisible({ timeout: 30_000 });
    return new URL(page.url()).searchParams.get('code')!;
}
