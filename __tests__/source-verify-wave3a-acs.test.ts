/**
 * Wave 3A: ACS specs declared in scripts/audits/census-verify/config/wave3a-acs.json (no new backend, no engine change).
 *   - the config file itself (valid, every spec complete, windows of one series never overlap, the 2010-2014 walked-to-work window is disjoint from the
 *     2015-2024 window of recovered-legacy.json, series that only PUMS microdata can answer have NO spec);
 *   - each declared formula resolved against a fake origin (offline cache in a temp folder, no network, no key): a right value is explained, a PLANTED wrong
 *     value is a MISMATCH; a vintage outside the windows has no origin rule (never silently verified).
 * Style of __tests__/source-verify-acs-engine.test.ts.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const CFG_DIR = path.join(ROOT, 'scripts', 'audits', 'census-verify', 'config');
const u = (...p: string[]) => 'file:///' + path.join(SV, ...p).replace(/\\/g, '/');
const readCfg = (f: string): any[] => { const j = JSON.parse(fs.readFileSync(path.join(CFG_DIR, f), 'utf8')); return Array.isArray(j) ? j : j.specs; };
const W3A = readCfg('wave3a-acs.json');
const specsOf = (id: string) => W3A.filter((s) => s.id === id);

/** a series' spec from the config file, re-targeted to the state level and one vintage so the fixture (state-level) can answer it */
const at = (s: any, year: number) => ({ ...s, levels: ['state'], years: [year, year] });

const harness = () => `
import fs from 'node:fs'; import path from 'node:path';
import { requestKey, cachePath, setOffline } from ${JSON.stringify(u('lib', 'cache.mjs'))};
import * as A from ${JSON.stringify(u('lib', 'backends', 'acs.mjs'))};
setOffline(true);
const API = 'https://api.census.gov/data';
const put = (year, url, body) => { const f = cachePath('census', year, requestKey('census', url)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ status: 'ok', http: 200, fetched_at: '2026-01-01T00:00:00Z', vintage: String(year), body })); };
const pad = (n) => String(n).padStart(3, '0');
const labels = (year, table, lines) => put(year, API + '/' + year + '/acs/acs5/groups/' + table + '.json', { variables: Object.fromEntries(Object.entries(lines).map(([n, l]) => [table + '_' + pad(n) + 'E', { label: 'Estimate!!' + l }])) });
const group = (year, table, est) => { const ns = Object.keys(est); put(year, API + '/' + year + '/acs/acs5?get=NAME,group(' + table + ')&for=state:31', [['NAME', ...ns.flatMap((n) => [table + '_' + pad(n) + 'E', table + '_' + pad(n) + 'M']), 'state'], ['Nebraska', ...ns.flatMap((n) => [String(est[n]), '1']), '31']]); };
// a race-iterated table: labels + a group() for every letter A..I (per-letter estimates, default for the letters not named) and the all-race base table
const iter = (year, table, lab, perLetter, def, base) => { for (const L of 'ABCDEFGHI') { labels(year, table + L, lab); group(year, table + L, perLetter[L] ?? def); } labels(year, table, lab); group(year, table, base ?? def); };
const out = [];
const rec = { noteOrigin() {}, unverifiableCell: (c) => out.push({ id: c.id, race: c.served.race, status: 'UNVERIFIABLE', reason: c.reason, value: c.served.value }), cell: (c) => out.push({ id: c.id, race: c.race, status: c.res.status, value: c.served.value }) };
const row = ([value, race]) => ({ gid: '31', race, value, s: 0, why: null, moe: null });
const run = async (year, id, specs, rows, decimals = 1) => { A.clearMem(); await A.verifyLevelYear({ level: 'state', year, served: new Map([[id, rows.map(row)]]), specIdx: new Map([[id, specs]]), meta: new Map([[id, { decimals }]]), rec }); };
`;

function engine(cacheDir: string, code: string): any[] {
  const o = execFileSync(process.execPath, ['--input-type=module', '-e', `${harness()}\n${code}\nconsole.log(JSON.stringify(out));`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_CACHE: cacheDir, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(o.trim().split('\n').pop() as string);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sv-w3a-'));
/** statuses sorted: the engine walks table by table, so the order of the rows of one run is not the order served */
const st = (r: any[]) => r.map((x) => `${x.race}:${x.status}${x.reason ? ':' + x.reason : ''}`).sort();

describe('wave3a-acs.json: the declared specs', () => {
  test('valid JSON, every spec complete, one series never has two specs that claim the same vintage of the same table and race', () => {
    expect(W3A.length).toBeGreaterThan(20);
    for (const s of W3A) {
      expect(typeof s.id).toBe('string'); expect(typeof s.table).toBe('string'); expect(['rate', 'count', 'median']).toContain(s.kind);
      if (s.kind === 'rate') { expect(Array.isArray(s.num) && s.num.length > 0).toBe(true); expect(Array.isArray(s.den)).toBe(true); }
      if (s.years) expect(s.years[0]).toBeLessThanOrEqual(s.years[1]);
    }
    const seen = new Map<string, any[]>();
    for (const s of W3A) { const k = `${s.id}|${s.raceGroup || ''}|${s.mode === 'iter' ? 'iter' : 'all'}`; seen.set(k, [...(seen.get(k) || []), s]); }
    for (const list of Array.from(seen.values())) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const overlap = !a.years || !b.years || (a.years[0] <= b.years[1] && b.years[0] <= a.years[1]);
      expect(overlap && a.table === b.table && JSON.stringify(a.levels) === JSON.stringify(b.levels)).toBe(false);
    }
  });

  test('walked to work 2010-2014 is the same lines as the 2015-2024 specs of recovered-legacy.json and the two windows are disjoint', () => {
    const old = readCfg('recovered-legacy.json').filter((s) => s.id === 'acs_commute_share_walked');
    const nw = specsOf('acs_commute_share_walked');
    expect(nw.map((s) => s.table).sort()).toEqual(['B08105', 'B08301']);
    for (const s of nw) {
      expect(s.years).toEqual([2010, 2014]);
      const o = old.find((x) => x.table === s.table);
      expect(o).toBeTruthy(); expect(o.years).toEqual([2015, 2024]);
      expect([s.mode, s.kind, s.num, s.den]).toEqual([o.mode, o.kind, o.num, o.den]);
      expect(s.levels).toEqual(o.levels);
    }
  });

  test('series that only PUMS microdata can answer (no ACS race tables exist for them) carry NO spec here: nothing is guessed', () => {
    const pums = [/^acs5_b18102_/, /^acs5_b18103_/, /^acs5_b18104_/, /^acs5_b18105_/, /^acs5_b18106_/, /^acs5_b18107_/, /^acs5_c18120_/, /^acs5_c18130_/, /^acs5_b18135_/, /^acs5_b27002_/, /^acs5_b27003_/, /^acs5_c27007_/,
      /^acs5_b25044_/, /^acs5_b25040_/, /^acs5_b19057_/, /^acs5_b08303_/, /^nea_sj_acs_pct_(deep|elder)_poverty$/];
    for (const s of W3A) expect(pums.some((rx) => rx.test(s.id))).toBe(false);
  });

  test('series whose rows carry several measures under one id (the engine keys specs by id only) have no spec: they would be compared with the wrong formula', () => {
    const multi = ['acs5_2023_b25024_units_in_structure', 'nea_disability_pct_acs_2024', 'nea_economics_snap_takeup'];
    for (const s of W3A) expect(multi).not.toContain(s.id);
  });

  test('every B03002 / B02001 race partition spec reads one race line of the base table over line 1', () => {
    for (const id of ['DEM001', 'acs_racial_composition_zcta', 'population.race_share_2023']) {
      const l = specsOf(id);
      expect(l.length).toBeGreaterThanOrEqual(7);
      for (const s of l) { expect(s.raceGroup).toBeTruthy(); expect(s.mode).toBe('all'); expect(s.den).toEqual([1]); expect(s.num).toHaveLength(1); }
      expect(new Set(l.map((s) => s.raceGroup)).size).toBe(l.length);
    }
  });
});

describe('wave3a-acs.json: walked to work (B08105A-I by race, B08301 all-race), 2010-2014', () => {
  const [sIter, sAll] = ['B08105', 'B08301'].map((t) => at(specsOf('acs_commute_share_walked').find((s) => s.table === t), 2012));
  const LAB = { 1: 'Total:', 2: 'Total:!!Car, truck, or van -- drove alone', 5: 'Total:!!Walked' };
  const LABALL = { 1: 'Total:', 19: 'Total:!!Walked' };

  test('all-race row from B08301 line 19, race rows from B08105<L> line 5; a planted value is a MISMATCH; 2016 is outside the window (no rule)', () => {
    const dir = tmp();
    const r = engine(dir, `iter(2012, 'B08105', ${JSON.stringify(LAB)}, { B: { 1: 400, 2: 300, 5: 20 } }, { 1: 100, 2: 80, 5: 5 }, { 1: 1000, 2: 800, 5: 30 });
labels(2012, 'B08301', ${JSON.stringify(LABALL)}); group(2012, 'B08301', { 1: 1000, 19: 30 });
const specs = [${JSON.stringify(sIter)}, ${JSON.stringify(sAll)}];
await run(2012, 'acs_commute_share_walked', specs, [[3, 'all'], [5, 'black'], [9.9, 'black'], [3.5, 'all']]);
await run(2016, 'acs_commute_share_walked', specs, [[3, 'all']]);`);
    expect(st(r)).toEqual(['all:TRANSFORM_EXPLAINED', 'black:TRANSFORM_EXPLAINED', 'black:MISMATCH', 'all:MISMATCH', 'all:UNVERIFIABLE:no_origin_rule_for_cell'].sort());
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('wave3a-acs.json: race partition of a base table (DEM001: B03002 race line over total, a fraction)', () => {
  const specs = specsOf('DEM001').map((s) => at(s, 2023));
  test('white = line 3 / line 1, black = line 4 / line 1 (scale 1); a planted value is a MISMATCH', () => {
    const dir = tmp();
    const r = engine(dir, `const L = { 1: 'Total:', 3: 'Total:!!Not Hispanic or Latino:!!White alone', 4: 'Total:!!Not Hispanic or Latino:!!Black or African American alone', 12: 'Total:!!Hispanic or Latino:' };
labels(2023, 'B03002', L); group(2023, 'B03002', { 1: 1000, 3: 760, 4: 50, 12: 120 });
await run(2023, 'DEM001', ${JSON.stringify(specs)}, [[0.76, 'white'], [0.05, 'black'], [0.12, 'hispanic'], [0.09, 'black']], 2);`);
    expect(st(r)).toEqual(['white:TRANSFORM_EXPLAINED', 'black:TRANSFORM_EXPLAINED', 'hispanic:TRANSFORM_EXPLAINED', 'black:MISMATCH'].sort());
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('wave3a-acs.json: denominator from the all-race table (racial_composition: B01001<L>_001 over B01001_001)', () => {
  const spec = at(specsOf('racial_composition')[0], 2022);
  test('black = B01001B line 1 / B01001 line 1 x 100; a planted value is a MISMATCH', () => {
    const dir = tmp();
    const r = engine(dir, `const L = { 1: 'Total:', 2: 'Total:!!Male:' };
iter(2022, 'B01001', L, { B: { 1: 50, 2: 25 }, I: { 1: 120, 2: 60 } }, { 1: 10, 2: 5 }, { 1: 1000, 2: 500 });
await run(2022, 'racial_composition', [${JSON.stringify(spec)}], [[5, 'black'], [12, 'hispanic'], [7, 'black']]);`);
    expect(st(r)).toEqual(['black:TRANSFORM_EXPLAINED', 'hispanic:TRANSFORM_EXPLAINED', 'black:MISMATCH'].sort());
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('wave3a-acs.json: all-race row from a different published table (broadband: B28009<L> by race, B28002 for all)', () => {
  const spec = at(specsOf('acs5_2024.broadband_subscription')[0], 2024);
  test('race rows from B28009<L> line 4 / 1, the all-race row from B28002 line 4 / 1; a planted all-race value is a MISMATCH', () => {
    const dir = tmp();
    const r = engine(dir, `const L = { 1: 'Total:', 4: 'Total:!!Has a computer:!!With a broadband Internet subscription' };
iter(2024, 'B28009', L, { B: { 1: 200, 4: 180 } }, { 1: 100, 4: 50 }, { 1: 1000, 4: 900 });
labels(2024, 'B28002', { 1: 'Total:', 4: 'Total:!!With an Internet subscription:!!Broadband of any type' }); group(2024, 'B28002', { 1: 500, 4: 400 });
await run(2024, 'acs5_2024.broadband_subscription', [${JSON.stringify(spec)}], [[90, 'black'], [80, 'all'], [90, 'all']]);`);
    expect(st(r)).toEqual(['black:TRANSFORM_EXPLAINED', 'all:TRANSFORM_EXPLAINED', 'all:MISMATCH'].sort());
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
