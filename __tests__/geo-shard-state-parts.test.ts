/**
 * State shard split (integration-runbook.md section 7, stat-datawriter): state/31.json is split into a core + domain parts so one page never loads
 * more than the 400 KB gzip shard budget. Builder side: scripts/data-pull/wiring/lib/state-parts.mjs; client side: lib/geo-shard.ts loadStateRows.
 * Runs the real helper in a child node process (it is an ES module) against a synthetic state shard and against the live one.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(__dirname, '..');
const LIB = pathToFileURL(path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs')).href;

function node(script: string): any {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}

const synthetic = `
import { splitStateShard, stateManifest } from '${LIB}';
const doms = ['health', 'economics', null, 'education'];
const ind = doms.map((d, i) => [\`id\${i}\`, \`label \${i}\`, d, 'rate', 0]);
const rows = [];
for (let n = 0; n < 40; n++) rows.push([n % 4, n % 2, 2000 + (n % 5), n % 7 === 0 ? null : n * 1.5, n % 7 === 0 ? 2 : 0, 0, n % 3 === 0 ? { quality_flag: 'q' } : undefined].filter((x) => x !== undefined));
const shard = { v: 1, level: 'state', id: '31', gid: '31', ind, src: ['a.json'], race: [['all', 'All'], ['black', 'Black']], meas: [''], why: ['low_n'], rows };
const cfg = { parts: [{ key: 'health', domains: ['health'] }, { key: 'econ', domains: ['economics', 'workforce'] }, { key: 'unused', domains: ['civic'] }] };
const outs = splitStateShard(shard, cfg);
const key = (sh, r) => JSON.stringify([sh.ind[r[0]][0], sh.race[r[1]][0], r[2], r[3], r[4], sh.why[r[4] - 2] ?? null, r[6] ?? null]);
const before = rows.map((r) => key(shard, r)).sort();
const after = outs.flatMap((o) => o.shard.rows.map((r) => key(o.shard, r))).sort();
console.log(JSON.stringify({ ids: outs.map((o) => o.id), keys: outs.map((o) => o.key), sameRows: JSON.stringify(before) === JSON.stringify(after), counts: outs.map((o) => o.shard.rows.length),
  gids: outs.map((o) => o.shard.gid), levels: outs.map((o) => o.shard.level), indSizes: outs.map((o) => o.shard.ind.length), domainsInCore: [...new Set(outs[0].shard.ind.map((i) => i[2]))],
  manifest: stateManifest(cfg, { '31.health': { rows: 10, gzKB: 3 }, '31.econ': { rows: 10, gzKB: 4 } }) }));
`;

describe('state shard split', () => {
  const r = node(synthetic);

  test('every row lands in exactly one file with its values, suppression reason and extras intact', () => {
    expect(r.sameRows).toBe(true);
    expect(r.counts.reduce((a: number, b: number) => a + b, 0)).toBe(40);
  });

  test('core keeps the unassigned domains; parts are named 31.<key>, keep gid 31 and level state; empty parts are omitted', () => {
    expect(r.ids).toEqual(['31', '31.health', '31.econ']);
    expect(r.keys).toEqual([null, 'health', 'econ']);
    expect(r.gids).toEqual(['31', '31', '31']);
    expect(r.levels).toEqual(['state', 'state', 'state']);
    expect(r.domainsInCore.sort()).toEqual(['education', null].sort());
  });

  test('lookup tables are pruned to what each file uses', () => {
    expect(r.indSizes).toEqual([2, 1, 1]);
  });

  test('state-parts.json lists each part with the domains the client filters on', () => {
    expect(r.manifest).toEqual({ v: 1, core: '31', parts: [
      { key: 'health', file: 'state/31.health.json', domains: ['health'], rows: 10, gzKB: 3 },
      { key: 'econ', file: 'state/31.econ.json', domains: ['economics', 'workforce'], rows: 10, gzKB: 4 },
    ] });
  });

  test('a domain assigned to two parts or a bad key is rejected', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-'));
    const bad1 = path.join(dir, 'a.json'); fs.writeFileSync(bad1, JSON.stringify({ parts: [{ key: 'a', domains: ['health'] }, { key: 'b', domains: ['health'] }] }));
    const bad2 = path.join(dir, 'b.json'); fs.writeFileSync(bad2, JSON.stringify({ parts: [{ key: 'Bad Key', domains: ['health'] }] }));
    for (const f of [bad1, bad2]) {
      const res = spawnSync(process.execPath, ['--input-type=module', '-e', `import { loadStatePartsConfig } from '${LIB}'; try { loadStatePartsConfig(${JSON.stringify(f)}); console.log('ok'); } catch (e) { console.log('threw'); }`], { encoding: 'utf8' });
      expect(res.stdout.trim()).toBe('threw');
    }
    const none = spawnSync(process.execPath, ['--input-type=module', '-e', `import { loadStatePartsConfig } from '${LIB}'; console.log(String(loadStatePartsConfig(${JSON.stringify(path.join(dir, 'missing.json'))})));`], { encoding: 'utf8' });
    expect(none.stdout.trim()).toBe('null'); // no config = no split
  });
});

describe('state parts by indicator id inside a domain', () => {
  const script = `
import { splitStateShard } from '${LIB}';
const ind = [['dd.idea.x', 'a', 'health', 'rate', 0], ['cancer.y', 'b', 'health', 'rate', 0], ['econ.z', 'c', 'economics', 'rate', 0]];
const rows = []; for (let n = 0; n < 30; n++) rows.push([n % 3, 0, 2010 + (n % 4), n, 0, 0]);
const shard = { v: 1, level: 'state', id: '31', gid: '31', ind, src: [''], race: [['all', 'All']], meas: [''], why: [], rows };
const cfg = { parts: [{ key: 'health_dd', domains: ['health'], idRegex: '^dd[._]' }, { key: 'health', domains: ['health'] }] };
const outs = splitStateShard(shard, cfg);
console.log(JSON.stringify(outs.map((o) => [o.id, o.shard.rows.length, [...new Set(o.shard.ind.map((i) => i[0]))]])));
`;
  test('an idRegex part takes its ids out of the domain part; the rest of the domain keeps its part; nothing is lost', () => {
    const r = node(script);
    expect(r).toEqual([['31', 10, ['econ.z']], ['31.health_dd', 10, ['dd.idea.x']], ['31.health', 10, ['cancer.y']]]);
  });
});

describe('the served state shard (live files)', () => {
  const SH = path.join(ROOT, 'public', 'data', 'geo_shards');
  const manifestPath = path.join(SH, 'state-parts.json');
  const zlib = require('zlib');
  const gzKB = (f: string) => zlib.gzipSync(fs.readFileSync(f), { level: 6 }).length / 1024;

  test('the core and every part stay within the 400 KB gzipped budget', () => {
    const files = [path.join(SH, 'state', '31.json')];
    if (fs.existsSync(manifestPath)) for (const p of JSON.parse(fs.readFileSync(manifestPath, 'utf8')).parts) files.push(path.join(SH, p.file));
    for (const f of files) expect(gzKB(f)).toBeLessThanOrEqual(400);
  }, 60000);

  test('when a manifest exists, core + parts hold exactly the rows the index counts for the state', () => {
    if (!fs.existsSync(manifestPath)) return; // the split is not enabled: the core holds everything (budget test above judges its size)
    const idx = JSON.parse(fs.readFileSync(path.join(SH, 'index.json'), 'utf8'));
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const n = [path.join(SH, 'state', '31.json'), ...m.parts.map((p: any) => path.join(SH, p.file))].reduce((t, f) => t + JSON.parse(fs.readFileSync(f, 'utf8')).rows.length, 0);
    expect(n).toBe(idx.levels.state['31'].rows);
    expect(Object.keys(idx.levels.state)).toEqual(['31']); // parts are not geographies
  }, 60000);
});
