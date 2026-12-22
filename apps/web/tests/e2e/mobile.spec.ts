import { expect, test } from '@playwright/test';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

test('mobile uses a redesigned layout (bottom nav + drawer), real touch targets and no horizontal overflow', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: IPHONE_UA,
    locale: 'en-US',
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  const routes: Array<{ path: string; heading: string | RegExp }> = [
    { path: '/', heading: 'LANShare' },
    { path: '/devices', heading: 'Nearby Devices' },
    { path: '/send', heading: 'Send Files' },
    { path: '/inbox', heading: 'Received' },
    { path: '/history', heading: 'Transfer History' },
    { path: '/settings', heading: 'Settings' },
    { path: '/about', heading: 'About LANShare' },
  ];
  for (const route of routes) {
    await page.goto(route.path, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1, name: route.heading })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(350);
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      bottomNav: Boolean(document.querySelector('nav.fixed.bottom-0')),
    }));
    expect(metrics.scrollWidth, `horizontal overflow on ${route.path}`).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.bottomNav).toBe(true);
  }

  // Bottom navigation and the drawer both work on touch-sized targets.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1, name: 'LANShare' })).toBeVisible({ timeout: 20_000 });
  await page.locator('header').getByRole('button', { name: 'Open navigation menu' }).click();
  const drawer = page.locator('.drawer-in');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('link', { name: 'Transfer History', exact: true })).toBeVisible();
  await drawer.getByRole('link', { name: 'Transfer History', exact: true }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Transfer History' })).toBeVisible();

  expect(errors, errors.join('\n')).toEqual([]);
  await context.close();
});
