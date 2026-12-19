import { expect, type Locator, type Page, test } from '@playwright/test';

import { closeAll, openActiveRoom } from './fixtures/file-helpers.ts';

type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const boxOf = async (locator: Locator): Promise<Box> => {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('element is not rendered');
  }
  return box;
};

const boxesOf = async (page: Page, selectors: readonly string[]): Promise<Box[]> =>
  await Promise.all(selectors.map(async (selector) => await boxOf(page.locator(selector).first())));

const expectSameBoxes = (
  selectors: readonly string[],
  before: readonly Box[],
  after: readonly Box[],
): void => {
  for (const [index, selector] of selectors.entries()) {
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      const shift = Math.abs((before[index]?.[side] ?? 0) - (after[index]?.[side] ?? 0));
      expect(shift, `${selector} ${side}`).toBeLessThan(1);
    }
  }
};

const LANDING_PARTS = [
  '.landing__logo-svg',
  '.landing__tagline',
  '.landing__create',
  '.language-toggle',
  '.landing__footer-note',
];

const CHAT_PARTS = [
  '.chat-header__brand',
  '.chat__card',
  '.chat__card-top',
  '.composer',
  '.composer__field',
  '.composer__send',
  '.chat__signals',
  '.language-toggle',
  '.version-stamp__sha',
];

test('the prerendered pages keep their layout once the app takes over', async ({ browser }) => {
  const staticContext = await browser.newContext({ javaScriptEnabled: false });
  const liveContext = await browser.newContext();
  try {
    const shell = await staticContext.newPage();
    const live = await liveContext.newPage();

    await Promise.all([shell.goto('/'), live.goto('/')]);
    await expect(live.locator('.landing__logo-svg path').first()).toBeAttached();
    expectSameBoxes(
      LANDING_PARTS,
      await boxesOf(shell, LANDING_PARTS),
      await boxesOf(live, LANDING_PARTS),
    );

    await shell.goto('/r402');
    await live.getByTestId('create-room').click();
    await expect(live.getByTestId('system-waiting_for_peer')).toBeVisible();
    expectSameBoxes(CHAT_PARTS, await boxesOf(shell, CHAT_PARTS), await boxesOf(live, CHAT_PARTS));
  } finally {
    await closeAll(staticContext, liveContext);
  }
});

test('the landing page fits a 320 px screen in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  for (const language of ['en', 'ru']) {
    await page.getByTestId(`lang-${language}`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, language).toBe(0);
  }
});

test('the theme buttons never cover the logo', async ({ page }) => {
  await page.goto('/');
  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [568, 320],
    [844, 390],
    [1280, 560],
  ] as const) {
    await page.setViewportSize({ width, height });
    const [theme, logo] = await boxesOf(page, ['.landing__theme', '.landing__logo-svg']);
    expect(
      (theme?.y ?? 0) + (theme?.height ?? 0),
      `${String(width)}x${String(height)}`,
    ).toBeLessThanOrEqual(logo?.y ?? 0);
  }
});

test('the burn button stays inside the card and under the pointer', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.emulateMedia({ reducedMotion: 'reduce' });
    const burn = alice.getByTestId('burn-button');
    const top = alice.locator('.chat__card-top');
    const expectInside = async (label: string): Promise<void> => {
      const [inner, outer] = [await boxOf(burn), await boxOf(top)];
      expect(inner.x, label).toBeGreaterThan(outer.x);
      expect(inner.x + inner.width, label).toBeLessThan(outer.x + outer.width);
    };

    for (const lang of ['en', 'ru']) {
      await alice.getByTestId(`lang-${lang}`).click();
      for (const width of [320, 375, 414, 430, 453, 480, 560, 640, 1280]) {
        const label = `${lang} at ${String(width)}px`;
        await alice.setViewportSize({ width, height: 700 });
        await expectInside(label);
        const idle = await boxOf(burn);
        const bar = await boxOf(top);

        await burn.click();
        await expect(burn).toHaveAttribute('aria-pressed', 'true');
        await expectInside(`${label}, armed`);
        const [armed, armedBar] = [await boxOf(burn), await boxOf(top)];
        expect(armed.x, `${label}: armed covers idle`).toBeLessThanOrEqual(idle.x + 0.5);
        expect(armed.height, `${label}: height`).toBeCloseTo(idle.height, 0);
        expect(armedBar.height, `${label}: bar height`).toBeCloseTo(bar.height, 0);

        await alice.keyboard.press('Escape');
        await expect(burn).toHaveAttribute('aria-pressed', 'false');
      }
    }
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('the whole card stays in view above an on-screen keyboard', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    for (const [width, height] of [
      [402, 411],
      [375, 384],
      [844, 390],
      [568, 320],
      [750, 292],
      [1133, 236],
    ] as const) {
      const label = `${String(width)}x${String(height)}`;
      await alice.setViewportSize({ width, height });
      const [card, send, feed] = await boxesOf(alice, [
        '.chat__card',
        '.composer__send',
        '.chat__feed',
      ]);
      expect((card?.y ?? 0) + (card?.height ?? 0), `${label}: card`).toBeLessThanOrEqual(height);
      expect((send?.y ?? 0) + (send?.height ?? 0), `${label}: send`).toBeLessThanOrEqual(height);
      expect(feed?.height, `${label}: feed`).toBeGreaterThan(50);
      const pageHeight = await alice.evaluate(() => document.documentElement.scrollHeight);
      if (height < 292) {
        expect(pageHeight, `${label}: nothing to scroll`).toBeLessThanOrEqual(height);
        continue;
      }
      await alice.getByTestId('lang-en').scrollIntoViewIfNeeded();
      await expect(alice.getByTestId('lang-en'), label).toBeInViewport();
      await alice.evaluate(() => {
        scrollTo({ top: 0, behavior: 'instant' });
      });
    }
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('a tooltip never lends its colours to its button', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('burn-button')).toBeVisible();
  await page.evaluate(() => {
    const seen = new Set<string>();
    Object.assign(globalThis, { __seen: seen });
    const look = (): void => {
      for (const button of document.querySelectorAll('.icon-button')) {
        seen.add(getComputedStyle(button).backgroundColor);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  const options = page.locator('.theme-toggle__option');
  for (const index of [0, 2, 0]) {
    const option = options.nth(index);
    await option.hover();
    await expect
      .poll(async () => await option.evaluate((el) => getComputedStyle(el, '::after').opacity))
      .toBe('1');
  }
  const dark = await page.evaluate(() =>
    [...(globalThis as unknown as { __seen: Set<string> }).__seen].filter((color) => {
      const [red = 255, , , alpha = 1] = (color.match(/[\d.]+/gu) ?? []).map(Number);
      return red < 60 && alpha > 0.2;
    }),
  );
  expect(dark).toEqual([]);
});

test('pressing a composer button leaves the focus in the field', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    const composer = alice.getByTestId('composer');
    for (const button of ['send', 'composer-attach']) {
      await composer.fill('draft');
      await composer.focus();
      await alice.getByTestId(button).hover();
      await alice.mouse.down();
      await expect(composer, button).toBeFocused();
      await alice.mouse.move(0, 0);
      await alice.mouse.up();
    }
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('a tall draft leaves the send button and the new-message badge in place', async ({
  browser,
}) => {
  const { aliceContext, bobContext, alice, bob } = await openActiveRoom(browser);
  try {
    const send = bob.getByTestId('send');
    const composer = bob.getByTestId('composer');
    const idle = await boxOf(send);

    for (let i = 0; i < 20; i += 1) {
      await alice.getByTestId('composer').fill(`line ${String(i)}`);
      await alice.getByTestId('send').click();
    }
    await expect(bob.locator('.chat__msg')).toHaveCount(20);

    await composer.fill('one\ntwo\nthree\nfour');
    const tall = await boxOf(composer);
    expect(tall.height).toBeGreaterThan(idle.height * 1.5);
    expect(await boxOf(send)).toEqual(idle);

    const feed = bob.getByTestId('messages');
    await feed.evaluate((el) => {
      el.scrollTo({ top: 60, behavior: 'instant' });
    });
    await expect(async () => {
      await alice.getByTestId('composer').fill('last');
      await alice.getByTestId('send').click();
      await expect(bob.getByTestId('auto-scroll-badge')).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });

    const badge = bob.getByTestId('auto-scroll-badge');
    const [badgeBox, composerBox] = [await boxOf(badge), await boxOf(bob.locator('.composer'))];
    expect(badgeBox.y + badgeBox.height).toBeLessThan(composerBox.y);
    expect(await badge.evaluate((el) => getComputedStyle(el).transitionDuration)).toContain(
      '0.14s',
    );

    await composer.fill('');
    await bob.getByTestId('lang-ru').click();
    await bob.setViewportSize({ width: 320, height: 640 });
    const [narrowSend, narrowField] = [await boxOf(send), await boxOf(composer)];
    expect(narrowSend.height).toBeCloseTo(idle.height, 0);
    expect(narrowField.height).toBeCloseTo(idle.height, 0);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('the feed stays at its end while a file row changes and the keyboard opens', async ({
  browser,
}) => {
  const { aliceContext, bobContext, alice, bob } = await openActiveRoom(browser);
  try {
    const tall = { width: 402, height: 714 };
    await Promise.all([alice.setViewportSize(tall), bob.setViewportSize(tall)]);
    for (let i = 0; i < 12; i += 1) {
      await alice.getByTestId('composer').fill(`line ${String(i)}`);
      await alice.getByTestId('send').click();
    }
    await expect(bob.locator('.chat__msg')).toHaveCount(12);

    const expectLastInView = async (label: string): Promise<void> => {
      for (const [name, page] of [
        ['sender', alice],
        ['receiver', bob],
      ] as const) {
        await expect(async () => {
          const [feed, last] = [
            await boxOf(page.getByTestId('messages')),
            await boxOf(page.locator('.chat__feed > li:not(.chat__sentinel)').last()),
          ];
          expect(last.y + last.height, `${name}: ${label}`).toBeLessThanOrEqual(
            feed.y + feed.height + 1,
          );
        }).toPass({ timeout: 2000 });
      }
    };

    await alice.getByTestId('file-input').setInputFiles({
      name: 'photo.jpeg',
      mimeType: 'image/jpeg',
      buffer: Buffer.alloc(300_000, 7),
    });
    await alice.getByTestId('send').click();
    await expect(bob.getByTestId('file-accept')).toBeVisible();
    await expectLastInView('offer');
    await bob.getByTestId('file-accept').click();
    await expect(alice.locator('.chat__msg--file')).toBeVisible();
    await expect(bob.locator('.chat__msg--file')).toBeVisible();
    await expectLastInView('file sent');

    const short = { width: 402, height: 411 };
    await Promise.all([alice.setViewportSize(short), bob.setViewportSize(short)]);
    await expectLastInView('keyboard open');
    await Promise.all([alice.setViewportSize(tall), bob.setViewportSize(tall)]);
    await expectLastInView('keyboard closed');
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('the feed keeps its top edge while the session ends', async ({ browser }) => {
  const { aliceContext, bobContext, alice, bob } = await openActiveRoom(browser);
  try {
    const feed = bob.getByTestId('messages');
    const status = bob.getByTestId('status');
    const before = await boxOf(feed);

    await alice.getByTestId('burn-button').click();
    await alice.getByTestId('burn-button').click();

    await expect(status).toHaveAttribute('data-state', 'FATAL_ENDING');
    await expect(bob.getByTestId('chat-placeholder')).toBeVisible();
    const ending = await boxOf(feed);
    expect(ending.y).toBeCloseTo(before.y, 0);

    await expect(status).toHaveAttribute('data-state', 'TERMINATED');
    const ended = await boxOf(feed);
    expect(ended.y).toBeCloseTo(before.y, 0);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
