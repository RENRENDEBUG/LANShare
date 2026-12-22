import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const dataDir = path.join(root, '.tmp', 'e2e-data');
rmSync(dataDir, { recursive: true, force: true });

process.env.NODE_ENV = 'production';
process.env.PORT = process.env.E2E_PORT || '3111';
process.env.HOST = '127.0.0.1';
process.env.DATA_DIR = dataDir;
process.env.WEB_DIST = path.join(root, 'apps', 'web', 'dist');
process.env.DISCOVERY_ENABLED = 'false';
process.env.MDNS_ENABLED = 'false';
process.env.UDP_DISCOVERY_ENABLED = 'false';
process.env.STUN_SERVERS = '';
process.env.GITHUB_REPO_URL = '';
process.env.BOOTSTRAP_CODE = 'E2E-PAIR-CODE';
process.env.LOG_LEVEL = 'error';

await import('../../server/dist/index.js');
