import { expect, type Page, test } from '@playwright/test';

import { scan } from './_a11y-scan.ts';
import { closeAll, openActiveRoom } from './fixtures/file-helpers.ts';

const LIGHT = 'rgb(237, 237, 237)';
const DARK = 'rgb(24, 24, 24)';

const background = async (page: Page): Promise<string> =>
  await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

const barColor = async (page: Page): Promise<string | undefined> =>
  await page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].find(
        ({ media }) => matchMedia(media).matches,
      )?.content,
  );

const pick = async (page: Page, theme: string): Promise<void> => {
  await page.locator('.theme-toggle__option', { has: page.getByTestId(`theme-${theme}`) }).click();
  await expect(page.getByTestId(`theme-${theme}`)).toBeChecked();
};

test('the system decides the theme until one is chosen', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.getByTestId('theme-system')).toBeChecked();
  expect(await background(page)).toBe(DARK);
  expect(await barColor(page)).toBe('#181818');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(async () => await background(page)).toBe(LIGHT);
  expect(await barColor(page)).toBe('#ededed');

  await pick(page, 'dark');
  await expect.poll(async () => await background(page)).toBe(DARK);
  expect(await barColor(page)).toBe('#181818');

  await pick(page, 'system');
  await expect.poll(async () => await background(page)).toBe(LIGHT);
});

test('the chosen theme survives a reload and follows into the chat', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByTestId('lang-ru').click();
  await pick(page, 'dark');
  await page.reload();
  await expect(page.getByTestId('theme-dark')).toBeChecked();
  await expect(page.getByTestId('lang-ru')).toHaveAttribute('aria-pressed', 'true');
  expect(await background(page)).toBe(DARK);

  await page.getByTestId('create-room').click();
  await page.waitForURL(/\/r402#[\w-]{43}$/u);
  await expect(page.getByTestId('theme-dark')).toBeChecked();
  expect(await background(page)).toBe(DARK);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['c7XmK9-bN4q']);
});

test('the chosen theme is saved at once, not after the circle starts', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const saved = await page.getByTestId('theme-dark').evaluate((input: HTMLInputElement) => {
    input.click();
    return localStorage.getItem('c7XmK9-bN4q');
  });
  expect(saved).toBe('dark');
});

test('nothing is painted before the chosen theme applies', async ({ page }) => {
  await page.goto('/');
  await pick(page, 'dark');
  const held = Promise.withResolvers<undefined>();
  await page.route(/\/assets\/theme/u, async (route) => {
    await held.promise;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('.landing')).toBeAttached();
  await page.evaluate(
    async () =>
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      }),
  );
  const painted = async (): Promise<number> =>
    await page.evaluate(() => performance.getEntriesByType('paint').length);
  expect(await painted()).toBe(0);
  held.resolve(undefined);
  await expect.poll(painted).toBeGreaterThan(0);
  expect(await background(page)).toBe(DARK);
});

test('the new theme grows as a circle from the pressed icon', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const revealing = async (theme: string): Promise<boolean> =>
    await page.getByTestId(`theme-${theme}`).evaluate(async (input: HTMLInputElement) => {
      input.click();
      await document.activeViewTransition?.ready;
      return document
        .getAnimations()
        .some((a) => a instanceof CSSAnimation && a.animationName === 'reveal');
    });
  expect(await revealing('dark')).toBe(true);
  await expect
    .poll(async () => await page.evaluate(() => document.activeViewTransition === null))
    .toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await revealing('light')).toBe(false);
  expect(await background(page)).toBe(LIGHT);
});

test('the arrow keys change the theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByTestId('theme-system').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('theme-dark')).toBeChecked();
  await expect(page.getByTestId('theme-dark')).toBeFocused();
  await expect.poll(async () => await background(page)).toBe(DARK);
});

test('the toggle keeps its place between the pages and fits the narrowest header', async ({
  page,
}) => {
  const rightEdge = async (): Promise<number> =>
    await page.locator('.theme-toggle').evaluate((el) => el.getBoundingClientRect().right);
  const top = async (): Promise<number> =>
    await page.locator('.theme-toggle').evaluate((el) => el.getBoundingClientRect().top);
  const widths = [320, 359, 360, 375, 414, 430, 480, 599, 660, 1280];
  const landing: number[] = [];
  await page.goto('/');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    landing.push(await rightEdge());
  }
  const landingTop = await top();
  await page.getByTestId('create-room').click();
  await page.waitForURL(/\/r402#[\w-]{43}$/u);
  await expect(page.getByTestId('system-waiting_for_peer')).toBeVisible();
  for (const [index, width] of widths.entries()) {
    await page.setViewportSize({ width, height: 800 });
    expect(Math.abs((landing[index] ?? 0) - (await rightEdge())), String(width)).toBeLessThan(1);
  }
  expect(Math.abs(landingTop - (await top()))).toBeLessThan(1);
});

test('the header holds the logo, the upgrade button and the toggle at any width', async ({
  browser,
}) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.evaluate(() => {
      Object.assign(document.querySelector('chat-header') ?? {}, { prfCapable: true });
    });
    await expect(alice.getByTestId('upgrade-button')).toBeVisible();
    for (const lang of ['en', 'ru']) {
      await alice.getByTestId(`lang-${lang}`).click();
      for (const width of [320, 351, 352, 375, 391, 392, 531, 532, 660, 1280]) {
        await alice.setViewportSize({ width, height: 700 });
        const room = await alice.locator('.chat-header').evaluate((header) => {
          const { paddingRight } = getComputedStyle(header);
          const inner =
            header.getBoundingClientRect().right - Number(paddingRight.replace('px', ''));
          const boxes = [
            ...header.querySelectorAll('.chat-header__brand-svg, button, .theme-toggle'),
          ].map((el) => el.getBoundingClientRect());
          const gaps = boxes.slice(1).map((box, i) => box.left - (boxes[i]?.right ?? 0));
          return {
            spare: inner - (boxes.at(-1)?.right ?? Infinity),
            gap: Math.min(...gaps),
            logo: boxes[0]?.width ?? 0,
          };
        });
        const label = `${lang} at ${String(width)}px`;
        expect(room.spare, label).toBeGreaterThan(-1);
        expect(room.gap, label).toBeGreaterThan(8);
        expect(room.logo, label).toBeGreaterThan(20);
      }
    }
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('a11y: the dark theme has no axe-core violations', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'colours do not depend on the engine');
  const { aliceContext, bobContext, alice, bob } = await openActiveRoom(browser);
  try {
    await alice.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await bob.getByTestId('composer').fill('**bold** `code` https://example.com/docs');
    await bob.getByTestId('send').click();
    await expect(alice.locator('.chat__msg a')).toBeVisible();
    expect(await background(alice)).toBe(DARK);
    await scan(alice);
    await alice.goto('/');
    expect(await background(alice)).toBe(DARK);
    await scan(alice);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
