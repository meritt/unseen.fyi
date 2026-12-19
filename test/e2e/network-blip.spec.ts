import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { INTENT_RESUME } from '../../shared/src/wire/intent.ts';
import { enableVirtualAuthenticator } from './fixtures/webauthn';

test.skip(({ browserName }) => browserName !== 'chromium', 'PRF + CDP Network are Chromium-only');

const waitForActive = async (page: Page): Promise<void> => {
  await expect(page.locator('[data-testid="status"]')).toHaveAttribute('data-state', 'ACTIVE', {
    timeout: 15_000,
  });
};

const closeAll = async (...contexts: readonly BrowserContext[]): Promise<void> => {
  await Promise.all(contexts.map(async (ctx) => await ctx.close()));
};

const firstSentFrame = async (page: Page): Promise<Buffer> => {
  const ws = await page.waitForEvent('websocket');
  const { payload } = await ws.waitForEvent('framesent');
  return Buffer.from(payload);
};

const takeSlot = async (page: Page, hello: Buffer): Promise<void> => {
  await page.evaluate(
    async (bytes) => {
      const ws = new WebSocket('ws://localhost:3001/ws');
      ws.binaryType = 'arraybuffer';
      const admitted = Promise.withResolvers<number | undefined>();
      ws.addEventListener('open', () => ws.send(new Uint8Array(bytes)));
      ws.addEventListener('message', (event: MessageEvent<ArrayBuffer>) => {
        admitted.resolve(new Uint8Array(event.data)[0]);
      });
      Object.assign(globalThis, { slotHolder: ws });
      await admitted.promise;
    },
    [...hello.subarray(0, -1), INTENT_RESUME],
  );
};

const freeSlot = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    (globalThis as unknown as { slotHolder: WebSocket }).slotHolder.close();
  });
};

test('resume-network-blip: WS dies mid-session and the backoff engine reconnects via resume', async ({
  browser,
}) => {
  test.setTimeout(40_000);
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

    await waitForActive(alice);
    await waitForActive(bob);

    await alice.getByTestId('upgrade-button').click();
    await expect(alice.getByTestId('system-mode_upgraded_locally')).toBeVisible({ timeout: 5000 });
    await expect(bob.getByTestId('system-mode_upgrade_invited')).toBeVisible({ timeout: 5000 });

    await alice.evaluate(() => {
      (
        globalThis as { __unseenTest?: { forceCloseWs?: () => void } }
      ).__unseenTest?.forceCloseWs?.();
    });
    await expect(alice.locator('[data-testid="status"]')).toHaveAttribute(
      'data-state',
      'RECONNECTING',
      { timeout: 5000 },
    );

    await waitForActive(alice);
    await expect(bob.locator('[data-testid="status"]')).toHaveAttribute('data-state', 'ACTIVE', {
      timeout: 15_000,
    });
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('resume-slot-taken: a resume refused with ROOM_FULL retries until the relay frees the slot', async ({
  browser,
}) => {
  test.setTimeout(40_000);
  const aliceContext = await browser.newContext();
  const bobContext = await browser.newContext();
  try {
    const alice = await aliceContext.newPage();
    const bob = await bobContext.newPage();
    const holder = await bobContext.newPage();
    await holder.goto('/');
    await enableVirtualAuthenticator(alice);

    const hello = firstSentFrame(alice);
    await alice.goto('/');
    await alice.getByTestId('create-room').click();
    await alice.waitForURL(/\/r402#[\w-]{43}$/u);
    const sharedUrl = alice.url();
    await bob.goto(sharedUrl);
    await waitForActive(alice);
    await waitForActive(bob);
    await alice.getByTestId('upgrade-button').click();
    await expect(bob.getByTestId('system-mode_upgrade_invited')).toBeVisible({ timeout: 5000 });

    await alice.goto('about:blank');
    await expect(bob.getByTestId('system-peer_disconnected')).toBeVisible({ timeout: 5000 });
    await takeSlot(holder, await hello);

    await alice.addInitScript(() => {
      const now = performance.now.bind(performance);
      performance.now = (): number => now() + 6 * 60 * 1000;
    });
    await alice.goto(sharedUrl);
    await expect(alice.locator('[data-testid="status"]')).toHaveAttribute(
      'data-state',
      'RECONNECTING',
      { timeout: 5000 },
    );
    await freeSlot(holder);
    await waitForActive(alice);
    await waitForActive(bob);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
