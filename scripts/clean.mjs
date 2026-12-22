#!/usr/bin/env node
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const targets = [
  'apps/web/dist',
  'apps/server/dist',
  'packages/shared/dist',
  'apps/web/playwright-report',
  'apps/web/test-results',
  'apps/web/coverage',
  'apps/server/coverage',
];

for (const target of targets) {
  const resolved = path.resolve(root, target);
  if (!resolved.startsWith(root + path.sep)) continue;
  if (existsSync(resolved)) {
    rmSync(resolved, { recursive: true, force: true });
    console.log(`removed ${target}`);
  }
}
console.log('Clean complete (data/, .env and .tmp/ were left untouched).');
