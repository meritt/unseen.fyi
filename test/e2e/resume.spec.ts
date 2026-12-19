import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { INTENT_RESUME } from '../../shared/src/wire/intent.ts';
import { enableVirtualAuthenticator } from './fixtures/webauthn';

const closeAll = async (...contexts: readonly BrowserContext[]): Promise<void> => {
  await Promise.all(contexts.map(async (ctx) => await ctx.close()));
};

const waitForState = async (page: Page, state: string): Promise<void> => {
  await expect(page.locator('[data-testid="status"]')).toHaveAttribute('data-state', state, {
    timeout: 10_000,
  });
};

const sendMessage = async (page: Page, body: string): Promise<void> => {
  await page.getByTestId('composer').fill(body);
  await page.getByTestId('send').click();
};

test('PRF resume after F5: alice reloads, both sides return to ACTIVE and counters survive', async ({
  browser,
}) => {
  const aliceContext = await browser.newContext();
  const bobContext = await browser.newContext();
  try {
    const alice = await aliceContext.newPage();
    const bob = await bobContext.newPage();
    await enableVirtualAuthenticator(alice);
    await enableVirtualAuthenticator(bob);

    await alice.goto('/');
    await alice.getByTestId('create-room').click();
    await alice.waitForURL(/\/r402#[\w-]{43}$/u);
    const sharedUrl = alice.url();
    await bob.goto(sharedUrl);

    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');

    await alice.getByTestId('upgrade-button').click();
    await expect(alice.getByTestId('system-mode_upgraded_locally')).toBeVisible({ timeout: 5000 });

    await sendMessage(alice, 'hello-before-reload');
    await expect(bob.getByTestId('messages').locator('.chat__msg')).toContainText(
      'hello-before-reload',
    );

    await alice.reload();
    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');

    await expect(bob.getByTestId('system-peer_disconnected')).toBeVisible();
    await expect(bob.getByTestId('system-peer_reconnected')).toBeVisible();

    await sendMessage(bob, 'after-resume-from-bob');
    await expect(alice.getByTestId('messages').locator('.chat__msg')).toContainText(
      'after-resume-from-bob',
    );
    await sendMessage(alice, 'after-resume-from-alice');
    await expect(bob.getByTestId('messages').locator('.chat__msg').last()).toContainText(
      'after-resume-from-alice',
    );
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('a chat page restored from history does not resume the stored session', async ({
  browser,
}) => {
  const aliceContext = await browser.newContext();
  const bobContext = await browser.newContext();
  try {
    const alice = await aliceContext.newPage();
    const bob = await bobContext.newPage();
    await enableVirtualAuthenticator(alice);

    await alice.goto('/');
    await alice.getByTestId('create-room').click();
    await alice.waitForURL(/\/r402#[\w-]{43}$/u);
    await bob.goto(alice.url());
    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');
    await alice.getByTestId('upgrade-button').click();
    await expect(bob.getByTestId('system-mode_upgrade_invited')).toBeVisible({ timeout: 5000 });

    await alice.goto('/');
    await expect(bob.getByTestId('system-peer_disconnected')).toBeVisible({ timeout: 5000 });
    expect(await alice.evaluate(() => sessionStorage.length)).toBe(1);

    const intents: Array<number | undefined> = [];
    alice.on('websocket', (ws) => {
      ws.once('framesent', ({ payload }) => {
        intents.push(Buffer.from(payload).at(-1));
      });
    });
    await alice.goBack();
    const loadType = await alice.evaluate(() => {
      const [entry] = performance.getEntriesByType('navigation');
      return entry instanceof PerformanceNavigationTiming ? entry.type : undefined;
    });
    expect(loadType).toBe('back_forward');
    await waitForState(alice, 'TERMINATED');
    expect(intents.length).toBeGreaterThan(0);
    expect(intents).not.toContain(INTENT_RESUME);
    expect(await alice.evaluate(() => sessionStorage.length)).toBe(0);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
