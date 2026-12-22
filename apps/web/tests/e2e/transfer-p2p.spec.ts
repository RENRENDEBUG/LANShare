import { readFile } from 'node:fs/promises';
import { expect, test, type BrowserContext } from '@playwright/test';
import { expectNoBrowserErrors, makeTestBuffer, openClient, type BrowserClient } from './helpers';

const contexts: BrowserContext[] = [];
const clients: BrowserClient[] = [];

test.afterEach(async () => {
  while (contexts.length > 0) await contexts.pop()!.close().catch(() => undefined);
  clients.length = 0;
});

test('transfers a real 6 MB file over a WebRTC DataChannel between two browsers', async ({ browser }) => {
  test.setTimeout(120_000);
  const sender = await openClient(browser);
  const receiver = await openClient(browser);
  contexts.push(sender.context, receiver.context);
  clients.push(sender, receiver);

  // Navigate directly to the recipient so the test targets this receiver's real device id.
  await sender.page.goto(`/send?device=${encodeURIComponent(receiver.deviceId)}`, { waitUntil: 'domcontentloaded' });
  const recipient = sender.page.getByLabel('Recipient', { exact: true });
  await expect(recipient.locator(`option[value="${receiver.deviceId}"]`)).toHaveCount(1, { timeout: 20_000 });
  await expect(recipient).toHaveValue(receiver.deviceId);
  await expect(sender.page.getByText(/preferred P2P|P2P direct will be tried first|P2P Direct/i).first()).toBeVisible();

  const payload = makeTestBuffer(6 * 1024 * 1024 + 1234, 7);
  await sender.page.locator('input[type=file]').setInputFiles({
    name: 'p2p-roundtrip.bin',
    mimeType: 'application/octet-stream',
    buffer: payload,
  });
  await expect(sender.page.getByText('p2p-roundtrip.bin')).toBeVisible();
  const sendButton = sender.page.getByRole('button', { name: /Send 1 files?/i });
  await expect(sendButton).toBeEnabled();

  const downloadPromise = receiver.page.waitForEvent('download', { timeout: 40_000 });
  await sendButton.click();

  // Sender navigates to the home page and the active transfer must show the real transport path.
  await expect(sender.page).toHaveURL(/\/$/);
  const receiverDialog = receiver.page.getByRole('dialog');
  await expect(receiverDialog).toBeVisible({ timeout: 20_000 });
  await receiverDialog.getByRole('button', { name: 'Accept', exact: true }).click();

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('p2p-roundtrip.bin');
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const received = await readFile(downloadPath!);
  expect(received.length).toBe(payload.length);
  expect(received.equals(payload)).toBe(true);

  // Both sides record the actual path as P2P in the SQLite-backed history API.
  await expect(sender.page.getByText(/transferred/i).first()).toBeVisible({ timeout: 20_000 });
  await sender.page.goto('/history', { waitUntil: 'domcontentloaded' });
  const senderTable = sender.page.getByRole('table');
  await expect(senderTable.getByText('p2p-roundtrip.bin')).toBeVisible({ timeout: 20_000 });
  await expect(senderTable.getByText('P2P Direct').first()).toBeVisible();
  await expect(senderTable.getByText('Completed').first()).toBeVisible();

  await receiver.page.goto('/history', { waitUntil: 'domcontentloaded' });
  const receiverTable = receiver.page.getByRole('table');
  await expect(receiverTable.getByText('p2p-roundtrip.bin')).toBeVisible({ timeout: 20_000 });
  await expect(receiverTable.getByText('P2P Direct').first()).toBeVisible();
  await expect(receiverTable.getByText('Received').first()).toBeVisible();

  expectNoBrowserErrors(sender);
  expectNoBrowserErrors(receiver);
});

test('falls back to the local server automatically when WebRTC fails, resuming a 9 MB chunked upload', async ({ browser }) => {
  test.setTimeout(120_000);
  // Real P2P is chosen (the browser is a secure context and the shim is a function),
  // but constructing it throws - exactly the kind of direct-connect failure that must fall back.
  const sender = await openClient(browser, {
    initScript: () => {
      class BrokenPeerConnection {
        constructor() {
          throw new Error('WebRTC failure injected for the fallback end-to-end test');
        }
      }
      Object.defineProperty(window, 'RTCPeerConnection', {
        configurable: true,
        writable: true,
        value: BrokenPeerConnection,
      });
    },
  });
  const receiver = await openClient(browser);
  contexts.push(sender.context, receiver.context);
  clients.push(sender, receiver);

  await sender.page.goto(`/send?device=${encodeURIComponent(receiver.deviceId)}`, { waitUntil: 'domcontentloaded' });
  const recipient = sender.page.getByLabel('Recipient', { exact: true });
  await expect(recipient.locator(`option[value="${receiver.deviceId}"]`)).toHaveCount(1, { timeout: 20_000 });
  await expect(recipient).toHaveValue(receiver.deviceId);

  const payload = makeTestBuffer(9 * 1024 * 1024 + 7, 99);
  await sender.page.locator('input[type=file]').setInputFiles({
    name: 'relay-fallback.bin',
    mimeType: 'application/octet-stream',
    buffer: payload,
  });
  const downloadPromise = receiver.page.waitForEvent('download', { timeout: 60_000 });
  await sender.page.getByRole('button', { name: /Send 1 files?/i }).click();

  const receiverDialog = receiver.page.getByRole('dialog');
  await expect(receiverDialog).toBeVisible({ timeout: 20_000 });
  await receiverDialog.getByRole('button', { name: 'Accept', exact: true }).click();

  // The sender must report the automatic path switch on the home page.
  await expect(sender.page.getByText(/switched to the local server automatically/i).first()).toBeVisible({
    timeout: 25_000,
  });

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('relay-fallback.bin');
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const received = await readFile(downloadPath!);
  expect(received.length).toBe(payload.length);
  expect(received.equals(payload)).toBe(true);

  await sender.page.goto('/history', { waitUntil: 'domcontentloaded' });
  const senderTable = sender.page.getByRole('table');
  await expect(senderTable.getByText('relay-fallback.bin')).toBeVisible({ timeout: 20_000 });
  await expect(senderTable.getByText('Relay / Local Server').first()).toBeVisible();
  await expect(senderTable.getByText('Completed').first()).toBeVisible();

  expectNoBrowserErrors(sender);
  expectNoBrowserErrors(receiver);
});

test('automatically reconnects a dropped DataChannel and resumes P2P from the receiver chunk prefix', async ({ browser }) => {
  test.setTimeout(120_000);
  // The first DataChannel is closed after 15 binary chunks, mid-file. A successful test
  // must stay on P2P after reconnecting, not fall back to the relay path.
  const sender = await openClient(browser, {
    initScript: () => {
      const OriginalPeerConnection = window.RTCPeerConnection;
      const stats = { created: 0, binaryChunks: 0, closes: 0 };
      let glitchUsed = false;
      Object.defineProperty(window, '__lanshareP2PTest', { configurable: true, value: stats });
      class GlitchyPeerConnection extends OriginalPeerConnection {
        constructor(...args: ConstructorParameters<typeof OriginalPeerConnection>) {
          super(...args);
          stats.created += 1;
        }

        override createDataChannel(label: string, dataChannelDict?: RTCDataChannelInit): RTCDataChannel {
          const dc = super.createDataChannel(label, dataChannelDict);
          if (glitchUsed) return dc;
          const originalSend = dc.send as (data: unknown) => void;
          let binaryChunks = 0;
          dc.send = ((data: unknown) => {
            originalSend.call(dc, data);
            if (!glitchUsed && data instanceof ArrayBuffer) {
              binaryChunks += 1;
              stats.binaryChunks = binaryChunks;
              if (binaryChunks >= 15) {
                glitchUsed = true;
                window.setTimeout(() => {
                  try {
                    stats.closes += 1;
                    dc.close();
                  } catch {
                    // ignore
                  }
                }, 40);
              }
            }
          }) as RTCDataChannel['send'];
          return dc;
        }
      }
      Object.defineProperty(window, 'RTCPeerConnection', {
        configurable: true,
        writable: true,
        value: GlitchyPeerConnection,
      });
    },
  });
  const receiver = await openClient(browser);
  contexts.push(sender.context, receiver.context);
  clients.push(sender, receiver);

  await sender.page.goto(`/send?device=${encodeURIComponent(receiver.deviceId)}`, { waitUntil: 'domcontentloaded' });
  const recipient = sender.page.getByLabel('Recipient', { exact: true });
  await expect(recipient.locator(`option[value="${receiver.deviceId}"]`)).toHaveCount(1, { timeout: 20_000 });
  await expect(recipient).toHaveValue(receiver.deviceId);

  const payload = makeTestBuffer(6 * 1024 * 1024 + 1234, 55);
  await sender.page.locator('input[type=file]').setInputFiles({
    name: 'p2p-reconnect.bin',
    mimeType: 'application/octet-stream',
    buffer: payload,
  });
  const downloadPromise = receiver.page.waitForEvent('download', { timeout: 60_000 });
  await sender.page.getByRole('button', { name: /Send 1 files?/i }).click();

  const receiverDialog = receiver.page.getByRole('dialog');
  await expect(receiverDialog).toBeVisible({ timeout: 20_000 });
  await receiverDialog.getByRole('button', { name: 'Accept', exact: true }).click();

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('p2p-reconnect.bin');
  const received = await readFile((await download.path())!);
  expect(received.length).toBe(payload.length);
  expect(received.equals(payload)).toBe(true);

  // Instrumentation proves a second PeerConnection was created after the injected drop.
  const stats = await sender.page.evaluate(
    () =>
      (window as unknown as { __lanshareP2PTest?: { created: number; binaryChunks: number; closes: number } })
        .__lanshareP2PTest,
  );
  expect(stats?.closes).toBeGreaterThanOrEqual(1);
  expect(stats?.binaryChunks).toBeGreaterThanOrEqual(15);
  expect(stats?.created).toBeGreaterThanOrEqual(2);

  await sender.page.goto('/history', { waitUntil: 'domcontentloaded' });
  const table = sender.page.getByRole('table');
  await expect(table.getByText('p2p-reconnect.bin')).toBeVisible({ timeout: 20_000 });
  // If reconnection/resume had failed, the recorded path would be "Relay / Local Server".
  await expect(table.getByText('P2P Direct').first()).toBeVisible();
  await expect(table.getByText('Relay / Local Server')).toHaveCount(0);
  await expect(table.getByText('Completed').first()).toBeVisible();

  expectNoBrowserErrors(sender);
  expectNoBrowserErrors(receiver);
});
