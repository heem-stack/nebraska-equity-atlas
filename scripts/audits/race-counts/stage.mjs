#!/usr/bin/env node
// Runs one audit stage only when its inputs changed (hash of: the stage script + lib/*.mjs + the extracted-data signature). Records wall time and peak RSS in out/timings.json.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SCRATCH } from './lib/boot.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const [stage, ...rest0] = process.argv.slice(2);
const FORCE = rest0.includes('--force'); const rest = rest0.filter((a) => a !== '--force');
const OUT = path.join(SCRATCH, 'out'); fs.mkdirSync(OUT, { recursive: true });
const stampFile = path.join(OUT, 'stamps.json'); const stamps = fs.existsSync(stampFile) ? JSON.parse(fs.readFileSync(stampFile, 'utf8')) : {};
const h = createHash('sha1');
for (const f of [`${stage}.mjs`, ...fs.readdirSync(path.join(here, 'lib')).filter((x) => x.endsWith('.mjs')).map((x) => 'lib/' + x)]) h.update(fs.readFileSync(path.join(here, f)));
const needsServed = !['extract', 'seed-cache', 'report'].includes(stage);
if (needsServed && fs.existsSync(path.join(SCRATCH, 'extract-signature.txt'))) h.update(fs.readFileSync(path.join(SCRATCH, 'extract-signature.txt')));
if (stage === 'report') h.update(JSON.stringify(Object.entries(stamps).filter(([k]) => k !== 'report')));
h.update(rest.join(' '));
const sig = h.digest('hex');
if (!FORCE && stamps[stage + ' ' + rest.join(' ')] === sig && !['extract', 'seed-cache'].includes(stage)) { console.log(`[skip] ${stage} ${rest.join(' ')} (inputs unchanged)`); process.exit(0); }
const t0 = Date.now();
const r = spawnSync(process.execPath, [path.join(here, `${stage}.mjs`), ...rest], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', cwd: path.resolve(here, '..', '..', '..'), env: { ...process.env, RC_QUIET_TIMING: '' } });
process.stderr.write(r.stderr || '');
const m = /peakRSS=(\d+)MB/.exec(r.stderr || '');
const tfile = path.join(OUT, 'timings.json'); const tim = fs.existsSync(tfile) ? JSON.parse(fs.readFileSync(tfile, 'utf8')) : {};
tim[stage + ' ' + rest.join(' ')] = { wall_s: +((Date.now() - t0) / 1000).toFixed(1), peak_rss_mb: m ? Number(m[1]) : null, at: new Date().toISOString(), status: r.status };
fs.writeFileSync(tfile, JSON.stringify(tim, null, 1));
if (r.status === 0) { stamps[stage + ' ' + rest.join(' ')] = sig; fs.writeFileSync(stampFile, JSON.stringify(stamps, null, 1)); }
process.exit(r.status ?? 1);
