import { expect, test, type BrowserContext } from '@playwright/test';
import { expectNoBrowserErrors, openClient, type BrowserClient } from './helpers';

const contexts: BrowserContext[] = [];
const clients: BrowserClient[] = [];

test.afterEach(async () => {
  while (contexts.length > 0) await contexts.pop()!.close().catch(() => undefined);
  clients.length = 0;
});

test('home, navigation, pending GitHub state, pairing modal and Ctrl+K search work', async ({ browser }) => {
  const client = await openClient(browser);
  contexts.push(client.context);
  clients.push(client);
  const { page } = client;

  // Brand and real device data render; no fake devices or fake repo link.
  await expect(page.getByRole('heading', { level: 1, name: 'LANShare' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Nearby Devices/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Repository URL pending/ })).toBeVisible();
  await page.getByRole('button', { name: /Star us on GitHub/ }).click();
  await expect(page.getByText(/repository URL is not configured/i).first()).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  // Pairing modal requests a real one-time token from the server and renders a QR.
  await page.locator('section[aria-labelledby="nearby-heading"]').getByRole('button', { name: /Add a device/ }).click();
  const pairDialog = page.getByRole('dialog');
  await expect(pairDialog).toBeVisible();
  await expect(pairDialog.getByRole('button', { name: 'Generate new QR' })).toBeVisible();
  await expect(pairDialog.locator('code')).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await expect(pairDialog.locator('svg').first()).toBeVisible();
  await pairDialog.getByRole('button', { name: 'Close' }).click();
  await expect(pairDialog).toBeHidden();

  // Ctrl+K opens the search palette; it searches real devices and closes with Escape.
  await page.keyboard.press('Control+K');
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search).toBeVisible();
  await search.getByRole('textbox', { name: 'Search' }).fill('Windows');
  await expect(search.getByText('Windows PC').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();

  // Sidebar navigation reaches every page.
  const routes: Array<{ link: string; heading: string }> = [
    { link: 'Nearby Devices', heading: 'Nearby Devices' },
    { link: 'Send Files', heading: 'Send Files' },
    { link: 'Received', heading: 'Received' },
    { link: 'Transfer History', heading: 'Transfer History' },
    { link: 'Settings', heading: 'Settings' },
    { link: 'About', heading: 'About LANShare' },
  ];
  for (const route of routes) {
    await page.locator('aside').getByRole('link', { name: route.link, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: route.heading })).toBeVisible();
  }
  await page.locator('aside').getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'LANShare' })).toBeVisible();

  expectNoBrowserErrors(client);
});

test('settings persist theme/language locally, rename the device through WebSocket and keep status visible', async ({ browser }) => {
  const client = await openClient(browser);
  contexts.push(client.context);
  clients.push(client);
  const { page } = client;

  await page.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

  const main = page.locator('main');
  await main.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/light/);
  await main.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await main.getByRole('button', { name: '简体中文', exact: true }).click();
  await expect(page.locator('aside').getByRole('link', { name: '首页', exact: true })).toBeVisible();
  await main.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('aside').getByRole('link', { name: 'Home', exact: true })).toBeVisible();

  const nameInput = page.getByLabel('Device name');
  await nameInput.fill('E2E Study PC');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Device name updated').first()).toBeVisible();

  await page.locator('aside').getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.locator('section[aria-labelledby="nearby-heading"]').getByText('E2E Study PC')).toBeVisible();
  await expect(page.getByText('Connected on LAN').first()).toBeVisible();

  // Server-side settings form saves through the real PATCH endpoint.
  await page.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
  const serverName = page.getByLabel('Server name');
  await serverName.fill('E2E LANShare Server');
  await page.getByRole('button', { name: 'Save server settings' }).click();
  await expect(page.getByText('Server settings saved').first()).toBeVisible();
  await expect(serverName).toHaveValue('E2E LANShare Server');
  await page.locator('aside').getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'LANShare' })).toBeVisible();
  await page.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Server name')).toHaveValue('E2E LANShare Server');

  expectNoBrowserErrors(client);
});
