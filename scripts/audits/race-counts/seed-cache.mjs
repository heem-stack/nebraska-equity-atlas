#!/usr/bin/env node
// Census API response cache sharing (machine-efficiency protocol rule 3). All entries are public, key-free JSON keyed by sha1(key-free url).
//   seed:    copy entries that other sessions already downloaded (shared source-cache and stat-census) into this session's cache instead of re-downloading
//   publish: copy this session's new entries into C:\Users\meeha\gate-scratch\source-cache\census-api (temp file then rename) so others can read them
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './lib/boot.mjs';
const MINE = path.join(SCRATCH, 'cache'), SHARED = 'C:/Users/meeha/gate-scratch/source-cache/census-api', CENSUS = 'C:/Users/meeha/gate-scratch/stat-verify/stat-census/cache';
fs.mkdirSync(MINE, { recursive: true }); fs.mkdirSync(SHARED, { recursive: true });
const copyMissing = (from, to, label) => {
  if (!fs.existsSync(from)) return 0; const have = new Set(fs.readdirSync(to)); let n = 0;
  for (const f of fs.readdirSync(from)) { if (!f.endsWith('.json') || have.has(f)) continue; const tmp = path.join(to, f + '.tmp'); fs.copyFileSync(path.join(from, f), tmp); fs.renameSync(tmp, path.join(to, f)); n++; }
  console.log(`${label}: ${n} entries copied`); return n;
};
const mode = process.argv[2] || 'both';
if (mode === 'seed' || mode === 'both') { copyMissing(SHARED, MINE, 'seed from shared source-cache'); if (process.argv.includes('--include-stat-census')) copyMissing(CENSUS, MINE, 'seed from stat-census cache (19k mostly unrelated files: slow, off by default)'); }
if (mode === 'publish' || mode === 'both') copyMissing(MINE, SHARED, 'publish to shared source-cache');
