#!/usr/bin/env node
/**
 * shard-layout-guard.mjs -- fails when the published geo shard tree lost its split layout or went over the gzip budget.
 *
 * Why it exists: on 2026-12-28 an apply chain ran the legacy builder (build-geo-shards.mjs / `npm run data:shards`) over a tree that
 * the incremental builder had split into state / county / place parts. The legacy builder writes unsplit shards and deletes the part
 * files. verify-shards and data:validate both passed, because neither checks the layout or the budget. Run this after EVERY shard
 * build (it takes about a minute) and before registry / REI / validate steps.
 *
 *   node scripts/data-quality/shard-layout-guard.mjs [--json] [--root <geo_shards>] [--wiring <dir with *-parts.json>]
 *                                                    [--limit-kb 400] [--head-list <file>] [--no-git] [--skip-budget]
 *
 * Checks (each problem has a code):
 *   legacy_index                  a parts config exists in the wiring folder but geo_shards/index.json has no runId (written by the legacy builder)
 *   parts_manifest_missing        wiring/<level>-parts.json exists (state, county, place) but geo_shards/<level>-parts.json does not (or is unreadable / has no parts)
 *   part_file_missing             a part file named by a published manifest is not on disk
 *   head_parts_manifest_missing   a geo_shards/*-parts.json is tracked at git HEAD (or listed in --head-list) and is missing from the tree
 *   over_budget                   a shard (core or part) is larger than --limit-kb gzipped (level 6, as shard-budget.mjs)
 *   tree_missing                  the geo_shards folder does not exist
 * Exit 0 = clean, 1 = problems, 2 = usage. With --json the report is `{ ok, problems: [{ code, detail }], checked }`.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const val = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const ROOT = path.resolve(val('root', path.join(REPO, 'public', 'data', 'geo_shards')));
const WIRING = path.resolve(val('wiring', path.join(REPO, 'scripts', 'data-pull', 'wiring')));
const LIMIT = Number(val('limit-kb', '400')) * 1024;
if (!Number.isFinite(LIMIT) || LIMIT <= 0) { console.error('--limit-kb needs a positive number'); process.exit(2); }
const LEVELS = ['state', 'county', 'place'];

const problems = [];
const add = (code, detail) => problems.push({ code, detail });
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const checked = { root: ROOT, levelsWithConfig: [], manifests: {}, partFiles: 0, shards: 0, headParts: [], limitKB: LIMIT / 1024 };

if (!exists(ROOT)) { add('tree_missing', ROOT); finish(); }

// 1. legacy index next to parts configs, and a published manifest for every parts config
const index = readJson(path.join(ROOT, 'index.json'));
const configured = LEVELS.filter((lv) => exists(path.join(WIRING, `${lv}-parts.json`)));
checked.levelsWithConfig = configured;
if (configured.length && !(index && index.runId)) add('legacy_index', `geo_shards/index.json has no runId (built by the legacy builder?) while ${configured.map((l) => `${l}-parts.json`).join(', ')} exist in the wiring folder; rebuild with build-geo-shards-incremental.mjs --publish`);
for (const lv of configured) {
  const mp = path.join(ROOT, `${lv}-parts.json`);
  const m = readJson(mp);
  if (!m || !Array.isArray(m.parts) || m.parts.length === 0) { add('parts_manifest_missing', `${lv}-parts.json is ${m ? 'empty' : 'missing or unreadable'} in geo_shards although wiring/${lv}-parts.json is present`); continue; }
  checked.manifests[lv] = m.parts.length;
  // 2. every part file a published manifest names exists
  for (const p of m.parts) {
    const files = lv === 'state'
      ? [p.file ?? `state/${m.core ?? '31'}.${p.key}.json`]
      : (p.ids ?? []).map((id) => (p.file ? p.file.replace('{id}', id) : `${lv}/${id}.${p.key}.json`));
    for (const f of files) { checked.partFiles++; if (!exists(path.join(ROOT, f))) add('part_file_missing', `${f} (manifest ${lv}-parts.json, part ${p.key})`); }
  }
}

// 3. every *-parts.json tracked at HEAD still exists in the tree
function headList() {
  const hl = val('head-list');
  if (hl) return fs.readFileSync(hl, 'utf8').split(/\r?\n/).filter(Boolean);
  if (flag('no-git')) return [];
  const rel = path.relative(REPO, ROOT).split(path.sep).join('/');
  if (rel.startsWith('..')) return [];
  const r = spawnSync('git', ['-C', REPO, 'ls-tree', '-r', '--name-only', 'HEAD', rel], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : [];
}
for (const f of headList()) {
  const base = path.posix.basename(f.replace(/\\/g, '/'));
  if (!/^[a-z]+-parts\.json$/.test(base)) continue;
  checked.headParts.push(base);
  if (!exists(path.join(ROOT, base))) add('head_parts_manifest_missing', `${base} is tracked at HEAD but missing from ${ROOT}`);
}

// 4. gzip budget over every shard file (core and parts)
if (!flag('skip-budget')) {
  for (const d of fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.'))) {
    for (const f of fs.readdirSync(path.join(ROOT, d.name))) {
      if (!f.endsWith('.json')) continue;
      checked.shards++;
      const gz = zlib.gzipSync(fs.readFileSync(path.join(ROOT, d.name, f)), { level: 6 }).length;
      if (gz > LIMIT) add('over_budget', `${d.name}/${f} ${Math.round(gz / 1024)} KB gz > ${LIMIT / 1024} KB`);
    }
  }
}
finish();

function finish() {
  const report = { ok: problems.length === 0, problems, checked };
  if (flag('json')) console.log(JSON.stringify(report, null, 1));
  else if (report.ok) console.log(`shard layout OK: ${checked.shards} shards, parts levels ${Object.entries(checked.manifests).map(([l, n]) => `${l}=${n}`).join(' ') || 'none'}, ${checked.partFiles} part files present, limit ${checked.limitKB} KB gz`);
  else { console.error(`shard layout FAILED: ${problems.length} problem(s)`); for (const p of problems.slice(0, 40)) console.error(`  ${p.code}: ${p.detail}`); if (problems.length > 40) console.error(`  ... ${problems.length - 40} more`); }
  process.exit(report.ok ? 0 : 1);
}
