import { expect, type Locator, type Page, test } from '@playwright/test';

const LOGO_SELECTOR = '[data-testid="landing-logo"] svg';
const CREATE_SELECTOR = '[data-testid="create-room"]';

// empty ground to the left of the content, far from the logo and the button
const GROUND = { x: 20, y: 250, width: 220, height: 320 };

const readPicture = async (page: Page, clip: typeof GROUND): Promise<string> => {
  const picture = await page.screenshot({ clip });
  return picture.toString('base64');
};

const readGround = async (page: Page): Promise<string> => await readPicture(page, GROUND);

const openLanding = async (page: Page): Promise<Locator> => {
  await page.goto('/');
  const logo = page.locator(LOGO_SELECTOR);
  await expect(logo).toBeVisible();
  await expect(page.locator('landing-view')).toBeAttached();
  return logo;
};

// CI runners and headless Chromium draw WebGL on the CPU, where the logo stays still on purpose
const hasHardwareWebGl = async (page: Page): Promise<boolean> =>
  process.env.CI === undefined &&
  (await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer: unknown = info ? gl?.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    return gl !== null && !/swiftshader|llvmpipe|basic render/iu.test(String(renderer));
  }));

test('the logo comes apart over the page, melts away and comes back together', async ({ page }) => {
  test.setTimeout(60_000);
  const logo = await openLanding(page);
  test.skip(!(await hasHardwareWebGl(page)), 'needs hardware WebGL2');
  const tagline = page.locator('.landing__tagline');
  const blank = await readGround(page);

  await page.locator(CREATE_SELECTOR).hover();
  await expect(logo).toHaveCSS('visibility', 'hidden');
  await expect.poll(async () => await readGround(page), { timeout: 10_000 }).not.toBe(blank);
  await expect(tagline).toHaveCSS('opacity', '0');

  await expect.poll(async () => await readGround(page), { timeout: 30_000 }).toBe(blank);
  await expect(logo).toHaveCSS('visibility', 'hidden');

  await page.mouse.move(0, 0);
  await expect(logo).toHaveCSS('visibility', 'visible', { timeout: 10_000 });
  await expect(tagline).toHaveCSS('opacity', '1');
});

test('keyboard focus on the create button takes the logo apart', async ({ page }) => {
  const logo = await openLanding(page);
  test.skip(!(await hasHardwareWebGl(page)), 'needs hardware WebGL2');
  const button = page.locator(CREATE_SELECTOR);
  await button.focus();
  await expect(logo).toHaveCSS('visibility', 'hidden');
  await button.blur();
  await expect(logo).toHaveCSS('visibility', 'visible', { timeout: 10_000 });
});

test.describe('in English', () => {
  test.use({ locale: 'en-US' });

  test('another language reaches the tagline while the logo is apart', async ({ page }) => {
    await openLanding(page);
    test.skip(!(await hasHardwareWebGl(page)), 'needs hardware WebGL2');
    const tagline = page.locator('.landing__tagline');
    const measure = async (): Promise<DOMRect> =>
      await tagline.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect();
      });
    const english = await measure();
    // close enough to hide the real text, too far for the threads to reach it
    const button = await page.locator(CREATE_SELECTOR).boundingBox();
    const below = (button?.y ?? 0) + (button?.height ?? 0) + 180;
    await page.mouse.move(english.x + english.width / 2, below, { steps: 5 });
    await expect(tagline).toHaveCSS('opacity', '0');

    // the Russian tagline is longer, so its first letters stand where the page was empty
    const beside = { x: english.x - 30, y: english.y, width: 26, height: english.height };
    const readBeside = async (): Promise<string> => await readPicture(page, beside);
    const blank = await readBeside();
    await page.getByTestId('lang-ru').press('Enter');
    await expect(tagline).toContainText('Приватный');
    const russian = await measure();
    expect(russian.x).toBeLessThan(beside.x);
    await expect(tagline).toHaveCSS('opacity', '0');
    await expect.poll(readBeside).not.toBe(blank);
  });
});

test('the logo stays still without hardware WebGL2', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  const logo = await openLanding(page);
  await page.locator(CREATE_SELECTOR).hover();
  await page.waitForTimeout(1000);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(logo).toHaveCSS('visibility', 'visible');
});

test('prefers-reduced-motion keeps the logo still', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    const logo = await openLanding(page);
    await page.locator(CREATE_SELECTOR).hover();
    await page.waitForTimeout(1000);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(logo).toHaveCSS('visibility', 'visible');
  } finally {
    await context.close();
  }
});

test('a touch device without hover keeps the logo still', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'isMobile context option is Chromium-only');
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    const logo = await openLanding(page);
    await logo.tap();
    await page.waitForTimeout(1000);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(logo).toHaveCSS('visibility', 'visible');
  } finally {
    await context.close();
  }
});
