import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const outDir = path.resolve(process.cwd(), '../../docs/screenshots');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1672, height: 941 },
  deviceScaleFactor: 1,
  locale: 'zh-CN',
});
const page = await context.newPage();
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
await page.goto(process.env.LANSHARE_URL || 'http://localhost:3000', { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1200);
await page.screenshot({ path: path.join(outDir, 'home-desktop.png'), fullPage: false });
const title = await page.title();
const bodyText = await page.locator('body').innerText();
console.log(JSON.stringify({ title, url: page.url(), bodyStart: bodyText.slice(0, 500), errors }, null, 2));
if (process.env.CAPTURE_FULL === '1') {
  await page.screenshot({ path: path.join(outDir, 'home-desktop-full.png'), fullPage: true });
}
await browser.close();
