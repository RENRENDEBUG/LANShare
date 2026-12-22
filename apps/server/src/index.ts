import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { APP_NAME, APP_TAGLINE, APP_VERSION } from '@lanshare/shared';
import { buildApp } from './app';
import { loadConfig } from './config';
import { getLanAddresses } from './utils/network';

function loadDotEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  try {
    loadEnvFile(envPath);
  } catch (error) {
    console.warn(`[LANShare] Could not load ${envPath}: ${(error as Error).message}`);
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(process.env);
  const { app } = await buildApp({ config });

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (error) {
    app.log.error({ err: error }, 'Failed to start LANShare server');
    process.exitCode = 1;
    await app.close().catch(() => undefined);
    return;
  }

  const scheme = config.httpsEnabled ? 'https' : 'http';
  const lanAddresses = getLanAddresses();
  const lines = [
    '',
    `${APP_NAME} v${APP_VERSION} - ${APP_TAGLINE}`,
    `Local:   ${scheme}://localhost:${config.port}`,
    ...lanAddresses.map((address) => `LAN:     ${scheme}://${address}:${config.port}`),
    `Pairing required: ${config.requirePairing ? 'yes (host browsers on this machine are auto-trusted)' : 'NO - open LAN access is enabled'}`,
    config.httpsEnabled
      ? 'HTTPS:   enabled'
      : 'HTTPS:   disabled (phone WebRTC needs a trusted HTTPS origin; relay still works over HTTP)',
    `Data:    ${config.dataDir}`,
    config.githubRepoUrl
      ? `GitHub:  ${config.githubRepoUrl}`
      : 'GitHub:  GITHUB_REPO_URL is not configured (the UI will show a pending notice instead of a fake link)',
    '',
  ];
  // The bootstrap code is logged by AuthService at info level; print the URL summary directly.
  for (const line of lines) console.log(line);

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    console.log(`\n[LANShare] ${signal} received, shutting down...`);
    try {
      await app.close();
    } catch (error) {
      console.error('[LANShare] Error while shutting down:', error);
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => {
  console.error('[LANShare] Unhandled promise rejection:', reason);
});

void main();
