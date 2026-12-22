import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export interface BrowserClient {
  context: BrowserContext;
  page: Page;
  deviceId: string;
  errors: string[];
}

export async function openClient(
  browser: Browser,
  options: {
    contextOptions?: Parameters<Browser['newContext']>[0];
    initScript?: () => void;
    baseUrl?: string;
  } = {},
): Promise<BrowserClient> {
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    ...options.contextOptions,
  });
  if (options.initScript) await context.addInitScript(options.initScript);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  const base = options.baseUrl ?? 'http://127.0.0.1:3111';
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  // Wait for authentication + WebSocket registration (visible sidebar status).
  await expect(page.locator('aside').getByText('Connected on LAN')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => {
    try {
      const identity = JSON.parse(localStorage.getItem('lanshare.device.v1') || 'null') as { id?: string } | null;
      return Boolean(identity?.id);
    } catch {
      return false;
    }
  });
  const deviceId = await page.evaluate(() => {
    const identity = JSON.parse(localStorage.getItem('lanshare.device.v1') || '{}') as { id: string };
    return identity.id;
  });
  return { context, page, deviceId, errors };
}

export function makeTestBuffer(size: number, seed = 1234): Buffer {
  const buffer = Buffer.alloc(size);
  let state = seed >>> 0;
  for (let i = 0; i < size; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    buffer[i] = state & 0xff;
  }
  return buffer;
}

export function expectNoBrowserErrors(client: BrowserClient): void {
  expect(client.errors, `Browser errors from a LANShare page:\n${client.errors.join('\n')}`).toEqual([]);
}
