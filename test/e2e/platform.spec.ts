import { expect, type Page, test } from '@playwright/test';

import { closeAll, openActiveRoom } from './fixtures/file-helpers.ts';

const CHAT_URL = /\/r402#[\w-]{43}$/u;

const recordReveal = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    globalThis.addEventListener('pagereveal', ({ viewTransition }: PageRevealEvent) => {
      Object.assign(globalThis, { revealed: viewTransition === null ? 'cut' : 'transition' });
    });
  });
};

const howRevealed = async (page: Page): Promise<string | undefined> => {
  await page.waitForFunction(() => 'revealed' in globalThis);
  return await page.evaluate(() => (globalThis as { revealed?: string }).revealed);
};

const recordSkip = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const { skipTransition } = ViewTransition.prototype;
    ViewTransition.prototype.skipTransition = function skip(): void {
      sessionStorage.setItem('skipped-on', location.pathname);
      skipTransition.call(this);
    };
  });
};

const createRoom = async (page: Page): Promise<void> => {
  await page.goto('/');
  await page.getByTestId('create-room').click();
  await page.waitForURL(CHAT_URL);
};

test('landing to chat is a cross-document view transition', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit',
    'the Playwright WebKit build runs no cross-document transition',
  );
  await recordReveal(page);
  // Chromium drops an offered transition now and then when the machine is busy
  await expect(async () => {
    await createRoom(page);
    expect(await howRevealed(page)).toBe('transition');
  }).toPass();
});

test('leaving the chat never animates a snapshot of the conversation', async ({
  page,
  browserName,
}) => {
  await recordReveal(page);
  await recordSkip(page);
  const reveals = new Set<string | undefined>();
  await expect(async () => {
    await createRoom(page);
    await page.getByTestId('brand-home').click();
    await page.waitForURL('/');
    reveals.add(await howRevealed(page));
    if (browserName !== 'webkit') {
      expect(await page.evaluate(() => sessionStorage.getItem('skipped-on'))).toBe('/r402');
    }
  }).toPass({ timeout: 15_000 });
  expect([...reveals]).toStrictEqual(['cut']);
});

test('a close request disarms the burn button and keeps the session', async ({ page }) => {
  await createRoom(page);
  const burn = page.getByTestId('burn-button');
  await burn.click();
  await expect(burn).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(burn).toHaveAttribute('aria-pressed', 'false', { timeout: 1000 });
  await expect(page).toHaveURL(CHAT_URL);
});

test('a press at the very edge of a button still counts while the button shrinks', async ({
  page,
}) => {
  await page.goto('/');
  const create = page.getByTestId('create-room');
  await expect(create).toBeVisible();
  const place = async (): Promise<{ readonly x: number; readonly middle: number }> =>
    await create.evaluate((button) => {
      const { x, y, height } = button.getBoundingClientRect();
      return { x, middle: y + height / 2 };
    });
  const idle = await place();
  await page.mouse.move(idle.x + 2, idle.middle);
  await page.mouse.down();
  await expect
    .poll(async () => {
      const { x } = await place();
      return x;
    })
    .toBeGreaterThan(idle.x + 4);
  await page.mouse.up();
  await page.waitForURL(CHAT_URL);
});

test('the countdown ring drains for as long as the burn button stays armed', async ({ page }) => {
  await createRoom(page);
  const burn = page.getByTestId('burn-button');
  await burn.click();
  const drained = await burn.evaluate(async (button) => {
    const ring = button
      .getAnimations({ subtree: true })
      .find(
        ({ effect }) => effect instanceof KeyframeEffect && effect.pseudoElement === '::before',
      );
    let progress = 0;
    while (button.getAttribute('aria-pressed') === 'true') {
      progress = ring?.effect?.getComputedTiming().progress ?? progress;
      await new Promise(requestAnimationFrame);
    }
    return progress;
  });
  expect(drained).toBeGreaterThan(0.9);
});

test('reduced motion hides the countdown ring', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await createRoom(page);
  const burn = page.getByTestId('burn-button');
  await burn.click();
  await expect(burn).toHaveAttribute('aria-pressed', 'true');
  const ring = await burn.evaluate((button) => getComputedStyle(button, '::before').content);
  expect(ring).toBe('none');
});

test('the feed mask leaves a tooltip that rises above the feed whole', async ({ page }) => {
  await createRoom(page);
  const copy = page.getByTestId('copy-link');
  await copy.hover();
  await expect
    .poll(async () => await copy.evaluate((el) => getComputedStyle(el, '::after').opacity))
    .toBe('1');
  const button = await copy.boundingBox();
  const feed = await page.getByTestId('messages').boundingBox();
  if (button === null || feed === null) {
    throw new Error('the feed is not laid out');
  }
  const aboveFeed = { x: button.x - 20, y: feed.y - 12, width: button.width + 40, height: 12 };
  const masked = await page.screenshot({ clip: aboveFeed });
  await page.addStyleTag({ content: '.chat__feed { mask-image: none !important }' });
  expect(masked.equals(await page.screenshot({ clip: aboveFeed }))).toBe(true);
});

test('the SAS readback stays in the document and the feed fades only once scrolled', async ({
  browser,
}) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    const captions = await alice.locator('.sas-badge__caption').allTextContents();
    const readback = await alice.getByTestId('sas-readback').textContent();
    expect(captions).toHaveLength(5);
    for (const caption of captions) {
      expect(readback).toContain(caption);
    }

    const fade = async (): Promise<number | undefined> =>
      await alice.getByTestId('messages').evaluate((feed) => {
        const { maskImage, maskPosition } = getComputedStyle(feed);
        const offset = maskPosition.split(' ').at(-1) ?? '';
        return maskImage === 'none' ? undefined : 24 + Number(offset.replace('px', ''));
      });
    expect(await fade()).toBeUndefined();
    await alice.evaluate(() => {
      const hook = (
        globalThis as unknown as { __unseenTest: { appendMessage: (m: unknown) => void } }
      ).__unseenTest;
      for (let i = 0; i < 60; i += 1) {
        hook.appendMessage({
          id: `fade-${String(i)}`,
          kind: 'chat',
          direction: 'in',
          body: `line ${String(i)}`,
          receivedAtIso: '2026-12-19T00:00:00.000Z',
        });
      }
    });
    await expect.poll(fade).toBe(24);
    await alice.getByTestId('messages').evaluate((feed) => {
      feed.scrollTo({ top: 0, behavior: 'instant' });
    });
    await expect.poll(fade).toBe(0);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
