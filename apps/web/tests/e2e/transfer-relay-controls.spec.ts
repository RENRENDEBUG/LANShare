import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type BrowserContext } from '@playwright/test';
import { expectNoBrowserErrors, makeTestBuffer, openClient, type BrowserClient } from './helpers';

const contexts: BrowserContext[] = [];

test.afterEach(async () => {
  while (contexts.length > 0) await contexts.pop()!.close().catch(() => undefined);
});

function brokenWebRtc(): void {
  class BrokenPeerConnection {
    constructor() {
      throw new Error('WebRTC failure injected for relay-control end-to-end tests');
    }
  }
  Object.defineProperty(window, 'RTCPeerConnection', {
    configurable: true,
    writable: true,
    value: BrokenPeerConnection,
  });
}

async function openFallbackPair(browser: Browser): Promise<{ sender: BrowserClient; receiver: BrowserClient }> {
  const sender = await openClient(browser, { initScript: brokenWebRtc });
  const receiver = await openClient(browser);
  contexts.push(sender.context, receiver.context);
  await sender.page.goto(`/send?device=${encodeURIComponent(receiver.deviceId)}`, { waitUntil: 'domcontentloaded' });
  const recipient = sender.page.getByLabel('Recipient', { exact: true });
  await expect(recipient.locator(`option[value="${receiver.deviceId}"]`)).toHaveCount(1, { timeout: 20_000 });
  await expect(recipient).toHaveValue(receiver.deviceId);
  return { sender, receiver };
}

async function startForcedRelayTransfer(
  sender: BrowserClient,
  receiver: BrowserClient,
  name: string,
  payload: Buffer,
): Promise<void> {
  await sender.page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: payload,
  });
  await sender.page.getByRole('button', { name: /Send 1 files?/i }).click();
  const dialog = receiver.page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Accept', exact: true }).click();
}

test('pause and resume a real relay upload without losing bytes', async ({ browser }) => {
  test.setTimeout(120_000);
  const { sender, receiver } = await openFallbackPair(browser);
  const payload = makeTestBuffer(9 * 1024 * 1024 + 7, 31);

  let chunkRequests = 0;
  await sender.page.route(/\/api\/transfers\/[^/]+\/chunks\/\d+$/, async (route) => {
    chunkRequests += 1;
    // Slow each chunk down so the pause button can realistically be used.
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });

  await startForcedRelayTransfer(sender, receiver, 'pause-resume.bin', payload);

  const pauseButton = sender.page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pauseButton).toBeVisible({ timeout: 20_000 });
  await pauseButton.click();
  await expect(sender.page.getByText('Paused', { exact: true })).toBeVisible({ timeout: 10_000 });
  await sender.page.waitForTimeout(400);
  await expect(sender.page.getByText('Paused', { exact: true })).toBeVisible();

  const downloadPromise = receiver.page.waitForEvent('download', { timeout: 60_000 });
  await sender.page.getByRole('button', { name: 'Resume', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('pause-resume.bin');
  const received = await readFile((await download.path())!);
  expect(received.equals(payload)).toBe(true);
  expect(chunkRequests).toBeGreaterThanOrEqual(3);

  expectNoBrowserErrors(sender);
  expectNoBrowserErrors(receiver);
});

test('a failed relay chunk marks the task retryable and Retry resumes from the missing chunks', async ({ browser }) => {
  test.setTimeout(120_000);
  const { sender, receiver } = await openFallbackPair(browser);
  const payload = makeTestBuffer(9 * 1024 * 1024 + 7, 312);

  let failChunks = true;
  let failedRequests = 0;
  await sender.page.route(/\/api\/transfers\/[^/]+\/chunks\/\d+$/, async (route) => {
    if (failChunks) {
      failedRequests += 1;
      await route.abort('connectionfailed');
      return;
    }
    await route.continue();
  });

  await startForcedRelayTransfer(sender, receiver, 'retry-resume.bin', payload);

  // The Transfer Manager retries each chunk three times, then leaves the task in a
  // retryable failed state backed by the server's completed-chunk records.
  const retryButton = sender.page.getByRole('button', { name: 'Retry transfer', exact: true });
  await expect(retryButton).toBeVisible({ timeout: 25_000 });
  await expect(sender.page.getByText('Transfer failed', { exact: true })).toBeVisible();
  expect(failedRequests).toBeGreaterThanOrEqual(3);

  failChunks = false;
  const downloadPromise = receiver.page.waitForEvent('download', { timeout: 60_000 });
  await retryButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('retry-resume.bin');
  const received = await readFile((await download.path())!);
  expect(received.equals(payload)).toBe(true);

  await sender.page.goto('/history', { waitUntil: 'domcontentloaded' });
  const row = sender.page.getByRole('table').getByText('retry-resume.bin');
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(sender.page.getByRole('table').getByText('Relay / Local Server').first()).toBeVisible();

  // The browser logs the deliberately injected connection failures; everything else must be clean.
  expect(sender.errors.filter((entry) => !entry.includes('ERR_CONNECTION_FAILED'))).toEqual([]);
  expectNoBrowserErrors(receiver);
});

test('cancelling a relay upload stops it and records the transfer as cancelled', async ({ browser }) => {
  test.setTimeout(120_000);
  const { sender, receiver } = await openFallbackPair(browser);
  const payload = makeTestBuffer(9 * 1024 * 1024 + 7, 313);

  await sender.page.route(/\/api\/transfers\/[^/]+\/chunks\/\d+$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });

  await startForcedRelayTransfer(sender, receiver, 'cancel-me.bin', payload);
  const pauseButton = sender.page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pauseButton).toBeVisible({ timeout: 20_000 });
  await sender.page.getByRole('button', { name: 'Cancel transfer', exact: true }).click();
  await expect(sender.page.getByText('cancel-me.bin')).toHaveCount(0);

  await sender.page.waitForTimeout(600);
  await sender.page.goto('/history', { waitUntil: 'domcontentloaded' });
  const table = sender.page.getByRole('table');
  await expect(table.getByText('cancel-me.bin')).toBeVisible({ timeout: 20_000 });
  await expect(table.getByText('Cancelled').first()).toBeVisible();

  expectNoBrowserErrors(sender);
  expectNoBrowserErrors(receiver);
});
