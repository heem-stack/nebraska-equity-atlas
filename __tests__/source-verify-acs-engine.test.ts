/**
 * ACS backend extensions of the source-of-origin verifier (scripts/audits/source-verify/lib/backends/acs.mjs): path selectors with an exact line count, a denominator read
 * from another table, per-vintage resolved lines, and vintage-windowed specs of one series. A fake origin lives in a temp cache folder (offline mode, no network, no key);
 * every case plants a wrong served value next to a right one and proves the wrong one is flagged.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const u = (...p: string[]) => 'file:///' + path.join(SV, ...p).replace(/\\/g, '/');

const harness = (cacheDir: string) => `
import fs from 'node:fs'; import path from 'node:path';
import { requestKey, cachePath, setOffline } from ${JSON.stringify(u('lib', 'cache.mjs'))};
import * as A from ${JSON.stringify(u('lib', 'backends', 'acs.mjs'))};
setOffline(true);
const API = 'https://api.census.gov/data';
const put = (year, url, body) => { const f = cachePath('census', year, requestKey('census', url)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ status: 'ok', http: 200, fetched_at: '2026-01-01T00:00:00Z', vintage: String(year), body })); };
const labels = (year, table, lines) => put(year, API + '/' + year + '/acs/acs5/groups/' + table + '.json', { variables: Object.fromEntries(Object.entries(lines).map(([n, l]) => [table + '_' + String(n).padStart(3, '0') + 'E', { label: 'Estimate!!' + l }])) });
const group = (year, table, est) => { const ns = Object.keys(est); put(year, API + '/' + year + '/acs/acs5?get=NAME,group(' + table + ')&for=state:31', [['NAME', ...ns.flatMap((n) => [table + '_' + String(n).padStart(3, '0') + 'E', table + '_' + String(n).padStart(3, '0') + 'M']), 'state'], ['Nebraska', ...ns.flatMap((n) => [String(est[n]), '1']), '31']]); };
const out = [];
const rec = { noteOrigin() {}, unverifiableCell: (c) => out.push({ id: c.id, status: 'UNVERIFIABLE', reason: c.reason, value: c.served.value }), cell: (c) => out.push({ id: c.id, status: c.res.status, value: c.served.value, sub: c.res.sub }) };
const row = (value) => ({ gid: '31', race: 'all', value, s: 0, why: null, moe: null });
const run = async (year, id, specs, values) => { A.clearMem(); await A.verifyLevelYear({ level: 'state', year, served: new Map([[id, values.map(row)]]), specIdx: new Map([[id, specs]]), meta: new Map([[id, { decimals: 1 }]]), rec }); };
`;

function engine(cacheDir: string, code: string): any[] {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${harness(cacheDir)}\n${code}\nconsole.log(JSON.stringify(out));`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_CACHE: cacheDir, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sv-acs-'));
const LAB = { 1: 'Total:', 2: 'Total:!!Male:', 3: 'Total:!!Male:!!With thing', 4: 'Total:!!Female:', 5: 'Total:!!Female:!!With thing' };

describe('ACS backend: path selectors', () => {
  const spec = { id: 's_path', table: 'B99999', mode: 'all', kind: 'rate', survey: 'acs5', scale: 100,
    num: [{ path: ['^male$', '^with thing$'], n: 1 }, { path: ['^female$', '^with thing$'], n: 1 }], den: [{ path: ['^(male|female)$'], n: 2 }] };

  test('a share declared by label path is re-derived from the origin; a planted wrong value is a MISMATCH', () => {
    const dir = tmp();
    const r = engine(dir, `labels(2023, 'B99999', ${JSON.stringify(LAB)}); group(2023, 'B99999', { 1: 200, 2: 100, 3: 25, 4: 100, 5: 15 });
await run(2023, 's_path', [${JSON.stringify(spec)}], [20, 21.5]);`);
    expect(r.map((x) => x.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a layout where the selector matches a different number of lines than declared has no origin rule (the generator would skip that vintage)', () => {
    const dir = tmp();
    const r = engine(dir, `labels(2023, 'B99999', ${JSON.stringify({ ...LAB, 6: 'Total:!!Male:!!With thing' })}); group(2023, 'B99999', { 1: 200, 2: 100, 3: 25, 4: 100, 5: 15, 6: 5 });
await run(2023, 's_path', [${JSON.stringify(spec)}], [20]);`);
    expect(r[0]).toMatchObject({ status: 'UNVERIFIABLE', reason: 'no_origin_rule_for_cell' });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('ACS backend: denominator from another table', () => {
  const spec = { id: 's_den', table: 'B88888', mode: 'all', kind: 'rate', survey: 'acs5', scale: 100, num: [{ rx: '^Total$' }], den: [], denFrom: { table: 'B99999', items: [{ rx: '^Total$' }] } };
  test('share = numerator table total over the other table total; a planted value is flagged', () => {
    const dir = tmp();
    const r = engine(dir, `labels(2023, 'B88888', { 1: 'Total:' }); group(2023, 'B88888', { 1: 40 }); labels(2023, 'B99999', ${JSON.stringify(LAB)}); group(2023, 'B99999', { 1: 200, 2: 100, 3: 25, 4: 100, 5: 15 });
await run(2023, 's_den', [${JSON.stringify(spec)}], [20, 40]);`);
    expect(r.map((x) => x.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('ACS backend: lines resolved per vintage by the generator', () => {
  const spec = { id: 's_lines', table: 'B99999', mode: 'all', kind: 'rate', survey: 'acs5', scale: 100, linesByYear: { 2023: { num: [3, 5], den: [2, 4] } } };
  test('uses the recorded lines of the vintage; a vintage the generator skipped has no rule; a planted value is flagged', () => {
    const dir = tmp();
    const r = engine(dir, `for (const y of [2022, 2023]) { labels(y, 'B99999', ${JSON.stringify(LAB)}); group(y, 'B99999', { 1: 200, 2: 100, 3: 25, 4: 100, 5: 15 }); }
await run(2023, 's_lines', [${JSON.stringify(spec)}], [20, 19]); await run(2022, 's_lines', [${JSON.stringify(spec)}], [20]);`);
    expect(r.map((x) => x.status + (x.reason ? ':' + x.reason : ''))).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'UNVERIFIABLE:no_origin_rule_for_cell']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('ACS backend: one series, several specs by vintage window', () => {
  const a = { id: 's_win', table: 'B99999', mode: 'all', kind: 'rate', survey: 'acs5', scale: 100, years: [2020, 2022], num: [3], den: [2] };
  const b = { id: 's_win', table: 'B77777', mode: 'all', kind: 'rate', survey: 'acs5', scale: 100, years: [2023, 2025], num: [2], den: [1] };
  test('each vintage is checked against the spec whose window holds it (not always the first spec)', () => {
    const dir = tmp();
    const r = engine(dir, `labels(2023, 'B99999', ${JSON.stringify(LAB)}); group(2023, 'B99999', { 1: 200, 2: 100, 3: 25, 4: 100, 5: 15 });
labels(2023, 'B77777', { 1: 'Total:', 2: 'Total:!!Yes' }); group(2023, 'B77777', { 1: 80, 2: 20 });
await run(2023, 's_win', [${JSON.stringify(a)}, ${JSON.stringify(b)}], [25, 30]);`);
    expect(r.map((x) => x.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);   // 20 / 80 = 25 from the 2023+ spec; 30 is planted
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
