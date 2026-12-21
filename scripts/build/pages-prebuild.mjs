#!/usr/bin/env node
/**
 * pages-prebuild.mjs -- the steps `npm run build` runs BEFORE prune + `next build`, in one place, safe on Windows and Linux (no shell syntax).
 *
 *   Cloudflare Pages (CF_PAGES set): NEVER reads raw data sources. It skips export-data (python pipeline, local only) and check-duplicates
 *     (reads ~3.7 GB of raw sources; it runs in the local release gate and in data:validate) and says so in the log.
 *   Local build: export-data, then check-duplicates (spawned with an 8 GB heap via execArgv so the flag works on every OS).
 *   If the raw sources are absent (shards only checkout, e.g. raw sources kept out of git): check-duplicates is skipped with a logged reason;
 *     the shard/index check (verify-shards --quick) is run by prune-pages-sources.mjs, which follows in the build chain.
 *
 *   node scripts/build/pages-prebuild.mjs [--plan]   (--plan prints the steps this environment would run as JSON and exits: used by the jest test)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const onPages = !!process.env.CF_PAGES;
const DATA = path.join(ROOT, 'public', 'data');

/** raw sources present = at least 20 source row files (geo_indicators_*.json) on disk (shards-only checkouts have none) */
function rawSourcesPresent() {
  try { return fs.readdirSync(DATA).filter((f) => /^geo_indicators_.*\.json$/.test(f)).length >= 20; } catch { return false; }
}

export function plan() {
  const steps = [];
  if (onPages) {
    steps.push({ name: 'export-data', run: false, reason: 'CF_PAGES: the python export pipeline is local only' });
    steps.push({ name: 'check-duplicates', run: false, reason: 'CF_PAGES: the Pages build never reads raw sources (3.7 GB); the full-source duplicate check runs in the local release gate and data:validate', reads: [] });
  } else {
    steps.push({ name: 'export-data', run: true, cmd: ['npm', ['run', 'export-data']] });
    const raw = rawSourcesPresent();
    steps.push(raw
      ? { name: 'check-duplicates', run: true, cmd: [process.execPath, ['--max-old-space-size=6000', path.join(ROOT, 'scripts', 'audits', 'check-duplicate-data.mjs')]], reads: ['public/data/geo_indicators_*.json'] }
      : { name: 'check-duplicates', run: false, reason: 'raw sources are absent from public/data (shards-only checkout): nothing to check', reads: [] });
  }
  return steps;
}

if (process.argv.includes('--plan')) { console.log(JSON.stringify({ onPages, steps: plan() }, null, 1)); process.exit(0); }

for (const s of plan()) {
  if (!s.run) { console.log(`[prebuild] skip ${s.name}: ${s.reason}`); continue; }
  console.log(`[prebuild] run  ${s.name}`);
  const t0 = Date.now();
  const r = spawnSync(s.cmd[0], s.cmd[1], { cwd: ROOT, stdio: 'inherit', shell: s.cmd[0] === 'npm' && process.platform === 'win32' });
  console.log(`[prebuild] ${s.name} ${r.status === 0 ? 'ok' : 'FAILED'} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (r.status !== 0) process.exit(r.status ?? 1);
}
