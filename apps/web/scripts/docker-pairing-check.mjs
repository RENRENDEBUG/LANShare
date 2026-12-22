import { chromium } from '@playwright/test';

const baseUrl = process.env.DOCKER_URL || 'http://127.0.0.1:3112';
const bootstrapCode = process.env.DOCKER_BOOTSTRAP_CODE || 'DOCKER-PAIR-CODE';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];

async function newPage(contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...contextOptions });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // The pairing gate is reached via an expected 401 PAIRING_REQUIRED response before a token exists.
    if (message.text().includes('401 (Unauthorized)')) return;
    errors.push(`console: ${message.text()}`);
  });
  return { context, page };
}

const host = await newPage();
const hostPage = host.page;
await hostPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
await hostPage.waitForTimeout(1500);
const gateVisible = (await hostPage.locator('#pairing-code').count()) > 0;
console.log('host initial gate visible:', gateVisible);
await hostPage.screenshot({ path: '../../docs/screenshots/pairing-gate-docker.png' });
if (gateVisible) {
  const title = await hostPage.locator('h2').first().innerText();
  console.log('gate title:', title);
  await hostPage.locator('#pairing-code').fill(bootstrapCode);
  await hostPage.getByRole('button', { name: 'Pair & connect' }).click();
}
await hostPage.getByRole('heading', { level: 1, name: 'LANShare' }).waitFor({ timeout: 20_000 });
await hostPage.locator('aside').getByText('Connected on LAN').waitFor({ timeout: 20_000 });
console.log('host authenticated as host; home visible');

// Host generates a real QR token.
await hostPage.locator('section[aria-labelledby="nearby-heading"]').getByRole('button', { name: /Add a device/ }).click();
const dialog = hostPage.getByRole('dialog');
await dialog.waitFor({ timeout: 10_000 });
await dialog.getByRole('button', { name: 'Generate new QR' }).waitFor();
const code = (await dialog.locator('code').innerText()).trim();
console.log('generated pairing code:', code);
await dialog.getByRole('button', { name: 'Close' }).click();

// Guest opens a real pairing link (same content as the QR code) and joins without a bootstrap code.
const guest = await newPage();
const guestPage = guest.page;
await guestPage.goto(`${baseUrl}/?pair=${encodeURIComponent(code)}`, { waitUntil: 'domcontentloaded' });
await guestPage.getByRole('heading', { level: 1, name: 'LANShare' }).waitFor({ timeout: 20_000 });
await guestPage.locator('aside').getByText('Connected on LAN').waitFor({ timeout: 20_000 });
console.log('guest auto-paired; url:', guestPage.url());

// Both devices are now present for the host (real WS broadcast through Docker).
await hostPage.getByRole('heading', { name: /Nearby Devices \(2\)/ }).waitFor({ timeout: 15_000 });
await hostPage.screenshot({ path: '../../docs/screenshots/home-docker-two-devices.png' });
console.log('host sees 2 devices');

// Guest is a guest role: server settings are read-only.
await guestPage.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
await guestPage.getByRole('heading', { level: 1, name: 'Settings' }).waitFor();
await guestPage.getByText('Read-only').first().waitFor();
const saveServerDisabled = await guestPage.getByRole('button', { name: 'Save server settings' }).isDisabled();
console.log('guest settings read-only:', saveServerDisabled);

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
if (errors.length) process.exitCode = 1;
