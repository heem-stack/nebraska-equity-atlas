/**
 * topic-econ-dev (place): invariants of the staged place-based econ-dev files (designations, CDFI/NMTC, FCC Form 477 availability, ACS broadband gaps).
 * No network: reads the staged public/data files, the provider manifest/metadata, and __tests__/fixtures/econ-dev-place-known-cells.json
 * (raw source values + staged values; every derived number is recomputed here with an independent TypeScript implementation of the rule).
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
const NOTES = process.env.ECON_DEV_NOTES ?? 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports';
type Row = { indicator_id: string; indicator: string; domain: string; geography_id: string; geography_name: string; geography_level: string; race_group: string; value: number | null; year: number;
  unit: string; source: string; numerator?: number | null; denominator?: number | null; moe?: number | null; suppressed: boolean; suppression_reason?: string | null; tract_boundaries?: string };
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
// stat-datawriter moves rows with no published value into a sibling `<file>_suppressed.json` (the manifest row_count and any lookup of a withheld cell cover both files).
const readSuppressed = (f: string) => { const p = path.join(DATA, f.replace(/\.json$/, '_suppressed.json')); return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')) as Row[]) : []; };
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'econ-dev-place-known-cells.json'), 'utf8'));
const FILES = fs.readdirSync(DATA).filter((f) => f.startsWith('geo_indicators_econdev_place_') && !f.endsWith('_suppressed.json')).sort();
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const xw = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')) as { geography_id: string; geography_type: string }[];
const COUNTIES = new Set(xw.filter((e) => e.geography_type === 'county').map((e) => e.geography_id));
const TRACTS = new Set(xw.filter((e) => e.geography_type === 'tract').map((e) => e.geography_id));
const ZCTAS = new Set(xw.filter((e) => e.geography_type === 'zcta').map((e) => e.geography_id));
const bridge = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')) as { city_id: string }[];
const CITIES = new Set(bridge.map((b) => b.city_id));
const meta = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_place_indicator_metadata.json'), 'utf8')) as Record<string, { label: string; unit: string; direction: string; domain: string; race_basis: string; definition: string; dollars: string }>;
const manifest = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_place.json'), 'utf8')) as { entries: { output_file: string; indicators: string[]; row_count: number }[] };
const UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'count', 'index', 'zscore', 'quintile', 'percentile', 'percent_change', 'rate', 'ratio', 'years']);

describe('staged files: shape, geography, no duplicates, suppression', () => {
  test('there are staged files', () => { expect(FILES.length).toBeGreaterThanOrEqual(8); });
  describe.each(FILES)('%s', (f) => {
    let rows: Row[] = [];
    beforeAll(() => { rows = read(f); });
    const bad = (pred: (r: Row) => boolean) => rows.filter(pred).slice(0, 5).map((r) => [r.indicator_id, r.geography_id, r.race_group, r.year, r.value]);
    test('required fields, canonical race, integer year, domain economics', () => {
      expect(rows.length).toBeGreaterThan(100);
      expect(bad((r) => !CANON.has(r.race_group) || !Number.isInteger(r.year) || r.domain !== 'economics' || typeof r.indicator !== 'string' || r.indicator.length <= 10 || typeof r.suppressed !== 'boolean')).toEqual([]);
    });
    test('geography ids resolve (state 31, county FIPS, crosswalk tract/ZCTA, bridge City: ids)', () => {
      const ok = (r: Row) => (r.geography_level === 'state' ? r.geography_id === '31' : r.geography_level === 'county' ? COUNTIES.has(r.geography_id) : r.geography_level === 'tract' ? TRACTS.has(r.geography_id)
        : r.geography_level === 'zcta' ? ZCTAS.has(r.geography_id) : r.geography_level === 'place' ? CITIES.has(r.geography_id) : false);
      expect(bad((r) => !ok(r))).toEqual([]);
    });
    test('no duplicate (indicator, level, geography, race, year)', () => {
      const seen = new Set<string>(); const dup: string[] = [];
      for (const r of rows) { const k = [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|'); if (seen.has(k)) dup.push(k); seen.add(k); }
      expect(dup.slice(0, 5)).toEqual([]);
    });
    test('a withheld cell is null with a reason and is never 0; a published cell has a finite value', () => {
      expect(bad((r) => (r.value === null ? !(r.suppressed === true && typeof r.suppression_reason === 'string') : !(r.suppressed === false && Number.isFinite(r.value))))).toEqual([]);
    });
    test('percent rows stay within 0-100 and equal 100 x numerator / denominator', () => {
      expect(bad((r) => r.unit === 'percent' && r.value !== null && (r.value < 0 || r.value > 100.0001
        || (r.numerator != null && !!r.denominator && Math.abs(r.value - (100 * r.numerator) / r.denominator) > 0.02)))).toEqual([]);
    });
    test('count rows are non-negative integers (dollars non-negative)', () => {
      expect(bad((r) => (r.unit === 'count' || r.unit === 'usd') && r.value !== null && (r.value < 0 || (r.unit === 'count' && !Number.isInteger(r.value))))).toEqual([]);
    });
  });
});

describe('manifest and indicator metadata', () => {
  test('manifest row counts equal the staged files (published rows + the _suppressed companion) and every indicator has metadata', () => {
    for (const e of manifest.entries) {
      const rows = read(e.output_file);
      const sup = readSuppressed(e.output_file);
      expect(sup.every((r) => r.value === null && r.suppressed === true)).toBe(true);
      expect(rows.length + sup.length).toBe(e.row_count);
      for (const id of e.indicators) expect(meta[id]).toBeDefined();
    }
    expect(manifest.entries.map((e) => e.output_file).sort()).toEqual(FILES);
  });
  test('units come from the standard, directions are valid, designations are neutral, labels are unique and not in the registry', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators as Record<string, { label: string }>;
    const regLabels = new Set(Object.entries(reg).filter(([id]) => !id.startsWith('econdev_') && !id.startsWith('fcc477_')).map(([, v]) => (v.label || '').trim().toLowerCase()));
    const seen = new Set<string>();
    for (const [id, m] of Object.entries(meta)) {
      expect(UNITS.has(m.unit)).toBe(true);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.domain).toBe('economics');
      expect(m.definition.length).toBeGreaterThan(20);
      const l = m.label.trim().toLowerCase();
      expect(seen.has(l)).toBe(false); seen.add(l);
      expect(regLabels.has(l)).toBe(false);
      if (/^econdev_(oz|qct|nmtc_lic|nmtc_hm|persistent_poverty|oz_eligible)_/.test(id)) expect(m.direction).toBe('neutral');
      if (id.startsWith('econdev_nmtc_qlici')) expect(m.dollars).toBe('nominal');
    }
  });
  test('broadband access measures are higher_better, lack-of-access measures lower_better', () => {
    expect(meta['fcc477_terrestrial_any_25_3'].direction).toBe('higher_better');
    expect(meta['econdev_acs5_b28002_fixed_broadband_pct'].direction).toBe('higher_better');
    expect(meta['econdev_acs5_b28005_seniors65_no_broadband_pct'].direction).toBe('lower_better');
  });
});

describe('designation counts (published totals)', () => {
  const rows = read('geo_indicators_econdev_place_designations_2018_2027.json');
  const flags = (id: string, year: number) => rows.filter((r) => r.indicator_id === id && r.year === year && r.geography_level === 'tract' && r.value === 1);
  test('Nebraska has 44 Opportunity Zone tracts (2018; the nation has 8,764) and 28 OZ 2.0 tracts (2027)', () => {
    expect(FX.designation_totals.oz_national_cdfi_shapefile).toBe(8764);
    expect(flags('econdev_oz_designated', 2018)).toHaveLength(44);
    expect(flags('econdev_oz_designated', 2027)).toHaveLength(28);
  });
  test('QCT list years 2024/2025/2027 carry 58/74/68 tracts and the 2026 list is not staged', () => {
    expect(flags('econdev_qct_designated', 2024)).toHaveLength(58);
    expect(flags('econdev_qct_designated', 2025)).toHaveLength(74);
    expect(flags('econdev_qct_designated', 2027)).toHaveLength(68);
    expect(rows.filter((r) => r.indicator_id.startsWith('econdev_qct_') && r.year === 2026)).toHaveLength(0);
  });
  test('NMTC LIC table: 553 tracts, 181 qualifying; persistent poverty 31; OZ 2.0 eligible 112', () => {
    const lic = rows.filter((r) => r.indicator_id === 'econdev_nmtc_lic_designated');
    expect(lic).toHaveLength(553);
    expect(lic.filter((r) => r.value === 1)).toHaveLength(181);
    expect(flags('econdev_persistent_poverty_designated', 2020)).toHaveLength(31);
    expect(flags('econdev_oz_eligible_designated', 2027)).toHaveLength(112);
  });
  test('county tract counts sum to the state count for every programme-year, and cover all 93 counties', () => {
    const groups = new Map<string, Row[]>();
    for (const r of rows.filter((x) => /_tract_count$/.test(x.indicator_id))) { const k = r.indicator_id + '|' + r.year; (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
    for (const [k, rs] of groups) {
      const county = rs.filter((r) => r.geography_level === 'county');
      const state = rs.find((r) => r.geography_level === 'state')!;
      expect(county).toHaveLength(93);
      expect(county.reduce((s, r) => s + (r.value as number), 0)).toBe(state.value);
      expect(k.length).toBeGreaterThan(0);
    }
  });
  test('designated-tract rows carry the tract vintage (OZ 2018 = 2010 tracts, everything else 2020) and the crosswalk flag', () => {
    const wrong = rows.filter((x) => x.geography_level === 'tract' && x.indicator_id.endsWith('_designated') && x.tract_boundaries !== (x.indicator_id === 'econdev_oz_designated' && x.year === 2018 ? '2010' : '2020'));
    expect(wrong).toHaveLength(0);
  });
});

describe('designation population cells recomputed from raw tract counts (fixture)', () => {
  for (const c of FX.designation_cases as any[]) {
    test(`${c.programme} ${c.year} county ${c.county}`, () => {
      expect(c.staged_count).toBe(c.designated_tracts.length);
      for (const s of ['all', 'black', 'white', 'hispanic']) {
        const inTracts = (c.designated_tracts as string[]).reduce((a, g) => a + c.tract_pop[g][s], 0);
        const total = (c.designated_tracts as string[]).reduce((a, g) => a + c.tract_pop[g].all, 0);
        expect(c.staged[`pop:${s}`]).toBe(inTracts);
        const den = c.county_pop[s];
        if (den > 0) expect(c.staged[`pop_share:${s}`]).toBeCloseTo(Math.round((100 * inTracts / den) * 1e4) / 1e4, 4);
        if (c.designated_tracts.length && total > 0) expect(c.staged[`pop_composition:${s}`]).toBeCloseTo(Math.round((100 * inTracts / total) * 1e4) / 1e4, 4);
        else expect(c.staged[`pop_composition:${s}`]).toBeNull();
      }
    });
  }
  test('Black basis is Black alone, any ethnicity (state 2020 PL P1_004N), not summed with Hispanic', () => {
    expect(FX.state_pop_2020.black).toBe(96535);
    expect(FX.state_pop_2020.black_nonhispanic).toBe(94405);
    expect(FX.state_pop_2020.black).toBeGreaterThan(FX.state_pop_2020.black_nonhispanic);
  });
});

describe('FCC Form 477 cells recomputed from raw Area Table rows (fixture)', () => {
  for (const c of FX.fcc_cells as any[]) {
    test(`${c.indicator_id} ${c.geography_id} ${c.year}`, () => {
      const sum = (k: string) => (c.raw_rows as any[]).reduce((a, r) => a + Math.round(Number(r[k])), 0);
      const total = sum('has_0') + sum('has_1') + sum('has_2') + sum('has_3more');
      const served = c.mode === 'any' ? total - sum('has_0') : sum('has_2') + sum('has_3more');
      expect(c.staged_denominator).toBe(total);
      expect(c.staged_numerator).toBe(served);
      if (total < 100) { expect(c.staged_value).toBeNull(); expect(c.suppressed).toBe(true); }
      else expect(c.staged_value).toBeCloseTo(100 * served / total, 3);
    });
  }
  test('the Form 477 series is advertised availability with no race detail (race = all only) and covers 2016-2021', () => {
    const rows = read('geo_indicators_econdev_place_fcc477_county_place_2016_2021.json');
    expect(new Set(rows.map((r) => r.race_group))).toEqual(new Set(['all']));
    expect([...new Set(rows.map((r) => r.year))].sort()).toEqual([2016, 2017, 2018, 2019, 2020, 2021]);
    const st = rows.filter((r) => r.geography_level === 'state' && r.indicator_id === 'fcc477_fixed_any_25_3');
    expect(st.filter((r) => r.year >= 2017).every((r) => r.value !== null && r.value > 99)).toBe(true);   // satellite advertised at 25/3 from Dec 2017: nominal coverage ~100%
    expect(st.find((r) => r.year === 2016)!.value!).toBeLessThan(95);                                     // 2016 release has no satellite tier: not comparable with 2017+
  });
});

describe('ACS broadband gap cells recomputed with the Census proportion formula (fixture)', () => {
  const prop = (n: number, nm: number, d: number, dm: number) => { const p = n / d; let rad = nm * nm - p * p * dm * dm; if (rad < 0) rad = nm * nm + p * p * dm * dm; return [100 * p, (100 * Math.sqrt(rad)) / d]; };
  for (const c of FX.acs_cells as any[]) {
    test(`${c.indicator_id} ${c.geography_id} ${c.race_group} ${c.year}`, () => {
      const cell = (k: number) => (c.raw_tables as any[]).reduce((a, t) => [a[0] + Number(t[String(k)][0]), a[1] + Number(t[String(k)][1]) ** 2], [0, 0]);
      const nSum = (c.num_cells as number[]).map(cell).reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0]);
      const dSum = (c.den_cells as number[]).map(cell).reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0]);
      const den = dSum[0];
      if (c.suppressed) { expect(c.staged_value).toBeNull(); expect(den < 100 || !Number.isFinite(den)).toBe(true); return; }
      const [v, m] = prop(nSum[0], Math.sqrt(nSum[1]), den, Math.sqrt(dSum[1]));
      expect(c.staged_value).toBeCloseTo(v, 2);
      expect(c.staged_moe).toBeCloseTo(m, 2);
      expect(c.staged_numerator).toBeCloseTo(nSum[0], 0);
      expect(c.staged_denominator).toBeCloseTo(den, 0);
    });
  }
  test('ACS 5-year series start in 2017 (no end-year 2012-2016 tables) and 1-year series skip 2020', () => {
    const sc = read('geo_indicators_econdev_place_acs_broadband_statecounty_2017_2024.json');
    expect(Math.min(...sc.map((r) => r.year))).toBe(2017);
    const one = read('geo_indicators_econdev_place_acs_broadband_acs1_2013_2024.json');
    const ys = new Set(one.map((r) => r.year));
    expect(ys.has(2013)).toBe(true); expect(ys.has(2020)).toBe(false);
  });
  test('B28009 race rows overlap (hispanic is any race); All is the sum of the alone tables A..G and is withheld whenever one of them has no estimate', () => {
    // Nebraska state ACS 1-year: B28009E (NHPI alone) returns no estimate in every year and B28009D (Asian alone) returns none in 2024 (verified in the cached Census API responses), so All cannot be summed
    // and is withheld (null, reason no_estimate) rather than summed over the available tables, which would silently undercount.
    const f = 'geo_indicators_econdev_place_acs_broadband_acs1_2013_2024.json';
    const st = [...read(f), ...readSuppressed(f)].filter((r) => r.indicator_id === 'econdev_acs1_b28009_persons_no_computer_pct' && r.geography_level === 'state');
    const years = [...new Set(st.map((r) => r.year))];
    expect(years).toHaveLength(11);   // 2013-2024 without 2020 (no 1-year release)
    for (const y of years) {
      const by = Object.fromEntries(st.filter((r) => r.year === y).map((r) => [r.race_group, r]));
      expect(by.all).toBeDefined();
      const alone = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial'];   // white = A..G partition member here only through All; H (non-Hispanic white) is published as white
      const allPublished = alone.every((k) => by[k] && by[k].value !== null);
      if (allPublished) expect(by.all.value).not.toBeNull();
      else { expect(by.all.value).toBeNull(); expect(by.all.suppressed).toBe(true); expect(by.all.suppression_reason).toBe('no_estimate'); expect(by.all.denominator ?? null).toBeNull(); }
      expect(by.nhpi.value).toBeNull();
    }
    const y24 = Object.fromEntries(st.filter((r) => r.year === 2024).map((r) => [r.race_group, r]));
    for (const k of ['white', 'black', 'aian', 'multiracial', 'other', 'hispanic']) { expect(y24[k].suppressed).toBe(false); expect(y24[k].denominator!).toBeGreaterThan(0); }
  });
});

describe('verification record and coverage ledger (outside the repo; skipped when absent)', () => {
  const vp = path.join(NOTES, 'econ-dev-place-verification.json');
  const lp = path.join(NOTES, 'coverage-ledger-econ-dev-place.csv');
  const maybe = fs.existsSync(vp) ? test : test.skip;
  maybe('every verification check is verified/consistent or its disagreements are explained; none is called verified without agreement', () => {
    const R = JSON.parse(fs.readFileSync(vp, 'utf8'));
    expect(R.seed).toBe(20261224);
    const fullAgreement = R.checks.filter((c: any) => c.n_compared && c.n_agree === c.n_compared);
    expect(fullAgreement.length).toBeGreaterThanOrEqual(15);
    for (const c of R.checks) {
      if (c.n_compared && c.n_agree < c.n_compared) { expect(typeof c.note).toBe('string'); expect(c.n_disagree).toBeLessThanOrEqual(5); }
      if (c.status && /^verified/.test(c.status)) expect(c.n_agree).toBe(c.n_compared);
    }
    const q = R.checks.find((c: any) => c.check === 'qct_poverty_rule_plausibility');
    expect(q.status).toMatch(/unverified/);
  });
  (fs.existsSync(lp) ? test : test.skip)('ledger lists the restricted sources with a reason and never marks them loaded', () => {
    const txt = fs.readFileSync(lp, 'utf8');
    for (const k of ['HUD QCT list 2010-2023', 'EDA economic-distress', 'FCC National Broadband Map', 'FCC Form 477 county data']) expect(txt).toContain(k);
    const restricted = txt.split('\n').filter((l) => /,restricted,/.test(l));
    expect(restricted.length).toBeGreaterThanOrEqual(5);
    for (const l of restricted) expect(l).not.toMatch(/,loaded,/);
  });
});
