/**
 * Wave 1D: the 2,536 false zeros in the ZIP-level provider establishment counts nea_prov_cbp_<naics>_establishments, 2010 and 2011 (10 series).
 * Root cause: the Census ZIP Code Business Patterns detail files for 2010 and 2011 publish 6-digit and 2-digit NAICS rows only, so the generator
 * (providers_ems/pull_zbp.py -> build_hist.py) found no 3- or 4-digit row and wrote 0 for every ZIP. Correct value = sum of the 6-digit rows under the code.
 * Evidence: the same sums reproduce the Census ZBP API (Wave 1C business checker origins, 2,536 of 2,536) and add up to the 2-digit total in every ZIP.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const KEY_FILE = 'fix-keys/cbp-zip-2010-2011-corrections.json';
const FILE = 'geo_indicators_providers_ems_cbp_zcta_2010_2017.json';
const PREFIX = ['621', '6211', '6212', '6213', '6214', '6215', '6216', '622', '623', '6231'];
const IDS = PREFIX.map((n) => `nea_prov_cbp_${n}_establishments`);
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

type KeyRow = [string, string, string, string, string, string, { value: number; quality_flag: string }];
const key = readJson(path.join(ROOT, 'scripts/data-quality', KEY_FILE)) as { rows: KeyRow[] };
const evidence = readJson(path.join(ROOT, 'scripts/audits/source-verify/manifest/evidence/cbp-zip-2010-2011-api-origins.json')) as { cells: [string, string, number, number][] };
const fixes = readJson(path.join(ROOT, 'scripts/data-quality/fixes.json')) as { rules: any[] };
const lock = readJson(path.join(ROOT, 'scripts/data-quality/fixes.lock.json')) as { files: Record<string, { rulesHash: string }> };

describe('wave1d: ZIP CBP prefix counts 2010-2011', () => {
  test('the key file covers 10 series x 2 years x every ZCTA of the file, all-race, flagged as 6-digit sums', () => {
    const per = new Map<string, number>();
    for (const [id, lv, gid, race, yr, meas, set] of key.rows) {
      expect(IDS).toContain(id); expect(lv).toBe('zcta'); expect(gid).toMatch(/^6[89]\d{3}$/); expect(race).toBe('all'); expect(['2010', '2011']).toContain(yr); expect(meas).toBe('');
      expect(Number.isInteger(set.value) && set.value >= 0).toBe(true); expect(set.quality_flag).toBe('zbp_6digit_sum');
      per.set(`${id}|${yr}`, (per.get(`${id}|${yr}`) ?? 0) + 1);
    }
    expect(per.size).toBe(20);
    expect(new Set(Array.from(per.values())).size).toBe(1);       // the same ZCTA count in every series-year
    expect(Array.from(per.values())[0]).toBe(611);
    expect(key.rows.length).toBe(12_220);
  });

  test('every one of the 2,536 cells that the Census API (Wave 1C checker) shows as non-zero carries exactly that origin value; every other cell is a true zero', () => {
    expect(evidence.cells.length).toBe(2_536);
    const val = new Map(key.rows.map((r) => [`${r[0]}|${r[2]}|${r[4]}`, r[6].value]));
    for (const [id, gid, yr, origin] of evidence.cells) expect(val.get(`${id}|${gid}|${yr}`)).toBe(origin);
    const ev = new Set(evidence.cells.map(([id, gid, yr]) => `${id}|${gid}|${yr}`));
    const nonZeroOutside = key.rows.filter((r) => !ev.has(`${r[0]}|${r[2]}|${r[4]}`) && r[6].value !== 0);
    expect(nonZeroOutside).toEqual([]);
  });

  test('10 fix rules (apply_corrections, one per series) point at the key file with expected_rows = 2 x 611; the lock lists the file with a rulesHash', () => {
    const rules = fixes.rules.filter((r) => r.correctionsFile === KEY_FILE);
    expect(rules.map((r) => r.indicator_id).sort()).toEqual([...IDS].sort());
    for (const r of rules) {
      expect(r.action).toBe('apply_corrections'); expect(r.file).toBe(FILE); expect(r.expected_rows).toBe(1_222);
      expect(r.reason).toMatch(/6-digit/); expect(r.evidence).toMatch(/zbp1[01]detail|Census/);
    }
    expect(lock.files[FILE].rulesHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('the served file carries the corrected values and the flag (the 2,536 false zeros are gone; 2012+ rows untouched)', () => {
    const d = readJson(path.join(ROOT, 'public/data', FILE));
    const rows: any[] = Array.isArray(d) ? d : d.rows ?? d.data;
    const served = new Map(rows.filter((r) => IDS.includes(r.indicator_id) && (r.year === 2010 || r.year === 2011)).map((r) => [`${r.indicator_id}|${r.geography_id}|${r.year}`, r]));
    expect(served.size).toBe(12_220);
    for (const [id, , gid, , yr, , set] of key.rows) { const r = served.get(`${id}|${gid}|${yr}`)!; expect(r.value).toBe(set.value); expect(r.quality_flag).toBe('zbp_6digit_sum'); expect(r.suppressed).toBe(false); }
    expect(rows.filter((r) => r.year === 2012 && r.quality_flag === 'zbp_6digit_sum').length).toBe(0);
  });

  test('the registry definition of each of the 10 series says how the 2010 and 2011 counts are formed', () => {
    const o = readJson(path.join(ROOT, 'scripts/data-quality/registry-overrides.json'));
    const reg = readJson(path.join(ROOT, 'public/data/indicator_registry.json'));
    const ind = reg.indicators ?? reg;
    for (const id of IDS) {
      expect(JSON.stringify(o.definitionAppend.ids[id])).toMatch(/2010 and 2011.*6-digit/);
      expect(JSON.stringify(ind[id])).toMatch(/2010 and 2011.*6-digit/);
    }
  });
});
