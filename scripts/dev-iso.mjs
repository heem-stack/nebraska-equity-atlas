#!/usr/bin/env node
/**
 * dev-iso.mjs -- a dev server with its OWN build folder (.next-<port>), so several sessions can run `next dev` on this repo at once
 * without clobbering each other's `.next` (symptoms: chunk 404s, a page stuck on "Loading", a frozen renderer).
 *
 *   npm run dev:iso -- 3074         (PowerShell, cmd and bash alike)   ==   NEXT_DIST_DIR=.next-3074 next dev -p 3074
 *
 * Port defaults to 3000. next.config.js reads NEXT_DIST_DIR; unset it is the normal `.next`, so builds and Cloudflare Pages are unchanged.
 * Stop only the server you started; delete .next-<port> and tsconfig.iso-<port>.json when finished (both are gitignored).
 */
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const port = String(process.argv[2] ?? process.env.PORT ?? '3000');
if (!/^\d{2,5}$/.test(port)) { console.error(`dev-iso: bad port "${port}"`); process.exit(2); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
// next dev rewrites the tsconfig it uses (adds <distDir>/types); give it a private one that extends the shared file
const tsconfig = `tsconfig.iso-${port}.json`;
fs.writeFileSync(path.join(root, tsconfig), JSON.stringify({ extends: './tsconfig.json', include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', `.next-${port}/types/**/*.ts`], exclude: ['node_modules', '.next-*'] }, null, 2));
console.log(`dev-iso: port ${port}, build folder .next-${port}, tsconfig ${tsconfig}`);
const child = spawn(process.execPath, [bin, 'dev', '-p', port], { cwd: root, stdio: 'inherit', env: { ...process.env, NEXT_DIST_DIR: `.next-${port}`, NEXT_TSCONFIG: tsconfig } });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
