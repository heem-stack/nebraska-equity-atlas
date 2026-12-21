#!/usr/bin/env node
/**
 * prune-pages-sources.mjs -- keeps the large SOURCE files out of the Cloudflare Pages output.
 *
 * Registry entries flagged `shard: true` (lib/data-registry.ts) are served to /results as
 * per-geography shards (public/data/geo_shards/**), never as whole files, so shipping the
 * source files too would double the deploy. Runs inside `npm run build` (package.json) after
 * check-duplicates and before `next build`.
 *
 * SAFETY (see prune-guard.cjs for the full rules; this script obeys its verdict):
 *   - mode 'move'   only on a real Cloudflare Pages build (CF_PAGES + CF_PAGES_COMMIT_SHA): sources are
 *                   moved to .pages-excluded/ (outside public/); the Pages checkout is ephemeral.
 *   - mode 'copy'   outside Cloudflare CI with PAGES_PRUNE_CONFIRM=1: sources are COPIED to
 *                   .pages-excluded/, nothing is removed.
 *   - mode 'none'   everything else (a bare CF_PAGES=1 in a scratch build keeps all files).
 *   - mode 'refuse' public/ or public/data is a symlink/junction or resolves outside the working copy:
 *                   exit 1, touch nothing. (INCIDENT 2026-12-20: a scratch copy whose public/data was a
 *                   junction to the real folder had all 229 sources moved out of the REAL data.)
 * It also refuses (exit 1) unless the shard set passes `verify-shards.mjs --quick`, so a deploy can never
 * ship neither the sources nor their shards.
 *
 *   node scripts/data-pull/wiring/prune-pages-sources.mjs --dry-run     show what would happen
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { shardSources } from './build-geo-shards.mjs';

const require = createRequire(import.meta.url);
const { assessPrune } = require('./prune-guard.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const EXCL = path.join(ROOT, '.pages-excluded', 'data');
const dry = process.argv.includes('--dry-run');

const verdict = assessPrune({ root: ROOT, env: process.env });
if (verdict.mode === 'refuse') {
  console.error('prune-pages-sources: REFUSING to touch any file:');
  for (const r of verdict.reasons) console.error('  - ' + r);
  process.exit(1);
}
if (verdict.mode === 'none') { console.log('prune-pages-sources: ' + verdict.reasons[0]); process.exit(0); }

const files = shardSources();
if (files.length === 0) { console.log('prune-pages-sources: no shard-flagged sources registered: nothing to prune'); process.exit(0); }

const v = spawnSync(process.execPath, [path.join(HERE, 'verify-shards.mjs'), '--quick'], { stdio: 'inherit' });
if (v.status !== 0) { console.error('prune-pages-sources: shard verification failed; refusing to touch sources'); process.exit(1); }

let bytes = 0, n = 0;
if (!dry) fs.mkdirSync(EXCL, { recursive: true });
for (const f of files) {
  const from = path.join(DATA, f);
  if (!fs.existsSync(from)) continue;
  bytes += fs.statSync(from).size; n++;
  if (dry) continue;
  const to = path.join(EXCL, f);
  if (verdict.mode === 'move') fs.renameSync(from, to);
  else fs.copyFileSync(from, to); // copy mode: originals stay in public/data
}
if (n === 0) console.log('prune-pages-sources: no raw sources on disk (shards-only checkout): nothing to move');
const verb = dry ? `would ${verdict.mode}` : (verdict.mode === 'move' ? 'moved' : 'copied');
console.log(`prune-pages-sources [${verdict.mode}]: ${verb} ${n} source files (${(bytes / 1e6).toFixed(0)} MB) to .pages-excluded/data` +
  (verdict.mode === 'move' ? ' (served via geo_shards instead)' : ' (originals untouched)'));
