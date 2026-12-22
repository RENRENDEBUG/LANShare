#!/usr/bin/env node
import { rmSync } from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.cwd(), 'dist');
rmSync(dist, { recursive: true, force: true });
console.log(`removed ${path.relative(process.cwd(), dist) || 'dist'}`);
