/**
 * Wave 3B: NHTSA FARS backend (scripts/audits/source-verify/lib/backends/fars.mjs) and the re-label of the series that were filed under census-pep.
 * Offline fixtures only: a CSV text and a zip written to a temp folder stand in for the FARS national files; no network, no key, no download.
 * The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const url = (...p: string[]) => 'file:///' + path.join(SV, ...p).replace(/\\/g, '/');

function run(code: string, env: Record<string, string> = {}): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}
const PRE = `import * as F from ${JSON.stringify(url('lib', 'backends', 'fars.mjs'))};
import * as K from ${JSON.stringify(url('lib', 'backends', 'cdc-core.mjs'))};
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, reason: c.reason }), noteOrigin: () => {} };
const counties = new Set(['31055', '31109', '31001']);
const CSV = 'STATE,ST_CASE,COUNTY,COUNTYNAME,YEAR,FATALS,RUR_URBNAME\\n31,310001,55,DOUGLAS (55),2022,1,Urban\\n31,310002,55,DOUGLAS (55),2022,2,Urban\\n31,310003,109,LANCASTER (109),2022,1,Urban\\n19,190001,1,X,2022,9,Rural\\n31,310004,0,UNKNOWN,2022,1,Rural\\n';`;

describe('FARS: accident.csv rules of the generator', () => {
  test('only STATE 31 rows are read; a county without a crash is 0; an unknown county is counted, never served', () => {
    const r = run(`${PRE}
      const rows = F.parseAccidentCsv(CSV);
      const idx = F.buildFarsIndex(new Map([['fars|2022', rows]]), counties);
      const c = idx.get(F.COUNT_ID);
      console.log(JSON.stringify({ n: rows.length, state: c.get('state|31|2022|all').n, douglas: c.get('county|31055|2022|all').n, lanc: c.get('county|31109|2022|all').n, zero: c.get('county|31001|2022|all').n, skipped: idx.skipped }))`);
    expect(r.n).toBe(4);
    expect(r).toMatchObject({ state: 4, douglas: 3, lanc: 1, zero: 0 });
    expect(r.skipped).toEqual({ '2022_county_0': 1 });
  });

  test('planted error: a count off by one is a MISMATCH; a rate is checked against the served denominator; a rate row without a denominator is never faked', () => {
    const r = run(`${PRE}
      const idx = F.buildFarsIndex(new Map([['fars|2022', F.parseAccidentCsv(CSV)]]), counties);
      const look = F.farsLookup(idx, new Map([['fars|2022', 'ok']]));
      const sv = (gid, value, ex = null) => ({ gid, race: 'all', meas: '', value, s: 0, why: null, moe: null, src: 'x.json', ex });
      const cases = [[F.COUNT_ID, 'county', sv('31055', 3)], [F.COUNT_ID, 'county', sv('31055', 4)], [F.COUNT_ID, 'county', sv('31001', 0)], [F.COUNT_ID, 'state', sv('31', 3)],
        [F.RATE_ID, 'county', sv('31055', 3 / 600000 * 1e5, { numerator: 3, denominator: 600000 })], [F.RATE_ID, 'county', sv('31055', 3.5, { numerator: 3, denominator: 600000 })], [F.RATE_ID, 'county', sv('31055', 0.5, null)]];
      for (const [id, level, row] of cases) K.verifyIndexed({ served: [{ id, level, year: '2022', rows: [row] }], lookup: look, rec, meta: new Map([[id, { decimals: id === F.RATE_ID ? 1 : 0 }]]), backend: 'fars' });
      console.log(JSON.stringify({ s: out.map((o) => [o.status, o.sub]), unv }))`);
    expect(r.s.map((x: any) => x[0])).toEqual(['MATCH', 'MISMATCH', 'MATCH', 'MISMATCH', 'TRANSFORM_EXPLAINED', 'MISMATCH']);
    expect(r.unv.map((u: any) => u.reason)).toEqual(['bulk_file_not_api']);
  });

  test('a year whose zip is absent reports bulk_file_not_api (never a download); a year outside 2010-2024 has no rule', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fars-none-'));
    const r = run(`${PRE}
      const it = (await F.fetchFarsItem({ dataset: F.FARS_ZIP(2022), year: 2022 }, rec));
      const idx = F.buildFarsIndex(new Map(), counties);
      const look = F.farsLookup(idx, new Map([['fars|2022', it.status]]));
      console.log(JSON.stringify({ it, a: look(F.COUNT_ID, 'county', '2022', { gid: '31055', race: 'all' }), b: look(F.COUNT_ID, 'county', '2009', { gid: '31055', race: 'all' }), url: F.FARS_URL(2022) }))`, { FARS_FILES_DIR: dir });
    expect(r.it).toEqual({ status: 'nofile', rows: [], requests: 0 });
    expect(r.a).toEqual({ unverifiable: 'bulk_file_not_api' });
    expect(r.b).toBeNull();
    expect(r.url).toBe('https://static.nhtsa.gov/nhtsa/downloads/FARS/2022/National/FARS2022NationalCSV.zip');
  });

  test('the zip reader finds accident.csv inside a national zip placed in FARS_FILES_DIR', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fars-zip-'));
    const r = run(`${PRE}
      import fs from 'node:fs'; import path from 'node:path'; import { zipSync, strToU8 } from 'fflate';
      fs.writeFileSync(path.join(process.env.FARS_FILES_DIR, F.FARS_ZIP(2022)), zipSync({ 'FARS2022NationalCSV/accident.csv': strToU8(CSV), 'FARS2022NationalCSV/person.csv': strToU8('A,B\\n1,2\\n') }));
      const it = await F.fetchFarsItem({ dataset: F.FARS_ZIP(2022), year: 2022 }, rec);
      const idx = F.buildFarsIndex(new Map([['fars|2022', it.rows]]), counties);
      console.log(JSON.stringify({ status: it.status, n: it.rows.length, douglas: idx.get(F.COUNT_ID).get('county|31055|2022|all').n }))`, { FARS_FILES_DIR: dir });
    expect(r).toEqual({ status: 'ok', n: 4, douglas: 3 });
  });
});

describe('FARS: claims and recipe', () => {
  test('ids are explicit, whatever system the manifest files them under; the recipe is a valid breadcrumb with no credential', () => {
    const r = run(`${PRE}
      import { classifySeries } from ${JSON.stringify(url('lib', 'recipe.mjs'))};
      const m = { [F.COUNT_ID]: { id: F.COUNT_ID, decimals: 0, origin: { system: 'census-pep' } }, [F.RATE_ID]: { id: F.RATE_ID, decimals: 1, origin: { system: 'nhtsa-fars' } }, nea_vital_pep_x: { id: 'nea_vital_pep_x', origin: { system: 'census-pep' } } };
      const w = F.recipeFor(F.RATE_ID, m[F.RATE_ID]);
      const e = { ...m[F.RATE_ID], origin: { ...m[F.RATE_ID].origin, recipe: w.recipe } };
      console.log(JSON.stringify({ ids: F.ids(m), cls: classifySeries(F.RATE_ID, e).status, tmpl: w.recipe.request.template, other: F.recipeFor('nea_vital_pep_x', m.nea_vital_pep_x) }))`);
    expect(r.ids).toEqual(['nea_vital_fars_traffic_fatalities', 'nea_vital_fars_traffic_fatality_rate']);
    expect(r.other).toBeNull();
    expect(r.tmpl).not.toMatch(/key=|token|apikey/i);
  });
});

describe('re-label: series filed under census-pep that are not PEP (origin-rules.json)', () => {
  const rules = JSON.parse(fs.readFileSync(path.join(SV, 'manifest', 'origin-rules.json'), 'utf8')).rules;
  const manifest = JSON.parse(fs.readFileSync(path.join(SV, 'manifest', 'source-manifest.json'), 'utf8')).entries;
  const rx = rules.map((r: any) => ({ ...r, re: new RegExp(r.source_rx, 'i') }));
  const hit = (e: any) => rx.find((r: any) => r.re.test(e.registry_source || '')) || rx.find((r: any) => r.re.test(e.id));

  test('the two new rules sit before the pep rule, anchored on the publisher phrase', () => {
    const ix = (id: string) => rules.findIndex((r: any) => r.id === id);
    expect(ix('nhtsa-fars')).toBeGreaterThan(-1);
    expect(ix('nhtsa-fars')).toBeLessThan(ix('pep'));
    expect(ix('fbi-cde-pep-denominator')).toBeLessThan(ix('pep'));
    expect(rules[ix('nhtsa-fars')].source_rx).toBe('^NHTSA Fatality Analysis Reporting System');
    expect(rules[ix('nhtsa-fars')].reason).toBe('bulk_file_not_api');
  });

  test('exactly 33 census-pep series change: 2 FARS to nhtsa-fars, 31 FBI to fbi-cde; no other series is caught by the FARS rule', () => {
    // After the manifest is regenerated these series are already filed under their new system, so "was census-pep" is read from the pep rule: the series the pep rule would have caught but a rule above it now takes
    const pepRule = rx.find((r: any) => r.id === 'pep');
    const wouldBePep = (e: any) => pepRule.re.test(e.registry_source || '') || pepRule.re.test(e.id);
    const moved = Object.values(manifest as Record<string, any>).filter((e) => wouldBePep(e) && hit(e) && ['nhtsa-fars', 'fbi-cde-pep-denominator'].includes(hit(e).id));
    const fars = moved.filter((e) => hit(e).id === 'nhtsa-fars').map((e) => e.id).sort();
    const fbi = moved.filter((e) => hit(e).id === 'fbi-cde-pep-denominator').map((e) => e.id);
    expect(fars).toEqual(['nea_vital_fars_traffic_fatalities', 'nea_vital_fars_traffic_fatality_rate']);
    expect(fbi.length).toBe(31);
    expect(fbi.every((id) => id.startsWith('nea_cj_fbi_'))).toBe(true);
    const allFars = Object.values(manifest as Record<string, any>).filter((e) => hit(e)?.id === 'nhtsa-fars').map((e) => e.id).sort();
    expect(allFars).toEqual(fars);   // the County Health Rankings series that cite FARS in a longer source string stay with research-bulk-files
    expect(rules.find((r: any) => r.id === 'nhtsa-fars').system).toBe('nhtsa-fars');
    expect(rules.find((r: any) => r.id === 'fbi-cde-pep-denominator').system).toBe('fbi-cde');
  });
});
