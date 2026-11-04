import { expect, test } from '@playwright/test';
import { createPublicLobby, fillSignUp, newPlayer, signUpWithTeam, uniqueName } from './helpers';

test('public lobby: browse, join, ask to start, confirm, watch live', async ({ browser }) => {
    const host = await newPlayer(browser);
    const guest = await newPlayer(browser);
    const hostTeam = uniqueName('Red Lions');
    const guestTeam = uniqueName('Blue Hawks');
    await signUpWithTeam(host, hostTeam);
    await signUpWithTeam(guest, guestTeam, 'Spain');

    // Host opens a public lobby; the home page shows it as waiting.
    const code = await createPublicLobby(host);
    await expect(host.getByTestId('lobby-visibility')).toContainText('Listed in Browse for 30 more min');
    await host.goto('/');
    await expect(host.getByTestId('open-lobby-card')).toContainText('Your lobby is open');
    await expect(host.getByTestId('open-lobby-card')).toContainText('min left in Browse');

    // Guest finds it in Browse, newest first, with its age, and joins.
    // The Play flow is one modal: steps swap without a page load.
    await guest.goto('/');
    await guest.getByRole('button', { name: 'Play Now' }).click();
    await expect(guest).toHaveURL(/\/play\/$/);
    await guest.evaluate(() => ((window as unknown as { stayed?: boolean }).stayed = true));
    await guest.getByRole('link', { name: /Browse lobbies/ }).click();
    await expect(guest).toHaveURL(/\/lobbies\/$/);
    await guest.getByRole('tab', { name: 'All' }).click();
    const item = guest.getByTestId('lobby-item').filter({ hasText: hostTeam });
    await expect(item).toContainText('Created just now');
    await item.getByRole('button', { name: 'Join' }).click();
    await expect(guest).toHaveURL(new RegExp(`code=${code}`));
    expect(await guest.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
    const matchup = guest.getByTestId('matchup');
    await expect(matchup).toContainText(hostTeam);
    await expect(matchup).toContainText(guestTeam);
    await expect(matchup.getByTestId('head-to-head')).toContainText('First meeting');
    // Joining does not ask to start by itself.
    await expect(guest.getByTestId('start-waiting')).toHaveCount(0);

    // The host's home card says the opponent joined; it leads to the lobby.
    await expect(host.getByTestId('open-lobby-card')).toContainText(`${guestTeam} is in your lobby`, { timeout: 15_000 });
    await host.getByTestId('open-lobby-card').getByRole('link', { name: 'Start game' }).click();
    await expect(host.getByTestId('matchup')).toContainText(guestTeam);

    // Guest asks; host gets the confirm dialog and starts; both land in the game.
    await guest.getByTestId('start-game').click();
    await expect(guest.getByTestId('start-waiting')).toContainText(`Waiting for ${hostTeam} to confirm`);
    await expect(host.getByTestId('start-confirm')).toContainText(`${guestTeam} is ready`);
    await host.getByTestId('confirm-start').click();
    await expect(host).toHaveURL(/\/game\/\?id=\d+/);
    await expect(guest).toHaveURL(/\/game\/\?id=\d+/, { timeout: 15_000 });
    const gameId = new URL(host.url()).searchParams.get('id');

    // Someone opening the link now can watch, without signing in.
    const visitor = await newPlayer(browser);
    await visitor.goto(`/lobby/?code=${code}`);
    await expect(visitor.getByTestId('lobby-started')).toContainText(hostTeam);
    await visitor.getByTestId('watch-live').click();
    await expect(visitor).toHaveURL(new RegExp(`/game/\\?id=${gameId}`));

    // Live games: the match is there with rating, turns and a red LIVE badge.
    await visitor.clock.install();
    await visitor.goto('/live/');
    const card = visitor.getByTestId('live-card').filter({ hasText: hostTeam });
    await expect(card).toContainText(guestTeam);
    await expect(card).toContainText('Turn 0 of');
    await expect(card.getByTestId('live-badge')).toBeVisible();
    await expect(card).not.toContainText('min');
    // Three quiet minutes later the badge turns into a grey clock, whole minutes only.
    await visitor.clock.fastForward('03:00');
    await expect(card.getByTestId('idle-badge')).toContainText(/No moves for 3 min/);
    await card.click();
    const info = visitor.getByTestId('live-info');
    await expect(info).toContainText(hostTeam);
    // New teams: the form row says so instead of showing dots.
    await expect(info).toContainText('No games yet');
    await expect(info.getByTestId('watch-game')).toHaveAttribute('href', `/game/?id=${gameId}`);
});

test('link visitor signs up, creates a team inline, joins; start request can be declined and times out', async ({ browser }) => {
    const host = await newPlayer(browser);
    const hostTeam = uniqueName('Gold Bees');
    await signUpWithTeam(host, hostTeam);
    const code = await createPublicLobby(host);

    // A first-time visitor sees the invite, not a sign-in form, and the How to play row.
    const guest = await newPlayer(browser);
    await guest.goto(`/lobby/?code=${code}`);
    await expect(guest.getByTestId('lobby-invite')).toContainText(hostTeam);
    await expect(guest.getByTestId('lobby-invite')).toContainText('Any rating');
    await expect(guest.getByLabel('Email', { exact: true })).toHaveCount(0);
    await guest.getByRole('button', { name: /How to play/ }).click();
    await expect(guest.getByTestId('how-to-play')).toContainText('15×11');
    await guest.getByTestId('how-to-play').getByRole('button', { name: 'Close' }).click();
    await expect(guest.getByTestId('how-to-play')).toHaveCount(0);

    // Sign in to play opens the normal sign-up flow; then the team form, then Join.
    await guest.getByTestId('sign-in-to-play').click();
    await fillSignUp(guest);
    const guestTeam = uniqueName('Green Owls');
    const inline = guest.getByTestId('inline-team');
    await inline.getByLabel('Team name').fill(guestTeam);
    await inline.getByLabel('Country').selectOption({ label: 'Japan' });
    await inline.getByRole('button', { name: 'Create team' }).click();
    await guest.getByTestId('join-lobby').click();
    await expect(guest.getByTestId('matchup')).toContainText(guestTeam);
    await expect(host.getByTestId('matchup')).toContainText(guestTeam, { timeout: 15_000 });

    // The host asks; the guest says "Not now": both dialogs close, both stay seated.
    await host.getByTestId('start-game').click();
    await expect(guest.getByTestId('start-confirm')).toContainText(`${hostTeam} is ready`);
    await guest.getByRole('button', { name: 'Not now' }).click();
    await expect(guest.getByTestId('start-confirm')).toHaveCount(0);
    await expect(host.getByTestId('start-waiting')).toHaveCount(0, { timeout: 15_000 });
    // Declined is not timed out: no notice on either side.
    await expect(host.getByTestId('start-timed-out')).toHaveCount(0);
    await expect(guest.getByTestId('start-timed-out')).toHaveCount(0);

    // The guest asks and nobody answers: after the request window both see it lapse.
    await guest.getByTestId('start-game').click();
    await expect(guest.getByTestId('start-waiting')).toBeVisible();
    await expect(host.getByTestId('start-confirm')).toBeVisible();
    await expect(guest.getByTestId('start-timed-out')).toBeVisible({ timeout: 45_000 });
    await expect(host.getByTestId('start-timed-out')).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByTestId('matchup')).toContainText(hostTeam);

    // The guest leaves; the host is back to waiting.
    await guest.getByRole('button', { name: 'Leave lobby' }).click();
    await expect(guest).toHaveURL(/\/play\//);
    await expect(host.getByTestId('host-waiting')).toBeVisible({ timeout: 15_000 });
});

test('private lobby with an invited team found by search', async ({ browser }) => {
    const host = await newPlayer(browser);
    const friend = await newPlayer(browser);
    const stranger = await newPlayer(browser);
    const hostTeam = uniqueName('Night Owls');
    const friendTeam = uniqueName('Sea Wolves');
    await signUpWithTeam(host, hostTeam);
    await signUpWithTeam(friend, friendTeam);
    await signUpWithTeam(stranger, uniqueName('Sand Cats'));

    await host.goto('/lobby/new/');
    // Rating bounds only appear for Custom.
    await expect(host.getByLabel('Min rating')).toHaveCount(0);
    await host.getByRole('radio', { name: /Near me/ }).click();
    await expect(host.getByLabel('Min rating')).toHaveCount(0);
    await host.getByRole('radio', { name: /Custom/ }).click();
    await expect(host.getByLabel('Min rating')).toBeVisible();
    await expect(host.getByLabel('Max rating')).toBeVisible();

    // Private: type-ahead search by team name, pick with the keyboard.
    await host.getByRole('radio', { name: /Private/ }).click();
    const search = host.getByRole('combobox', { name: 'Search teams by name' });
    await search.pressSequentially(friendTeam.slice(0, 8), { delay: 30 });
    await search.fill(friendTeam);
    await expect(host.getByRole('option', { name: new RegExp(friendTeam) })).toBeVisible();
    await search.press('Enter');
    await expect(host.getByTestId('invited-team')).toContainText(friendTeam);
    await expect(host.getByLabel('Min rating')).toHaveCount(0);
    await host.getByTestId('create-lobby').click();
    await expect(host.getByTestId('lobby-visibility')).toContainText(`Invite for ${friendTeam}`);
    const code = new URL(host.url()).searchParams.get('code')!;

    // Not in the public list; the stranger is turned away at the link.
    await stranger.goto('/lobbies/');
    await stranger.getByRole('tab', { name: 'All' }).click();
    await expect(stranger.getByTestId('lobby-list')).not.toContainText(hostTeam);
    await stranger.goto(`/lobby/?code=${code}`);
    await expect(stranger.getByText(`This lobby is an invite for ${friendTeam}`)).toBeVisible();

    // The friend sees it under Invites and joins.
    await friend.goto('/lobbies/');
    await friend.getByRole('tab', { name: /Invites/ }).click();
    const invite = friend.getByTestId('lobby-item').filter({ hasText: hostTeam });
    await expect(invite).toContainText('Invite for your team');
    await invite.getByRole('button', { name: 'Join' }).click();
    await expect(friend.getByTestId('matchup')).toContainText(hostTeam);
});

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

test('a finished game shows in form dots and head to head at the next lobby', async ({ browser }) => {
    const a = await newPlayer(browser);
    const b = await newPlayer(browser);
    const ta = uniqueName('Iron Bulls');
    const tb = uniqueName('Snow Lynx');
    await signUpWithTeam(a, ta);
    await signUpWithTeam(b, tb);

    const play = async () => {
        const code = await createPublicLobby(a);
        await b.goto(`/lobby/?code=${code}`);
        await b.getByTestId('join-lobby').click();
        await b.getByTestId('start-game').click();
        await expect(a.getByTestId('start-confirm')).toBeVisible({ timeout: 15_000 });
        await a.getByTestId('confirm-start').click();
        await expect(b).toHaveURL(/\/game\//, { timeout: 15_000 });
        return code;
    };
    // B gives up: A wins 3:0.
    await play();
    b.once('dialog', (d) => d.accept());
    await b.getByRole('button', { name: 'Give up' }).click();
    await expect(b.getByText(/SURRENDERED|surrender/i).first()).toBeVisible();

    // At the next lobby both see the result: form dots and head to head.
    const code = await createPublicLobby(a);
    await b.goto(`/lobby/?code=${code}`);
    const invite = b.getByTestId('lobby-invite');
    await expect(invite.getByTestId('form-dots')).toHaveAttribute('title', /Last 1: Win/);
    await expect(b.getByTestId('head-to-head')).toContainText('0W 0D 1L');
    await b.getByTestId('join-lobby').click();
    await expect(a.getByTestId('head-to-head')).toContainText('1W 0D 0L', { timeout: 15_000 });
    await expect(a.getByTestId('matchup').getByTestId('form-dots').nth(1)).toHaveAttribute('title', /Last 1: Loss/);
});

test('a team hosting its own lobby still sees the lobby it joined and can confirm a start', async ({ browser }) => {
    const host = await newPlayer(browser);
    const guest = await newPlayer(browser);
    const hostTeam = uniqueName('Gold Bears');
    const guestTeam = uniqueName('Grey Wolves');
    await signUpWithTeam(host, hostTeam);
    await signUpWithTeam(guest, guestTeam);

    // Both open a lobby; the guest then takes a seat in the host's.
    const code = await createPublicLobby(host);
    await createPublicLobby(guest);
    await guest.goto(`/lobby/?code=${code}`);
    await guest.getByTestId('join-lobby').click();
    await expect(guest.getByTestId('matchup')).toContainText(hostTeam);

    // Home shows both cards: the guest's own lobby and the seat.
    await guest.goto('/');
    await expect(guest.getByTestId('open-lobby-card')).toContainText('Your lobby is open');
    await expect(guest.getByTestId('joined-lobby-card')).toContainText(`${hostTeam}'s lobby`);

    // The host asks to start; the seat card says so and leads to the confirm dialog.
    await expect(host.getByTestId('matchup')).toContainText(guestTeam, { timeout: 15_000 });
    await host.getByTestId('start-game').click();
    const seat = guest.getByTestId('joined-lobby-card');
    await expect(seat).toContainText(`${hostTeam} wants to start the game`, { timeout: 15_000 });
    await seat.getByRole('link', { name: 'Confirm start' }).click();
    await expect(guest.getByTestId('start-confirm')).toContainText(`${hostTeam} is ready`);
    await guest.getByTestId('confirm-start').click();
    await expect(guest).toHaveURL(/\/game\/\?id=\d+/);
    await expect(host).toHaveURL(/\/game\/\?id=\d+/, { timeout: 15_000 });
});
