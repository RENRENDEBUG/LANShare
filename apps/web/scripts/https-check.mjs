import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 860 },
  locale: 'en-US',
  ignoreHTTPSErrors: true,
});
const page = await context.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('https://127.0.0.1:3443/', { waitUntil: 'domcontentloaded' });
await page.getByRole('heading', { level: 1, name: 'LANShare' }).waitFor({ timeout: 20000 });
await page.waitForTimeout(1200);
const info = await page.evaluate(() => ({
  secureContext: window.isSecureContext,
  protocol: location.protocol,
  connected: document.body.innerText.includes('Connected on LAN'),
  p2pBadge: document.body.innerText.includes('Relay / Local Server'),
}));
console.log(JSON.stringify({ info, errors }, null, 2));
await page.screenshot({ path: '../../docs/screenshots/home-https.png' });
await browser.close();
