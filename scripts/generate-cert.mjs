#!/usr/bin/env node
/**
 * Generate a self-signed local HTTPS certificate containing this machine's LAN IPv4
 * addresses. Self-signed certificates are fine for testing, but phones will show a
 * trust warning until the certificate is trusted (or use mkcert with a local CA).
 *
 * Usage: pnpm cert [--out ./data/certs] [--days 825]
 * Then:  HTTPS_CERT=./data/certs/cert.pem HTTPS_KEY=./data/certs/key.pem pnpm start
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import selfsigned from 'selfsigned';

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function privateIPv4Addresses() {
  const out = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (
        entry.address.startsWith('10.') ||
        entry.address.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(entry.address)
      ) {
        if (!out.includes(entry.address)) out.push(entry.address);
      }
    }
  }
  return out;
}

const outDir = path.resolve(argValue('--out', 'data/certs'));
const days = Number(argValue('--days', '825'));
if (!Number.isFinite(days) || days < 1 || days > 1825) {
  console.error('--days must be between 1 and 1825');
  process.exit(1);
}

const lanAddresses = privateIPv4Addresses();
const altNames = [
  { type: 2, value: 'localhost' },
  { type: 7, ip: '127.0.0.1' },
  ...lanAddresses.map((ip) => ({ type: 7, ip })),
];

console.log('Generating self-signed certificate for:', altNames.map((entry) => entry.value ?? entry.ip).join(', '));
const pems = selfsigned.generate(
  [{ name: 'commonName', value: 'LANShare Local Development' }],
  {
    keySize: 2048,
    days,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
    ],
  },
);

mkdirSync(outDir, { recursive: true });
const certPath = path.join(outDir, 'cert.pem');
const keyPath = path.join(outDir, 'key.pem');
writeFileSync(certPath, pems.cert, { mode: 0o644 });
writeFileSync(keyPath, pems.private, { mode: 0o600 });

console.log(`\nCertificate: ${certPath}\nPrivate key: ${keyPath}`);
console.log('\nStart LANShare with:');
console.log(`  HTTPS_CERT=${path.relative(process.cwd(), certPath) || certPath} HTTPS_KEY=${path.relative(process.cwd(), keyPath) || keyPath} pnpm start`);
console.log('\nNotes:');
console.log('  - Self-signed certs are not trusted by phones automatically; install/trust the certificate');
console.log('    or use mkcert for a locally trusted CA (recommended for real P2P over HTTPS on phones).');
console.log('  - Never use these test certificates on the public internet.');
console.log('  - Do not disable browser security to work around certificate warnings.');
