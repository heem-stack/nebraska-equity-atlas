/**
 * @jest-environment node
 *
 * The page-coverage scan must see EVERY row of a split shard (core + parts). stat-datawriter splits big shards into core + parts
 * (geo_shards/state-parts.json today, county-parts.json next); a scan that read only the core file would silently drop rows.
 * Proves, against the REAL helper scripts/data-pull/wiring/lib/state-parts.mjs (run in a node subprocess: ts-jest cannot import it):
 *   1. readRows() == readGeoShardRows() for the real state split and for every part layout the helper supports;
 *   2. a Douglas County shard split into core + parts has rows identical to the unsplit shard, and the scan summary is identical too;
 *   3. the cache key changes when ONLY a part changes (a stale summary can never hide a part).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { decodeShard } from '@/lib/geo-shard';
import { readRows, shardFiles, shardKey, summarizeShard } from '../scripts/audits/page-coverage/harness';

const ROOT = path.join(__dirname, '..');
const REAL = path.join(ROOT, 'public', 'data', 'geo_shards');
const HELPER = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs');
const CODEC_SRC = path.join(ROOT, 'lib', 'geo-shard.ts');
const norm = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).sort();

/** readGeoShardRows from the real helper, decoded with lib/geo-shard.ts (bundled with esbuild into a temp CJS file) */
function helperRows(shardsRoot: string, level: string, id: string): unknown[] {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-split-'));
  try {
    const script = path.join(tmp, 'run.mjs');
    fs.writeFileSync(script, `
import { createRequire } from 'node:module';
const { build } = createRequire(${JSON.stringify(path.join(ROOT, 'package.json'))})('esbuild');
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
const out = await build({ entryPoints: [${JSON.stringify(CODEC_SRC)}], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
const codec = ${JSON.stringify(path.join(tmp, 'codec.mjs'))}; fs.writeFileSync(codec, out.outputFiles[0].text);
const { decodeShard } = await import(pathToFileURL(codec).href);
const { readGeoShardRows } = await import(pathToFileURL(${JSON.stringify(HELPER)}).href);
fs.writeFileSync(${JSON.stringify(path.join(tmp, 'rows.json'))}, JSON.stringify(readGeoShardRows(${JSON.stringify(shardsRoot)}, ${JSON.stringify(level)}, ${JSON.stringify(id)}, decodeShard)));
`);
    const r = spawnSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(`helper subprocess failed: ${r.stderr}`);
    return JSON.parse(fs.readFileSync(path.join(tmp, 'rows.json'), 'utf8'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** write `shard` split into core + parts by domain under <root>/county, with a county-parts.json manifest */
function writeSplitCounty(root: string, shard: any, partDomains: Record<string, string[]>): void {
  fs.mkdirSync(path.join(root, 'county'), { recursive: true });
  const parts = Object.entries(partDomains);
  const rowsBy = new Map<string, any[]>();
  for (const row of shard.rows) { const dom = shard.ind[row[0]][2] ?? ''; const key = parts.find(([, ds]) => ds.includes(dom))?.[0] ?? '__core'; (rowsBy.get(key) ?? rowsBy.set(key, []).get(key)!).push(row); }
  const sub = (rows: any[], id: string) => {
    const idx = new Map<number, number>(); const ind: any[] = []; const race: any[] = []; const rm = new Map<number, number>();
    const out = rows.map(([i, ri, y, v, s, mi, ex]) => { let ni = idx.get(i); if (ni === undefined) { ni = ind.length; ind.push(shard.ind[i].slice()); idx.set(i, ni); } let nr = rm.get(ri); if (nr === undefined) { nr = race.length; race.push(shard.race[ri]); rm.set(ri, nr); } return ex ? [ni, nr, y, v, s, mi, ex] : [ni, nr, y, v, s, mi]; });
    // keep src/meas/why tables whole (valid, just not pruned): the codec only indexes them
    return { ...shard, id, ind: ind.map((e) => e.slice()), race, rows: out };
  };
  fs.writeFileSync(path.join(root, 'county', `${shard.id}.json`), JSON.stringify(sub(rowsBy.get('__core') ?? [], shard.id)));
  const manifest = { v: 1, parts: [] as unknown[] };
  for (const [key] of parts) { fs.writeFileSync(path.join(root, 'county', `${shard.id}.${key}.json`), JSON.stringify(sub(rowsBy.get(key) ?? [], `${shard.id}.${key}`))); manifest.parts.push({ key, ids: [shard.id] }); }
  fs.writeFileSync(path.join(root, 'county-parts.json'), JSON.stringify(manifest));
}

describe('scan reads core + parts', () => {
  test('real state split: readRows equals the real helper and exceeds the core alone', () => {
    const files = shardFiles(REAL, 'state', '31');
    const manifest = fs.existsSync(path.join(REAL, 'state-parts.json')) ? JSON.parse(fs.readFileSync(path.join(REAL, 'state-parts.json'), 'utf8')) : { parts: [] };
    expect(files).toHaveLength(1 + manifest.parts.length);
    const mine = readRows(REAL, 'state', '31');
    expect(norm(mine)).toEqual(norm(helperRows(REAL, 'state', '31')));
    if (manifest.parts.length) {
      const core = decodeShard(JSON.parse(fs.readFileSync(files[0], 'utf8')));
      expect(mine.length).toBeGreaterThan(core.length);
      const idx = JSON.parse(fs.readFileSync(path.join(REAL, 'index.json'), 'utf8'));
      expect(mine.length).toBe(idx.levels.state['31'].rows); // the index keeps the TOTAL over core + parts
    }
  }, 180_000);

  test('Douglas County split into core + parts has rows and a scan summary identical to the unsplit shard', () => {
    const douglas = JSON.parse(fs.readFileSync(path.join(REAL, 'county', '31055.json'), 'utf8'));
    const unsplit = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-unsplit-')); const split = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-split-d-'));
    try {
      fs.mkdirSync(path.join(unsplit, 'county')); fs.writeFileSync(path.join(unsplit, 'county', '31055.json'), JSON.stringify(douglas));
      writeSplitCounty(split, douglas, { health: ['health'], economy: ['economics', 'workforce', 'housing'] });
      expect(shardFiles(split, 'county', '31055')).toHaveLength(3);
      const a = readRows(unsplit, 'county', '31055'); const b = readRows(split, 'county', '31055');
      expect(b.length).toBe(a.length);
      expect(norm(b)).toEqual(norm(a));
      expect(norm(b)).toEqual(norm(helperRows(split, 'county', '31055'))); // my reader == the real helper on the same split
      const sa = summarizeShard(unsplit, 'county', '31055', 'k'); const sb = summarizeShard(split, 'county', '31055', 'k');
      // order-independent: sort object keys deeply, and the order-free lists
      const stable = (v: any): any => Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v;
      const canon = (s: any) => JSON.stringify(stable({ ...s, ind: Object.fromEntries(Object.entries<any>(s.ind).map(([k, v]) => [k, { ...v, races: [...v.races].sort(), years: [...v.years].sort(), cells: [...v.cells].sort((x: number[], y: number[]) => x[0] - y[0]) }])) }));
      expect(canon(sb)).toBe(canon(sa));
      // the cache key sees a change in a PART alone
      const k1 = shardKey(split, 'county', '31055')!.key;
      const partFile = path.join(split, 'county', '31055.health.json'); const now = new Date(Date.now() + 5000); fs.utimesSync(partFile, now, now);
      expect(shardKey(split, 'county', '31055')!.key).not.toBe(k1);
    } finally { fs.rmSync(unsplit, { recursive: true, force: true }); fs.rmSync(split, { recursive: true, force: true }); }
  }, 240_000);

  test('an unsplit geography reads only its core file', () => {
    expect(shardFiles(REAL, 'county', '31005')).toHaveLength(1);
  });
});
