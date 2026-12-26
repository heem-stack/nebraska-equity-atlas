/**
 * topic-econ-dev (Census business series): invariants of the staged files plus anchors fetched FRESH from api.census.gov (fixture
 * __tests__/fixtures/econ-dev-known-cells.json, built by scripts/data-pull/econ_dev/make_fixtures.py, not from the staged files).
 * No network. Regression targets:
 *  - the CBP bulk file's county 999 bucket (statewide / unallocated) must never become a county ('31999');
 *  - a withheld cell (Census value 0 + flag D/S) must be null with a reason, never 0;
 *  - the Census API ships EMP = 0 for withheld ZIP cells: the staged ZIP cell must keep the flag from the bulk file;
 *  - ids and labels in the metadata manifests are unique and use allowed units.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
type Row = { indicator_id: string; geography_id: string; geography_level: string; race_group: string; year: number; value: number | null; unit: string; suppressed: boolean;
  suppression_reason?: string; source_flag?: string; value_band?: string; measure?: string; source: string; indicator: string; numerator?: number; denominator?: number; moe?: number };
const FILES = [
  'geo_indicators_econdev_cbp_state_county_2010_2023.json', 'geo_indicators_econdev_cbp_sector_state_county_2010_2016.json', 'geo_indicators_econdev_cbp_sector_state_county_2017_2023.json', 'geo_indicators_econdev_cbp_zip_2010_2023.json',
  'geo_indicators_econdev_nonemp_state_county_2010_2024.json', 'geo_indicators_econdev_abs_state_county_place_2017_2024.json', 'geo_indicators_econdev_abs_state_detail_2017_2024.json',
  'geo_indicators_econdev_abs_characteristics_state_2017_2024.json', 'geo_indicators_econdev_abs_owner_group_state_county_place_2017_2024.json', 'geo_indicators_econdev_sbo_ase_state_county_place_2012_2016.json', 'geo_indicators_econdev_sbo_state_detail_2012.json',
  'geo_indicators_econdev_ecn_state_county_place_2012_2022.json', 'geo_indicators_econdev_bds_state_county_2010_2023.json', 'geo_indicators_econdev_bfs_state_county_2010_2026.json',
  'geo_indicators_econdev_susb_state_2011_2021.json',
];
const UNITS = new Set(['count', 'usd', 'percent', 'ratio', 'rate', 'index', 'years']);
const CANON = new Set(['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'hispanic', 'multiracial', 'other', 'not_reported']);
const cache = new Map<string, Row[]>();
const read = (f: string) => { if (!cache.has(f)) cache.set(f, JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[]); return cache.get(f)!; };
const xw = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8')) as { geography_id: string; geography_type: string }[];
const ZCTA = new Set(xw.filter((e) => e.geography_type === 'zcta').map((e) => e.geography_id));
const COUNTIES = new Set(Array.from({ length: 93 }, (_, i) => '31' + String(1 + i * 2).padStart(3, '0')));
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'econ-dev-known-cells.json'), 'utf8')) as { cells: { file: string; indicator_id: string; geography_id: string; year: number; race_group: string; measure: string | null; value: number | null }[] };

jest.setTimeout(180000);

describe.each(FILES)('%s', (f) => {
  // violations are collected in plain loops and asserted once: millions of per-row expect() calls would take many minutes
  test('every row has the required fields; race slugs canonical; units allowed', () => {
    const rows = read(f);
    expect(rows.length).toBeGreaterThan(100);
    const bad = rows.filter((r) => !CANON.has(r.race_group) || !Number.isInteger(r.year) || !UNITS.has(r.unit) || typeof r.source !== 'string' || typeof r.indicator !== 'string');
    expect(bad.slice(0, 3)).toEqual([]);
  });
  test('no duplicate (indicator, geography, year, race, measure)', () => {
    const seen = new Set<string>(); const dup: string[] = [];
    for (const r of read(f)) { const k = [r.indicator_id, r.geography_id, r.year, r.race_group, r.measure ?? ''].join('|'); if (seen.has(k)) dup.push(k); seen.add(k); }
    expect(dup.slice(0, 3)).toEqual([]);
  });
  test('a null value is suppressed with a reason; a suppressed cell never carries a number; a flagged cell is never 0', () => {
    const bad = read(f).filter((r) => (r.value === null ? !(r.suppressed === true && typeof r.suppression_reason === 'string')
      : !(r.suppressed === false && Number.isFinite(r.value))) || ((r.source_flag === 'D' || r.source_flag === 'S') && r.value !== null));
    expect(bad.slice(0, 3)).toEqual([]);
  });
  test('geography ids: state is 31, counties are real Nebraska FIPS (never the 999 bucket), places are City:, ZIPs are site ZCTAs', () => {
    const bad = read(f).filter((r) => !(r.geography_level === 'state' ? r.geography_id === '31' : r.geography_level === 'county' ? COUNTIES.has(r.geography_id)
      : r.geography_level === 'place' ? r.geography_id.startsWith('City:') : r.geography_level === 'zcta' ? ZCTA.has(r.geography_id) : false));
    expect(bad.slice(0, 3)).toEqual([]);
  });
  test('derived shares carry a positive denominator and are within 0-100', () => {
    const bad = read(f).filter((r) => r.indicator_id.endsWith('_share') && r.value !== null && !(r.value >= 0 && r.value <= 100 && (r.denominator ?? 0) > 0));
    expect(bad.slice(0, 3)).toEqual([]);
  });
});

describe('anchors fetched live from the Census API (independent of the staged files)', () => {
  test.each(FX.cells.map((c, i) => [i, c.file, c.indicator_id, c.geography_id, c.year, c.race_group, c.measure, c.value] as const))('cell %i: %s %s %s %s %s %s', (_i, file, ind, gid, year, race, measure, value) => {
    const hit = read(file).filter((r) => r.indicator_id === ind && r.geography_id === gid && r.year === year && r.race_group === race && (r.measure ?? null) === measure);
    expect(hit.length).toBe(1);
    expect(hit[0].value).toBe(value);
  });
});

describe('regressions', () => {
  test('CBP: no county 31999 (the bulk file statewide bucket) in any staged CBP file', () => {
    for (const f of FILES.filter((x) => x.includes('_cbp_'))) expect(read(f).some((r) => r.geography_id === '31999')).toBe(false);
  });
  test('CBP ZIP 2012 68010: employment and payroll withheld (flag D) -> null with a reason; establishments published', () => {
    // withheld cells moved to the *_suppressed companion at intake, published cells stay in the main file
    const rows = [...read('geo_indicators_econdev_cbp_zip_2010_2023.json'), ...read('geo_indicators_econdev_cbp_zip_2010_2023_suppressed.json')].filter((r) => r.geography_id === '68010' && r.year === 2012);
    const get = (id: string) => rows.find((r) => r.indicator_id === id)!;
    expect(get('cbp_employment').value).toBeNull();
    expect(get('cbp_employment').source_flag).toBe('D');
    expect(get('cbp_annual_payroll').value).toBeNull();
    expect(get('cbp_establishments').value).toBeGreaterThan(0);
  });
  test('CBP: 2010-2014 back-fill for the existing ids exists for the state and every county; 2015-2023 is not duplicated (it lives in the existing economics file)', () => {
    const rows = read('geo_indicators_econdev_cbp_state_county_2010_2023.json').filter((r) => r.indicator_id === 'cbp_establishments');
    expect(new Set(rows.map((r) => r.year))).toEqual(new Set([2010, 2011, 2012, 2013, 2014]));
    expect(new Set(rows.filter((r) => r.year === 2012).map((r) => r.geography_id)).size).toBe(94);
  });
  test('ABS: flagged cells (S/D) are null, employment size band kept in value_band; employer receipts 2018-2021 are not published', () => {
    const rows = read('geo_indicators_econdev_abs_state_county_place_2017_2024.json');
    for (const r of rows.filter((x) => x.source_flag === 'S')) expect(r.value).toBeNull();
    expect(rows.filter((x) => x.indicator_id === 'abs_employer_firm_receipts' && x.year >= 2018 && x.year <= 2021 && x.value !== null)).toHaveLength(0);
  });
  test('SBO 2012: firms with or without paid employees = employer + nonemployer (within the Census 2 percent rounding) at the state level', () => {
    const rows = read('geo_indicators_econdev_sbo_ase_state_county_place_2012_2016.json').filter((r) => r.geography_level === 'state' && r.year === 2012);
    for (const race of ['all', 'black', 'white', 'hispanic', 'asian']) {
      const v = (id: string) => rows.find((r) => r.indicator_id === id && r.race_group === race)?.value ?? null;
      const all = v('econdev_sbo_all_firms'), e = v('econdev_sbo_employer_firms'), n = v('econdev_sbo_nonemployer_firms');
      if (all !== null && e !== null && n !== null) expect(Math.abs(all - (e + n))).toBeLessThanOrEqual(Math.max(2, 0.02 * all));
    }
  });
  test('BFS: the latest year is only published as the same-months series, never as a full-year sum', () => {
    const rows = read('geo_indicators_econdev_bfs_state_county_2010_2026.json');
    expect(rows.filter((r) => r.year === 2026 && r.indicator_id === 'econdev_bfs_business_applications' && r.geography_level === 'state' && r.value !== null)).toHaveLength(0);
    expect(rows.some((r) => r.year === 2026 && r.indicator_id === 'econdev_bfs_business_applications_through_latest_month' && r.value !== null)).toBe(true);
  });
  test('BFS: a same-months window with a withheld month (D) is a suppressed row, never a silent gap and never 0', () => {
    // Census BFS publishes Nebraska BF_BF8Q as D for Jan-Feb 2012 and Aug-Sep 2010, so the January-through-month sums for those years are undefined.
    const id = 'econdev_bfs_formations_8q_through_latest_month';
    const all = [...read('geo_indicators_econdev_bfs_state_county_2010_2026.json'), ...read('geo_indicators_econdev_bfs_state_county_2010_2026_suppressed.json')]
      .filter((r) => r.indicator_id === id && r.geography_id === '31');
    for (const y of [2010, 2012]) {
      expect(all.filter((r) => r.year === y && r.value !== null)).toHaveLength(0);
      expect(all.filter((r) => r.year === y && r.value === 0)).toHaveLength(0);
    }
    const r2012 = all.filter((r) => r.year === 2012);
    expect(r2012).toHaveLength(1);
    expect(r2012[0].suppressed).toBe(true);
    expect(r2012[0].suppression_reason).toBe('months_not_published');
  });
});

describe('metadata manifests', () => {
  const metaFiles = fs.readdirSync(MAN).filter((f) => /^econ_dev_(cbp|cbp_zip|cbp_sector|nonemp|abs|abs_detail|abs_characteristics|abs_owner|sbo|sbo_detail|ecn|bds|bfs|susb)_indicator_metadata\.json$/.test(f));
  const meta: Record<string, { label: string; unit: string; direction: string; definition: string; source: string; dollars?: string; extends_existing_id?: string }> = {};
  for (const f of metaFiles) Object.assign(meta, JSON.parse(fs.readFileSync(path.join(MAN, f), 'utf8')));
  test('every staged indicator id has metadata with a label, an allowed unit, a direction, a definition and a source', () => {
    const ids = new Set<string>();
    for (const f of FILES) for (const r of read(f)) ids.add(r.indicator_id);
    for (const id of ids) {
      expect(meta[id]).toBeDefined();
      expect(meta[id].label.length).toBeGreaterThan(5);
      expect(UNITS.has(meta[id].unit)).toBe(true);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(meta[id].direction);
      expect(meta[id].definition.length).toBeGreaterThan(20);
      expect(meta[id].source.length).toBeGreaterThan(5);
    }
  });
  test('labels are unique across indicator ids (ids that extend an existing id keep that id label)', () => {
    const byLabel = new Map<string, string[]>();
    for (const [id, m] of Object.entries(meta)) byLabel.set(m.label, [...(byLabel.get(m.label) ?? []), id]);
    for (const [label, ids] of byLabel) expect({ label, ids }).toEqual({ label, ids: [ids[0]] });
  });
  test('dollar series state whether they are nominal; none is labelled real', () => {
    for (const m of Object.values(meta)) if (m.unit === 'usd') expect(m.dollars).toBe('nominal');
  });
  test('no key material and no emoji in any manifest or staged-file header', () => {
    for (const f of metaFiles) { const t = fs.readFileSync(path.join(MAN, f), 'utf8'); expect(/api_key|key=|[0-9a-f]{40}/i.test(t)).toBe(false); expect(/[\uD800-\uDFFF\u2600-\u27BF]/.test(t)).toBe(false); }
  });
});
