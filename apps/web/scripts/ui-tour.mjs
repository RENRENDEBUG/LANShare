import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const baseUrl = process.env.LANSHARE_URL || 'http://127.0.0.1:3000';
const outDir = path.resolve(process.cwd(), '../../docs/screenshots');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const allErrors = [];

async function newPage(contextOptions) {
  const context = await browser.newContext({ locale: 'zh-CN', ...contextOptions });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') allErrors.push(`[console] ${message.text()}`);
  });
  page.on('pageerror', (error) => allErrors.push(`[pageerror] ${error.message}`));
  return { context, page };
}

async function settle(page, ms = 700) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(ms);
}

// Desktop tour
{
  const { context, page } = await newPage({ viewport: { width: 1672, height: 941 } });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await settle(page, 1000);
  await page.screenshot({ path: path.join(outDir, 'home-desktop.png') });
  await page.screenshot({ path: path.join(outDir, 'home-desktop-full.png'), fullPage: true });

  // pairing modal
  await page.getByRole('button', { name: /添加一台设备|二维码配对/ }).first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(outDir, 'pairing-modal.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  const routes = [
    ['/devices', 'devices-desktop'],
    ['/send', 'send-desktop'],
    ['/inbox', 'inbox-desktop'],
    ['/history', 'history-desktop'],
    ['/settings', 'settings-desktop'],
    ['/about', 'about-desktop'],
  ];
  for (const [route, name] of routes) {
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
    await settle(page);
    await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: false });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      h1: document.querySelector('h1')?.textContent ?? null,
    }));
    console.log(route, JSON.stringify(metrics));
  }

  await context.close();
}

// Light + English home with a fresh identity so the default device name is also English.
{
  const context = await browser.newContext({ viewport: { width: 1672, height: 941 }, locale: 'en-US' });
  await context.addInitScript(() => {
    localStorage.setItem('lanshare.theme.v1', 'light');
    localStorage.setItem('lanshare.language.v1', 'en');
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') allErrors.push(`[console] ${message.text()}`);
  });
  page.on('pageerror', (error) => allErrors.push(`[pageerror] ${error.message}`));
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await settle(page, 900);
  await page.screenshot({ path: path.join(outDir, 'home-light-en.png') });
  await context.close();
}

// Mobile tour
{
  const { context, page } = await newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await settle(page, 900);
  await page.screenshot({ path: path.join(outDir, 'home-mobile.png') });
  await page.getByRole('button', { name: /导航菜单|导航/ }).first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'mobile-drawer.png') });
  await page.keyboard.press('Escape');
  for (const [route, name] of [
    ['/send', 'send-mobile'],
    ['/devices', 'devices-mobile'],
    ['/settings', 'settings-mobile'],
  ]) {
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
    await settle(page, 500);
    await page.screenshot({ path: path.join(outDir, `${name}.png`) });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
    }));
    console.log(`mobile ${route}`, JSON.stringify(metrics));
  }
  await context.close();
}

console.log('errors', allErrors.length ? allErrors : 'none');
await browser.close();
