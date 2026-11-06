import { expect, type Browser, type Page } from '@playwright/test';

// Workers run in parallel processes, so the worker index keeps two of them
// that start in the same millisecond apart.
const run = Date.now().toString(36).slice(-5) + (process.env.TEST_PARALLEL_INDEX ?? '0');
let n = 0;
/** A team name no other test run used: names are unique across the game. */
export const uniqueName = (base: string) => `${base} ${run}${++n}`;

/** A fresh browser context, as another person on another device. */
export async function newPlayer(browser: Browser): Promise<Page> {
    const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    return ctx.newPage();
}

/** Signs up with email in the open sign-in dialog (email first, then a new password). */
export async function fillSignUp(page: Page, email = `${uniqueName('p').replace(/\s/g, '')}@e2e.test`) {
    const emailField = page.getByLabel('Email', { exact: true });
    await expect(emailField).toBeVisible();
    await emailField.fill(email);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const repeat = page.getByLabel('Repeat password');
    await expect(repeat).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Create a password').fill('correct horse battery');
    await repeat.fill('correct horse battery');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(repeat).toBeHidden({ timeout: 60_000 });
    // A new account is offered a passkey once; say "Not now".
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await notNow.click();
    return email;
}

/** Fills the team form (sign-up step 2, or the Create Team modal) and submits it. */
export async function createTeamStep(page: Page, team: string, country = 'Brazil') {
    const form = page.getByTestId('team-form');
    await expect(form).toBeVisible({ timeout: 30_000 });
    await form.locator('#teamName').fill(team);
    await form.locator('#country').selectOption({ label: country });
    await form.getByRole('button', { name: 'Create team', exact: true }).click();
}

/** Signs up on the home page and creates a team there (two steps in one dialog). */
export async function signUpWithTeam(page: Page, team: string, country = 'Brazil') {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    await fillSignUp(page);
    // The sign-in dialog continues to step 2, "Your team".
    await createTeamStep(page, team, country);
    await expect(page.getByRole('heading', { name: team })).toBeVisible({ timeout: 60_000 });
}

/** Creates a public lobby with no rating filter from the Play hub; returns its code. */
export async function createPublicLobby(page: Page): Promise<string> {
    await page.goto('/play/');
    await page.getByRole('link', { name: /Create game/ }).click();
    await expect(page.getByRole('heading', { name: 'Create lobby' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // The rating filter defaults to "Near me"; these tests want any opponent.
    await page.getByRole('radio', { name: /^Any/ }).click();
    await page.getByTestId('create-lobby').click();
    await expect(page.getByTestId('host-waiting')).toBeVisible({ timeout: 30_000 });
    return new URL(page.url()).searchParams.get('code')!;
}

/** Two signed-up teams in a started game; `a` hosted the lobby. Both pages are on the match page. */
export async function startMatch(browser: Browser, base = 'Match') {
    const a = await newPlayer(browser);
    const b = await newPlayer(browser);
    await signUpWithTeam(a, uniqueName(`${base} Foxes`));
    await signUpWithTeam(b, uniqueName(`${base} Hares`));
    await joinMatch(a, b);
    return { a, b };
}

/** `a` hosts a public lobby, `b` joins and both start the game. Both pages end on the match page. */
export async function joinMatch(a: Page, b: Page) {
    const code = await createPublicLobby(a);
    await b.goto(`/lobby/?code=${code}`);
    await b.getByTestId('join-lobby').click();
    await b.getByTestId('start-game').click();
    await expect(a.getByTestId('start-confirm')).toBeVisible({ timeout: 15_000 });
    await a.getByTestId('confirm-start').click();
    await expect(a).toHaveURL(/\/game\//);
    await expect(b).toHaveURL(/\/game\//, { timeout: 15_000 });
    await expect(a.getByTestId('pitch')).toBeVisible({ timeout: 30_000 });
    await expect(b.getByTestId('pitch')).toBeVisible({ timeout: 30_000 });
}

/** The slot of our player who has the ball (the only one that can pass), by selecting each card. */
export async function findHolder(page: Page): Promise<number> {
    // read the ball icon on the cards; clicking a card would select that player
    await expect(page.locator('[data-testid^="card-"][data-ball="true"]')).toHaveCount(1, { timeout: 10_000 }).catch(() => {});
    for (let id = 0; id < 6; id++) {
        if ((await page.getByTestId(`card-${id}`).getAttribute('data-ball')) === 'true') return id;
    }
    throw new Error('nobody on our team has the ball');
}
