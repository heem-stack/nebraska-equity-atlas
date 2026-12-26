/**
 * The reliability audit reads split shards (core + parts) through readGeoShardRows (scripts/data-pull/wiring/lib/state-parts.mjs) and must audit
 * exactly the rows of the unsplit shard: Douglas (31055) is split here into core + parts and audited both ways.
 * Runs the .mjs modules in child node processes (jest is CommonJS); no timing assertions.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..');
const SHARDS = path.join(ROOT, 'public', 'data', 'geo_shards');
const AUDIT_DIR = path.join(ROOT, 'scripts', 'audits', 'reliability');
const STATE_PARTS = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs');

const DRIVER = `
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const [mode, ...a] = process.argv.slice(2);
if (mode === 'prep') {
  const [statePartsUrl, real, dst, out, loaderUrl, unsplitDir] = a;
  const { splitStateShard } = await import(statePartsUrl);
  const { loadMergedShard } = await import(loaderUrl); // the real shards may already be split by stat-datawriter: the unsplit reference is the merged real geography
  fs.mkdirSync(path.join(unsplitDir, 'county'), { recursive: true });
  for (const id of ['31055', '31001']) fs.writeFileSync(path.join(unsplitDir, 'county', id + '.json'), JSON.stringify(loadMergedShard(real, 'county', id)));
  const src = unsplitDir;
  const cfg = { parts: [{ key: 'economy', domains: ['economics', 'workforce', 'housing'] }, { key: 'health', domains: ['health', 'health_insurance', 'environmental_health'] }, { key: 'education', domains: ['education'] }] };
  fs.mkdirSync(path.join(dst, 'county'), { recursive: true });
  const base = JSON.parse(fs.readFileSync(path.join(src, 'county', '31055.json'), 'utf8'));
  const outs = splitStateShard(base, cfg);
  for (const o of outs) fs.writeFileSync(path.join(dst, 'county', o.key ? '31055.' + o.key + '.json' : '31055.json'), JSON.stringify(o.shard));
  fs.copyFileSync(path.join(src, 'county', '31001.json'), path.join(dst, 'county', '31001.json')); // not split: the manifest lists only 31055
  fs.writeFileSync(path.join(dst, 'county-parts.json'), JSON.stringify({ v: 1, parts: outs.filter((o) => o.key).map((o) => ({ key: o.key, ids: ['31055'], domains: cfg.parts.find((p) => p.key === o.key).domains })) }));
  fs.writeFileSync(out, JSON.stringify({ parts: outs.filter((o) => o.key).map((o) => ({ key: o.key, rows: o.shard.rows.length })), coreRows: outs[0].shard.rows.length, total: base.rows.length }));
} else if (mode === 'audit') {
  const [auditUrl, out] = a;
  const m = await import(auditUrl);
  const r = m.auditLevel('county', 0);
  delete r.perf;
  fs.writeFileSync(out, JSON.stringify(r));
} else if (mode === 'loader') {
  const [loaderUrl, root, level, out] = a;
  const L = await import(loaderUrl);
  const ids = L.listGeographies(root, level);
  const rows = Object.fromEntries(ids.slice(0, 5).map((id) => [id, L.loadMergedShard(root, level, id).rows.length]));
  fs.writeFileSync(out, JSON.stringify({ ids, rows }));
}
`;

const url = (p: string) => 'file:///' + p.replace(/\\/g, '/');
function run(driver: string, args: string[], env: Record<string, string> = {}) {
  execFileSync(process.execPath, [driver, ...args], { env: { ...process.env, ...env }, stdio: 'pipe', maxBuffer: 1 << 28 });
}

describe('reliability audit reads split shards through readGeoShardRows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-split-'));
  const driver = path.join(dir, 'driver.mjs');
  const unsplit = path.join(dir, 'unsplit'); const split = path.join(dir, 'split');
  let prep: { parts: { key: string; rows: number }[]; coreRows: number; total: number };
  let a: any; let b: any;

  beforeAll(() => {
    fs.writeFileSync(driver, DRIVER);
    run(driver, ['prep', url(STATE_PARTS), SHARDS, split, path.join(dir, 'prep.json'), url(path.join(AUDIT_DIR, 'shard-loader.mjs')), unsplit]);
    prep = JSON.parse(fs.readFileSync(path.join(dir, 'prep.json'), 'utf8'));
    const auditUrl = url(path.join(AUDIT_DIR, 'audit.mjs'));
    run(driver, ['audit', auditUrl, path.join(dir, 'a.json')], { RELIABILITY_SHARDS: unsplit, RELIABILITY_CACHE: path.join(dir, 'cache-a') });
    run(driver, ['audit', auditUrl, path.join(dir, 'b.json')], { RELIABILITY_SHARDS: split, RELIABILITY_CACHE: path.join(dir, 'cache-b') });
    a = JSON.parse(fs.readFileSync(path.join(dir, 'a.json'), 'utf8')); b = JSON.parse(fs.readFileSync(path.join(dir, 'b.json'), 'utf8'));
  }, 600000);

  afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  test('Douglas is really split into a core and at least two parts that together hold every row', () => {
    expect(prep.parts.length).toBeGreaterThanOrEqual(2);
    expect(prep.coreRows + prep.parts.reduce((n, p) => n + p.rows, 0)).toBe(prep.total);
    expect(prep.coreRows).toBeLessThan(prep.total);
  });

  test('audited row count of split Douglas equals the unsplit shard', () => {
    expect(b.rows).toBe(a.rows);
    expect(a.rows).toBeGreaterThan(prep.total); // 31055 + 31001
    const dougA = a.geos.find((g: any) => String(g.id) === '31055'); const dougB = b.geos.find((g: any) => String(g.id) === '31055');
    expect(dougB).toEqual(dougA);
  });

  test('part files are not geographies', () => {
    expect(b.geos.map((g: any) => String(g.id)).sort()).toEqual(['31001', '31055']);
    expect(b.geos.length).toBe(a.geos.length);
  });

  test('every ledger, status share, reason, population bucket and empty-group count is identical split vs unsplit', () => {
    const norm = (o: any) => ({ ...o, ledger: [...o.ledger].sort(), thin: [...o.thin].sort(), reasons: [...o.reasons].sort(), yearAgg: [...o.yearAgg].sort(), domAgg: [...o.domAgg].sort() });
    expect(norm(b)).toEqual(norm(a));
  });

  test('the loader reads one merged shard per geography for county, and only state 31 for state', () => {
    const loaderUrl = url(path.join(AUDIT_DIR, 'shard-loader.mjs'));
    run(driver, ['loader', loaderUrl, split, 'county', path.join(dir, 'l-split.json')]);
    run(driver, ['loader', loaderUrl, unsplit, 'county', path.join(dir, 'l-unsplit.json')]);
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'l-split.json'), 'utf8')); const u = JSON.parse(fs.readFileSync(path.join(dir, 'l-unsplit.json'), 'utf8'));
    expect(s.ids).toEqual(['31001', '31055']);
    expect(s.rows).toEqual(u.rows);
    run(driver, ['loader', loaderUrl, SHARDS, 'state', path.join(dir, 'l-state.json')]);
    const st = JSON.parse(fs.readFileSync(path.join(dir, 'l-state.json'), 'utf8'));
    expect(st.ids).toEqual(['31']);
    const manifest = path.join(SHARDS, 'state-parts.json');
    if (fs.existsSync(manifest)) { // the real state shard is already split: merged rows = core + every part
      const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      const n = [path.join(SHARDS, 'state', '31.json'), ...m.parts.map((p: { file: string }) => path.join(SHARDS, p.file))].reduce((t, f) => t + JSON.parse(fs.readFileSync(f, 'utf8')).rows.length, 0);
      expect(st.rows['31']).toBe(n);
    }
  });

  test('a real county-parts.json (once stat-datawriter writes it) keeps the audited row count equal to the sum of its files', () => {
    const manifest = path.join(SHARDS, 'county-parts.json');
    if (!fs.existsSync(manifest)) return; // not split yet: nothing to compare
    const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    const loaderUrl = url(path.join(AUDIT_DIR, 'shard-loader.mjs'));
    run(driver, ['loader', loaderUrl, SHARDS, 'county', path.join(dir, 'l-real.json')]);
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'l-real.json'), 'utf8'));
    expect(r.ids.some((id: string) => /\.[a-z_]+$/.test(id) && m.parts.some((p: { key: string }) => id.endsWith(`.${p.key}`)))).toBe(false);
    for (const id of Object.keys(r.rows)) {
      const files = [path.join(SHARDS, 'county', `${id}.json`), ...m.parts.filter((p: { ids?: string[] }) => !p.ids || p.ids.includes(id)).map((p: { key: string; file?: string }) => path.join(SHARDS, p.file ? p.file.replace('{id}', id) : `county/${id}.${p.key}.json`))];
      expect(r.rows[id]).toBe(files.reduce((t, f) => t + JSON.parse(fs.readFileSync(f, 'utf8')).rows.length, 0));
    }
  });
});
