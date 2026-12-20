import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';

import { enableVirtualAuthenticator } from './fixtures/webauthn';

test.skip(({ browserName }) => browserName !== 'chromium', 'PRF virtual authenticator needs CDP');

type Link = { dropOutgoing: boolean; dropIncoming: boolean };

type Pair = {
  readonly alice: Page;
  readonly bob: Page;
  readonly link: Link;
  readonly contexts: readonly BrowserContext[];
};

const waitForState = async (page: Page, state: string): Promise<void> => {
  await expect(page.getByTestId('status')).toHaveAttribute('data-state', state, {
    timeout: 15_000,
  });
};

const openPair = async (browser: Browser): Promise<Pair> => {
  const aliceContext = await browser.newContext();
  const bobContext = await browser.newContext();
  const alice = await aliceContext.newPage();
  const bob = await bobContext.newPage();
  const link: Link = { dropOutgoing: false, dropIncoming: false };
  await alice.routeWebSocket(/\/ws$/u, (ws) => {
    const relay = ws.connectToServer();
    ws.onMessage((message) => {
      if (!link.dropOutgoing) {
        relay.send(message);
      }
    });
    relay.onMessage((message) => {
      if (!link.dropIncoming) {
        ws.send(message);
      }
    });
  });
  await enableVirtualAuthenticator(alice);
  await alice.goto('/');
  await alice.getByTestId('create-room').click();
  await alice.waitForURL(/\/r402#[\w-]{43}$/u);
  await bob.goto(alice.url());
  await waitForState(alice, 'ACTIVE');
  await waitForState(bob, 'ACTIVE');
  await alice.getByTestId('upgrade-button').click();
  await expect(bob.getByTestId('system-mode_upgrade_invited')).toBeVisible({ timeout: 5000 });
  return { alice, bob, link, contexts: [aliceContext, bobContext] };
};

const closePair = async ({ contexts }: Pair): Promise<void> => {
  await Promise.all(contexts.map(async (context) => await context.close()));
};

const texts = (page: Page, direction: 'in' | 'out'): ReturnType<Page['locator']> =>
  page.getByTestId('messages').locator(`.chat__msg--${direction}`);

const send = async (page: Page, body: string): Promise<void> => {
  await page.getByTestId('composer').fill(body);
  await page.getByTestId('send').click();
  await expect(texts(page, 'out').last()).toContainText(body);
};

const dropConnection = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    (globalThis as { __unseenTest?: { forceCloseWs?: () => void } }).__unseenTest?.forceCloseWs?.();
  });
};

test('texts lost on the way are delivered once and in order after the connection returns', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const pair = await openPair(browser);
  const { alice, bob, link } = pair;
  try {
    await send(alice, 'alice-1');
    await send(bob, 'bob-1');
    await expect(texts(bob, 'in')).toContainText(['alice-1']);
    await expect(texts(alice, 'in')).toContainText(['bob-1']);

    link.dropOutgoing = true;
    link.dropIncoming = true;
    await send(alice, 'alice-2');
    await send(alice, 'alice-3');
    await send(bob, 'bob-2');
    await dropConnection(alice);
    await waitForState(alice, 'RECONNECTING');
    link.dropOutgoing = false;
    link.dropIncoming = false;

    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');
    await send(alice, 'alice-4');
    await send(bob, 'bob-3');

    await expect(texts(bob, 'in')).toHaveText([/alice-1/u, /alice-2/u, /alice-3/u, /alice-4/u]);
    await expect(texts(alice, 'in')).toHaveText([/bob-1/u, /bob-2/u, /bob-3/u]);
    await expect(texts(alice, 'out')).toHaveCount(4);
    await expect(texts(bob, 'out')).toHaveCount(3);
    await expect(alice.getByTestId('system-texts_undelivered')).toHaveCount(0);
    await expect(bob.getByTestId('system-texts_undelivered')).toHaveCount(0);

    await dropConnection(alice);
    await waitForState(alice, 'RECONNECTING');
    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');
    await send(alice, 'alice-5');
    await expect(texts(bob, 'in').last()).toContainText('alice-5');
    await expect(texts(bob, 'in')).toHaveCount(5);
  } finally {
    await closePair(pair);
  }
});

test('a sender that reloaded the page is told once that the last texts were not delivered', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const pair = await openPair(browser);
  const { alice, bob, link } = pair;
  try {
    await send(alice, 'delivered');
    await expect(texts(bob, 'in')).toContainText(['delivered']);
    await alice.reload();
    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');
    await send(alice, 'after-clean-reload');
    await expect(texts(bob, 'in').last()).toContainText('after-clean-reload');
    await expect(alice.getByTestId('system-texts_undelivered')).toHaveCount(0);

    link.dropOutgoing = true;
    await send(alice, 'lost');
    await alice.reload();
    link.dropOutgoing = false;
    await waitForState(alice, 'ACTIVE');
    await expect(alice.getByTestId('system-texts_undelivered')).toBeVisible();

    await alice.reload();
    await waitForState(alice, 'ACTIVE');
    await waitForState(bob, 'ACTIVE');
    await send(alice, 'after-lossy-reload');
    await expect(alice.getByTestId('system-texts_undelivered')).toHaveCount(0);
    await expect(texts(bob, 'in')).toHaveText([
      /delivered/u,
      /after-clean-reload/u,
      /after-lossy-reload/u,
    ]);
  } finally {
    await closePair(pair);
  }
});

test('a text that could not be sent stays in the composer', async ({ browser }) => {
  test.setTimeout(60_000);
  const pair = await openPair(browser);
  const { alice, bob } = pair;
  try {
    await alice.getByTestId('composer').fill('keep-me');
    await alice.evaluate(() => {
      (
        globalThis as { __unseenTest?: { forceCloseWs?: () => void } }
      ).__unseenTest?.forceCloseWs?.();
      document.querySelector<HTMLButtonElement>('[data-testid="send"]')?.click();
    });
    await expect(alice.getByTestId('composer')).toHaveValue('keep-me');
    await expect(texts(alice, 'out')).toHaveCount(0);

    await waitForState(alice, 'RECONNECTING');
    await waitForState(alice, 'ACTIVE');
    await alice.getByTestId('send').click();
    await expect(texts(bob, 'in')).toHaveText([/keep-me/u]);
    await expect(alice.getByTestId('composer')).toHaveValue('');
  } finally {
    await closePair(pair);
  }
});
