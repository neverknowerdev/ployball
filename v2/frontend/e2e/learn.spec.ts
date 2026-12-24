import { expect, test, type Page } from '@playwright/test';

// The lessons and the practice match run in the browser only: no sign-in and
// no canister calls are needed, so a guest plays them all.

type Act = 'run' | 'tackle' | 'pass' | 'shot';

/** Plans one move: select the player, pick the action, tap the cell. */
async function plan(page: Page, player: number, act: Act, x: number, y: number) {
    await page.getByTestId(`player-me-${player}`).click();
    await page.getByTestId(`strip-${act}`).click();
    await page.getByTestId(`target-${x}-${y}`).click();
}

/** Presses Ready and waits until the turn has played on the pitch. */
async function ready(page: Page) {
    await page.getByTestId('ready').click();
    await expect(page.getByTestId('match-page')).toHaveAttribute('data-mode', 'planning', { timeout: 30_000 });
}

async function openLesson(page: Page, id: number) {
    await page.goto(`/learn/?lesson=${id}`);
    await expect(page.getByTestId('banner-title')).toBeVisible();
    await expect(page.getByTestId('player-me-0')).toBeVisible();
}

async function expectSuccess(page: Page) {
    await expect(page.getByTestId('lesson-success')).toBeVisible({ timeout: 30_000 });
}

test('a guest finds the lessons and the practice match on the home page and in How to play', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('new-player-card')).toBeVisible();
    await expect(page.getByTestId('home-learn')).toHaveAttribute('href', /\/learn\/\?lesson=1/);
    // The second button signs up (the practice match is offered in the lessons and How to play).
    await expect(page.getByTestId('home-signup')).toHaveText('Sign up and play');
    await expect(page.getByTestId('home-practice')).toHaveCount(0);
    await page.goto('/how-to-play/');
    await expect(page).toHaveURL(/\/how-to-play\/$/);
    await expect(page.getByTestId('lessons-progress')).toHaveText('0 / 6 done');
    for (let i = 1; i <= 6; i++) await expect(page.getByTestId(`lesson-${i}`)).toBeVisible();
    await expect(page.getByTestId('start-practice')).toHaveAttribute('href', /\/practice\//);
    // Six clips of the real pitch; the text rules are folded away until asked for.
    await expect(page.locator('[data-testid^="clip-"]')).toHaveCount(6);
    await expect(page.getByTestId('all-rules')).not.toHaveAttribute('open', '');
    // The old rules page now opens them on How to play.
    await page.goto('/rules-of-game/');
    await expect(page).toHaveURL(/\/how-to-play\/#rules$/);
    await expect(page.getByTestId('all-rules')).toHaveAttribute('open', '');
});

test('the six lessons can be completed in order, and a miss offers a retry', async ({ page }) => {
    // Lesson 1: run, then shoot.
    await openLesson(page, 1);
    await expect(page.getByTestId('banner-title')).toHaveText('Score a goal');
    await plan(page, 5, 'run', 11, 5);
    await ready(page);
    await expect(page.getByTestId('banner-hint')).toContainText('Now shoot');
    await plan(page, 5, 'shot', 16, 5);
    await ready(page);
    await expectSuccess(page);
    await page.getByTestId('lesson-next').click();

    // Lesson 2: running into the defender loses the ball; passing works.
    await expect(page).toHaveURL(/lesson=2/);
    await expect(page.getByTestId('player-me-5')).toBeVisible();
    await plan(page, 5, 'run', 12, 5);
    await ready(page);
    await expect(page.getByTestId('lesson-fail')).toBeVisible();
    await page.getByTestId('lesson-retry').click();
    await expect(page.getByTestId('lesson-fail')).toHaveCount(0);
    await plan(page, 5, 'pass', 13, 8);
    await ready(page);
    await plan(page, 3, 'shot', 16, 5);
    await ready(page);
    await expectSuccess(page);
    await page.getByTestId('lesson-next').click();

    // Lesson 3: tackle the cell their forward runs to.
    await expect(page).toHaveURL(/lesson=3/);
    await expect(page.getByTestId('player-me-1')).toBeVisible();
    await plan(page, 1, 'tackle', 6, 5);
    await ready(page);
    await expectSuccess(page);
    await page.getByTestId('lesson-next').click();

    // Lesson 4: a moving tackle is a miss here; Stay and tackle wins the ball.
    await expect(page).toHaveURL(/lesson=4/);
    await expect(page.getByTestId('player-me-1')).toBeVisible();
    await plan(page, 1, 'tackle', 6, 5);
    await ready(page);
    await expect(page.getByTestId('lesson-fail')).toContainText('Stay and tackle');
    await page.getByTestId('lesson-retry').click();
    await page.getByTestId('player-me-1').click();
    await page.getByTestId('strip-tackle').click();
    await page.getByTestId('stay-tackle').click();
    await expect(page.getByTestId('player-me-1')).toHaveAttribute('data-planned', 'tackle');
    await ready(page);
    await expectSuccess(page);
    await page.getByTestId('lesson-next').click();

    // Lesson 5: one lane covered is not enough; both lanes stop the pass.
    await expect(page).toHaveURL(/lesson=5/);
    await expect(page.getByTestId('player-me-1')).toBeVisible();
    await plan(page, 1, 'tackle', 6, 3);
    await ready(page);
    await expect(page.getByTestId('lesson-fail')).toBeVisible();
    await page.getByTestId('lesson-retry').click();
    await plan(page, 1, 'tackle', 6, 3);
    await plan(page, 2, 'tackle', 6, 7);
    await ready(page);
    await expectSuccess(page);
    await page.getByTestId('lesson-next').click();

    // Lesson 6: break up the line, wait for their foul, score the penalty.
    await expect(page).toHaveURL(/lesson=6/);
    await expect(page.getByTestId('player-me-3')).toBeVisible();
    await plan(page, 3, 'run', 5, 7);
    await ready(page);
    await expect(page.getByTestId('banner-hint')).toContainText('press Ready');
    await ready(page);
    await expect(page.getByTestId('banner-hint')).toContainText('penalty');
    await plan(page, 5, 'shot', 16, 3);
    await ready(page);
    await expectSuccess(page);
    await page.getByTestId('lesson-practice').click();
    await expect(page).toHaveURL(/\/practice\/$/);

    await page.goto('/how-to-play/');
    await expect(page.getByTestId('lessons-progress')).toHaveText('6 / 6 done');
});

test('lesson 6: staying in a line is a foul', async ({ page }) => {
    await openLesson(page, 6);
    await ready(page);
    await expect(page.getByTestId('lesson-fail')).toContainText('Foul');
});

test('a guest plays a practice match against Easy Bot to full time and is offered to save the team', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto('/practice/');
    await expect(page.getByTestId('local-banner')).toContainText('20 turns');
    await expect(page.getByTestId('player-me-0')).toBeVisible();
    // No clock in practice, and the bot answers at once.
    for (let turn = 1; turn <= 40; turn++) {
        if (await page.getByTestId('practice-result').isVisible()) break;
        await ready(page);
    }
    await expect(page.getByTestId('practice-result')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('practice-score')).toHaveText(/\d+ : \d+/);
    await expect(page.getByTestId('save-team')).toBeVisible();
    await expect(page.getByTestId('practice-again')).toBeVisible();
    // The practice team is kept for the sign-up's team step.
    const saved = await page.evaluate(() => localStorage.getItem('ployball.practiceTeam'));
    expect(JSON.parse(saved ?? '{}')).toHaveProperty('formation', 0);
});

test('practice goals tick off: a pass counts', async ({ page }) => {
    await page.goto('/practice/');
    await expect(page.getByTestId('player-me-5')).toBeVisible();
    await expect(page.getByTestId('goal-pass')).toHaveAttribute('data-done', 'false');
    // Kick-off: the forward (#5) passes back to a midfielder.
    await page.getByTestId('player-me-5').click();
    await page.getByTestId('strip-pass').click();
    const mid = page.getByTestId('player-me-3');
    await expect(mid).toBeVisible();
    const targets = page.locator('[data-testid^="target-"]');
    await expect(targets.first()).toBeVisible();
    // Pass to whichever teammate cell is a target.
    const box = await mid.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await ready(page);
    await expect(page.getByTestId('goal-pass')).toHaveAttribute('data-done', 'true');
});

test('the practice bot level can be picked before the first turn, and is remembered', async ({ page }) => {
    await page.goto('/practice/');
    await expect(page.getByTestId('player-me-0')).toBeVisible();
    await expect(page.getByTestId('level-0')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('team-opp')).toContainText('Easy Bot');
    await page.getByTestId('level-2').click();
    await expect(page.getByTestId('team-opp')).toContainText('Hard Bot');
    await expect(page.getByTestId('team-opp').getByTestId('bot-chip')).toHaveText('Bot · Hard');
    await page.reload();
    await expect(page.getByTestId('level-2')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('team-opp')).toContainText('Hard Bot');
    // The Hard bot answers a turn; after it the level is fixed for this match.
    await ready(page);
    await expect(page.getByTestId('turn-text')).toHaveText('Turn 2 / 20');
    await expect(page.getByTestId('level-0')).toHaveCount(0);
});
