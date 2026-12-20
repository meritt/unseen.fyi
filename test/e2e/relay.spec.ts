import {
  type Browser,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';

import { closeAll, newPeerContext } from './fixtures/file-helpers.ts';
import { useProdDist } from './fixtures/prod-dist.ts';
import { enableVirtualAuthenticator } from './fixtures/webauthn.ts';

test.setTimeout(60_000);

const prodDist = useProdDist();

type Room = {
  readonly contexts: readonly BrowserContext[];
  readonly alice: Page;
  readonly bob: Page;
};

const expectState = async (page: Page, state: string): Promise<void> => {
  await expect(page.locator('main.chat')).toHaveAttribute('data-state', state, {
    timeout: 15_000,
  });
};

const event = (page: Page, name: string): Locator =>
  page.locator(`.chat__system[data-event="${name}"]`);

const send = async (from: Page, to: Page, body: string): Promise<void> => {
  await from.locator('.composer__field').fill(body);
  await from.locator('.composer__send').click();
  await expect(to.locator('.chat__msg--in').last()).toHaveText(body);
};

const openRoom = async (
  browser: Browser,
  prepare: (page: Page) => Promise<unknown> = async () => undefined,
): Promise<Room> => {
  const contexts = [await newPeerContext(browser), await newPeerContext(browser)] as const;
  const alice = await contexts[0].newPage();
  const bob = await contexts[1].newPage();
  await prepare(alice);
  await prepare(bob);
  await alice.goto(prodDist().baseUrl);
  await alice.locator('.landing__create').click();
  await alice.waitForURL(/\/r402#[\w-]{43}$/u);
  await bob.goto(alice.url());
  await expectState(alice, 'ACTIVE');
  await expectState(bob, 'ACTIVE');
  return { contexts, alice, bob };
};

test('peers verify, chat, refuse a third browser and end together', async ({ browser }) => {
  const { contexts, alice, bob } = await openRoom(browser);
  const strangerContext = await browser.newContext();
  try {
    const sas = await alice.locator('.sas-badge__caption').allInnerTexts();
    expect(sas).toHaveLength(5);
    expect(await bob.locator('.sas-badge__caption').allInnerTexts()).toEqual(sas);

    await send(alice, bob, 'hello');
    await send(bob, alice, 'world');

    const stranger = await strangerContext.newPage();
    await stranger.goto(alice.url());
    await expectState(stranger, 'TERMINATED');
    await send(alice, bob, 'still here');

    await alice.close();
    await expectState(bob, 'TERMINATED');
    await expect(event(bob, 'session_ended')).toBeVisible();
  } finally {
    await closeAll(strangerContext, ...contexts);
  }
});

test('a file larger than the peer buffer arrives verified', async ({ browser }) => {
  const { contexts, alice, bob } = await openRoom(browser);
  try {
    await alice.locator('input[type="file"]').setInputFiles({
      name: 'big.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(3 * 1024 * 1024, 'unseen'),
    });
    await alice.locator('.composer__send').click();
    await bob.locator('.file-bubble--offer .icon-button:not(.icon-button--danger)').click();
    await expect(bob.locator('.file-bubble--attachment')).toBeVisible({ timeout: 45_000 });
    await send(bob, alice, 'got it');
  } finally {
    await closeAll(...contexts);
  }
});

test('a hardened peer reloads and resumes its room', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'PRF needs the CDP virtual authenticator');
  const { contexts, alice, bob } = await openRoom(browser, enableVirtualAuthenticator);
  try {
    await alice.locator('upgrade-button button').click();
    await expect(event(alice, 'mode_upgraded_locally')).toBeVisible();
    await send(alice, bob, 'before');

    await alice.reload();
    await expect(event(bob, 'peer_disconnected')).toBeVisible();
    await expect(event(bob, 'peer_reconnected')).toBeVisible({ timeout: 15_000 });
    await expectState(alice, 'ACTIVE');
    await send(bob, alice, 'after');
    await send(alice, bob, 'again');
  } finally {
    await closeAll(...contexts);
  }
});
