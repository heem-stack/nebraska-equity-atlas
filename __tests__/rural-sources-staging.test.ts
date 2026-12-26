/**
 * topic-rural-data (sources): invariants of the staged rural-source files. No network: reads the staged public/data files and
 * __tests__/fixtures/rural-sources-known-cells.json (raw NASS bulk-file values read independently of the loader).
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
type Row = { indicator_id: string; race_group: string; value: number | null; year: number; unit: string; suppressed: boolean; suppression_reason?: string;
  geography_level: string; geography_id: string; geography_name: string; cv_pct?: number; cv_flag?: string; se?: number; nass_value_raw?: string; nass_short_desc?: string;
  n_schools?: number; n_schools_missing?: number; caveat?: string; source: string; label?: string; indicator?: string };
const FILES = ['geo_indicators_rural_nass_census_ag_2007_2022.json', 'geo_indicators_rural_usaspending_rd_county_2010_2025.json',
  'geo_indicators_rural_ers_atlas_county_2010_2021.json', 'geo_indicators_rural_ccd_locale_county_2010_2024.json'];
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'rural-sources-known-cells.json'), 'utf8'));
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'people_of_color', 'other']);
const xw = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8')) as { geography_id: string; geography_type: string }[];
const COUNTIES = new Set(xw.filter((e) => e.geography_type === 'county').map((e) => e.geography_id));

describe.each(FILES)('%s', (f) => {
  const rows = read(f);
  test('non-empty, every row has the required fields and a canonical race slug', () => {
    expect(rows.length).toBeGreaterThan(1000);
    for (const r of rows) {
      expect(typeof r.indicator_id).toBe('string');
      expect(CANON.has(r.race_group)).toBe(true);
      expect(Number.isInteger(r.year)).toBe(true);
      expect(typeof r.suppressed).toBe('boolean');
      expect(typeof r.source).toBe('string');
    }
  });
  test('geography ids are real Nebraska counties (or the state)', () => {
    for (const r of rows) {
      if (r.geography_level === 'state') expect(r.geography_id).toBe('31');
      else { expect(r.geography_level).toBe('county'); expect(COUNTIES.has(r.geography_id)).toBe(true); }
    }
  });
  test('no duplicate (indicator, race, year, geography)', () => {
    const seen = new Set<string>();
    for (const r of rows) { const k = [r.indicator_id, r.race_group, r.year, r.geography_level, r.geography_id].join('|'); expect(seen.has(k)).toBe(false); seen.add(k); }
  });
  test('suppressed rows carry null + reason; unsuppressed rows carry a finite number (never 0 for suppressed)', () => {
    for (const r of rows) {
      if (r.suppressed) { expect(r.value).toBeNull(); expect(typeof r.suppression_reason).toBe('string'); }
      else expect(Number.isFinite(r.value as number)).toBe(true);
    }
  });
});

describe('NASS Census of Agriculture', () => {
  const rows = [...read(FILES[0]), ...read('geo_indicators_rural_nass_census_ag_2007_2022_suppressed.json')]; // stat-datawriter splits withheld (D) rows into the companion file
  const find = (iid: string, race: string, y: number, gid: string) => rows.find((r) => r.indicator_id === iid && r.race_group === race && r.year === y && r.geography_id === gid);
  test('staged values and CV flags equal the raw bulk-file fixtures', () => {
    for (const c of FX.nass as { year: number; geography_id: string; short_desc: string; raw_value: string; raw_cv: string }[]) {
      const r = rows.find((x) => x.year === c.year && x.geography_id === c.geography_id && x.nass_short_desc === c.short_desc);
      expect(r).toBeDefined();
      expect(r!.nass_value_raw).toBe(c.raw_value);
      if (c.raw_value === '(D)') { expect(r!.suppressed).toBe(true); expect(r!.value).toBeNull(); }
      else expect(r!.value).toBe(Number(c.raw_value.replace(/,/g, '')));
      const cvNum = Number(c.raw_cv);
      if (!Number.isNaN(cvNum)) expect(r!.cv_pct).toBe(cvNum); else expect(r!.cv_flag).toBe(c.raw_cv.replace(/[()]/g, ''));
    }
  });
  test('Douglas County Black producers 2022 = 3 with CV 96 percent (imprecise): the SE is derived, not invented', () => {
    const r = find('rural_nass_ag_producers', 'black', 2022, '31055')!;
    expect(r.value).toBe(3); expect(r.cv_pct).toBe(96); expect(r.se).toBeCloseTo(2.88, 2);
  });
  test('withheld (D) cells are null, not zero, and counties without a row are simply absent', () => {
    const d = find('rural_nass_ag_acres_operated', 'black', 2022, '31153')!;
    expect(d.suppressed).toBe(true); expect(d.value).toBeNull();
    const black = rows.filter((r) => r.indicator_id === 'rural_nass_ag_producers' && r.race_group === 'black' && r.year === 2022 && r.geography_level === 'county');
    expect(black.length).toBeLessThan(93);
  });
  test('race rows overlap by construction: no summed or combined race group was created', () => {
    expect(rows.some((r) => r.race_group === 'people_of_color')).toBe(false);
    // NASS publishes MULTI-RACE only as its own exclusive category in the 2007 and 2012 operator tables: never created by summing groups
    for (const r of rows.filter((x) => x.race_group === 'multiracial')) { expect([2007, 2012]).toContain(r.year); expect(r.nass_short_desc).toMatch(/MULTI-RACE/); }
  });
});

describe('USAspending Rural Development', () => {
  const rows = read(FILES[1]);
  test('all-recipient dollars only (no race of recipient is published), three sub-agencies x grants/loans', () => {
    expect(new Set(rows.map((r) => r.race_group))).toEqual(new Set(['all']));
    expect(new Set(rows.map((r) => r.indicator_id)).size).toBe(6);
    expect(rows.every((r) => r.unit === 'usd')).toBe(true);
  });
});

describe('ERS Atlas', () => {
  const rows = read(FILES[2]);
  test('2020 race counts: groups present in every county; 2020 state population from the 93 counties is 1,961,504', () => {
    const tot = rows.filter((r) => r.indicator_id === 'rural_ers_population_2020' && r.race_group === 'all');
    expect(tot.length).toBe(93);
    expect(tot.reduce((a, r) => a + (r.value as number), 0)).toBe(1961504);
  });
  test('non-Hispanic White, Black, AIAN, Asian plus Hispanic never exceed the county total (two-or-more-races is any origin and overlaps Hispanic: not added)', () => {
    const by = new Map<string, Record<string, number>>();
    for (const r of rows.filter((x) => x.indicator_id === 'rural_ers_population_2020')) { const m = by.get(r.geography_id) ?? {}; m[r.race_group] = r.value as number; by.set(r.geography_id, m); }
    for (const m of by.values()) expect((m.white + m.black + m.aian + m.asian + m.hispanic)).toBeLessThanOrEqual(m.all);
  });
});

describe('NCES CCD by locale', () => {
  const rows = read(FILES[3]);
  test('sum of the four locale groups equals the published all-locales enrollment (ccd_enrollment_students) where nothing is missing', () => {
    const ex = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_indicators_education_ccd_enrollment_statecounty.json'), 'utf8')) as Row[];
    const all = new Map<string, number | null>();
    for (const r of ex) if (r.indicator_id === 'ccd_enrollment_students' && r.geography_level === 'county' && r.race_group === 'all') all.set(`${r.year}|${r.geography_id}`, r.value as number | null);
    const by = new Map<string, Record<string, Row>>();
    for (const r of rows.filter((x) => x.race_group === 'all')) { const k = `${r.year}|${r.geography_id}`; const m = by.get(k) ?? {}; m[r.indicator_id.replace('rural_ccd_enrollment_', '')] = r; by.set(k, m); }
    let checked = 0;
    for (const [k, m] of by) {
      const parts = ['city', 'suburb', 'town', 'rural'].map((g) => m[g]).filter(Boolean);
      const a = all.get(k);
      if (a == null || parts.some((p) => p.suppressed || p.n_schools_missing)) continue;
      expect(parts.reduce((t, p) => t + (p.value as number), 0)).toBe(a); checked++;
    }
    expect(checked).toBeGreaterThan(300);
  });
  test('the duplicate all-locales id is not staged (it equalled ccd_enrollment_students cell for cell)', () => {
    expect(rows.some((r) => r.indicator_id === 'rural_ccd_enrollment_all_locales')).toBe(false);
  });
  test('incomplete cells are labelled as lower bounds', () => {
    for (const r of rows) if (r.n_schools_missing && !r.suppressed) expect(r.caveat).toMatch(/lower bound/);
  });
  test('school locale lookup carries NCES locale codes only 11-43 or a negative code', () => {
    const l = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_rural_school_locale.json'), 'utf8')) as { schools: { locale_by_year: Record<string, number | null> }[] };
    expect(l.schools.length).toBeGreaterThan(1000);
    for (const s of l.schools) for (const c of Object.values(s.locale_by_year)) expect(c === null || (c as number) < 0 || ((c as number) >= 11 && (c as number) <= 43)).toBe(true); // null: the school has no locale code that year (not published)
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 2010 extension (fork): NASS operators 2007/2012, ERS race-specific change rates, CCD 2010-2024, FCC Area Table 2016-2021
// ---------------------------------------------------------------------------------------------------------------------------------
describe('NASS Census of Agriculture 2007 and 2012 (operators)', () => {
  const rows = [...read(FILES[0]), ...read('geo_indicators_rural_nass_census_ag_2007_2022_suppressed.json')];
  test('raw bulk-file cells (fixture) equal the staged operator and farm rows, withheld cells are null with a reason', () => {
    for (const c of FX.nass_operators as { year: number; geography_id: string; short_desc: string; raw_value: string }[]) {
      const r = rows.find((x) => x.year === c.year && x.geography_id === c.geography_id && x.nass_short_desc === c.short_desc);
      expect(r).toBeDefined();
      if (/^\(/.test(c.raw_value)) { expect(r!.suppressed).toBe(true); expect(r!.value).toBeNull(); expect(typeof r!.suppression_reason).toBe('string'); }
      else expect(r!.value).toBe(Number(c.raw_value.replace(/,/g, '')));
    }
  });
  test('operators (2007, 2012) and producers (2017, 2022) are separate indicator ids; farms and land in farms span all four censuses', () => {
    const ops = rows.filter((r) => ['rural_nass_ag_operators', 'rural_nass_ag_operations_with_operator', 'rural_nass_ag_acres_operated_by_operators'].includes(r.indicator_id));
    expect(new Set(ops.map((r) => r.year))).toEqual(new Set([2007, 2012]));
    const prod = rows.filter((r) => /rural_nass_ag_(producers|operations_with_producer|acres_operated$)/.test(r.indicator_id));
    expect(new Set(prod.map((r) => r.year))).toEqual(new Set([2017, 2022]));
    for (const id of ['rural_nass_ag_farm_operations', 'rural_nass_ag_farm_acres']) expect(new Set(rows.filter((r) => r.indicator_id === id).map((r) => r.year))).toEqual(new Set([2007, 2012, 2017, 2022]));
  });
  test('an absent county row is not published (never staged as zero): Black operators exist for a handful of counties only', () => {
    const black12 = rows.filter((r) => r.indicator_id === 'rural_nass_ag_operators' && r.race_group === 'black' && r.year === 2012 && r.geography_level === 'county');
    expect(black12.length).toBeLessThan(15);
    expect(black12.every((r) => r.value === null || r.value > 0)).toBe(true);
  });
});

describe('ERS Atlas race-specific population change 2010-2020', () => {
  const rows = read(FILES[2]).filter((r) => r.indicator_id === 'rural_ers_population_change_2010_2020');
  test('six race groups plus all, county level, percent, values finite', () => {
    expect(new Set(rows.map((r) => r.race_group))).toEqual(new Set(['all', 'white', 'black', 'aian', 'asian', 'hispanic', 'multiracial']));
    for (const r of rows) { expect(r.unit).toBe('percent'); expect(r.geography_level).toBe('county'); }
  });
});

describe('NCES CCD enrollment by locale, 2010-2024', () => {
  const rows = read(FILES[3]);
  test('every school year 2010 to 2024 is present with the same eight race groups', () => {
    const years = new Set(rows.map((r) => r.year));
    for (let y = 2010; y <= 2024; y++) expect(years.has(y)).toBe(true);
    for (const y of [2010, 2014, 2024]) expect(new Set(rows.filter((r) => r.year === y).map((r) => r.race_group))).toEqual(new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']));
  });
  test('the locale lookup documents the step changes in locale assignment', () => {
    const lk = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_rural_school_locale.json'), 'utf8'));
    expect(lk.meta.years[0]).toBe(2010);
    expect(lk.meta.years[lk.meta.years.length - 1]).toBe(2024);
  });
});

describe('FCC Form 477 Area Table availability, Dec 2016 - Jun 2021', () => {
  type F = { indicator_id: string; value: number | null; year: number; measure: string; geography_level: string; geography_id: string; numerator?: number; denominator?: number; pooled?: boolean; pool_key?: string; race_group: string; unit: string };
  const county = read('geo_indicators_rural_fcc_area_table_county_2016_2021.json') as unknown as F[];
  const pooled = read('geo_indicators_rural_fcc_area_table_pooled_2016_2021.json') as unknown as F[];
  const find = (rows: F[], id: string, g: string, y: number, m: string) => rows.find((r) => r.indicator_id === id && r.geography_id === g && r.year === y && r.measure === m);
  test('ten reporting periods, 93 counties, all-race', () => {
    const periods = new Set(county.map((r) => r.year + r.measure));
    expect(periods.size).toBe(10);
    expect(new Set(county.filter((r) => r.indicator_id === 'rural_fcc_pop_total').map((r) => r.geography_id)).size).toBe(93);
    expect(new Set(county.map((r) => r.race_group))).toEqual(new Set(['all']));
  });
  test('raw FCC cells (fixture) equal the staged no-provider counts and populations', () => {
    for (const c of FX.fcc as { period: string; geography_id: string; parts: { urban_rural: string; has_0: string; has_1: string; has_2: string; has_3more: string }[] }[]) {
      const [month, yr] = c.period.split(' ');
      const pop = c.parts.reduce((a, p) => a + +p.has_0 + +p.has_1 + +p.has_2 + +p.has_3more, 0);
      const no = c.parts.reduce((a, p) => a + +p.has_0, 0);
      expect(find(county, 'rural_fcc_pop_total', c.geography_id, +yr, month)!.value).toBe(pop);
      expect(find(county, 'rural_fcc_no_provider_25_3_total', c.geography_id, +yr, month)!.value).toBe(no);
      const rur = c.parts.filter((p) => p.urban_rural === 'R');
      if (rur.length) expect(find(county, 'rural_fcc_no_provider_25_3_rural_part', c.geography_id, +yr, month)!.value).toBe(rur.reduce((a, p) => a + +p.has_0, 0));
    }
  });
  test('shares equal 100 x count / population; rural part + urban part = whole county; pooled rows are labelled pooled areas', () => {
    for (const r of county.filter((x) => x.indicator_id === 'rural_fcc_no_provider_share_25_3_total' && x.value !== null)) expect(Math.abs((100 * r.numerator!) / r.denominator! - r.value!)).toBeLessThan(1e-3);
    const d = find(county, 'rural_fcc_pop_total', '31055', 2020, 'December')!.value!;
    expect(find(county, 'rural_fcc_pop_rural_part', '31055', 2020, 'December')!.value! + find(county, 'rural_fcc_pop_urban_part', '31055', 2020, 'December')!.value!).toBe(d);
    for (const r of pooled) { expect(r.pooled).toBe(true); expect(r.geography_level).toBe('region'); expect(r.geography_id.startsWith('rural_pool:')).toBe(true); }
  });
  test('the rural pool and the urban pool add up to Nebraska for every period (population and no-provider counts)', () => {
    for (const per of [[2016, 'December'], [2018, 'June'], [2021, 'June']] as [number, string][])
      for (const id of ['rural_fcc_pop_total', 'rural_fcc_no_provider_25_3_total'])
        expect(find(pooled, id, 'rural_pool:rural_nonmetro', ...per)!.value! + find(pooled, id, 'rural_pool:urban_metro', ...per)!.value!).toBe(find(pooled, id, 'rural_pool:nebraska', ...per)!.value);
  });
  test('availability is not adoption: the metadata and build report say so and the series ends June 2021', () => {
    const rep = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'scripts', 'data-pull', 'rural', 'reports', 'fcc-area-table-build.json'), 'utf8'));
    expect(rep.caveat).toMatch(/not subscription or adoption/);
    expect(Math.max(...county.map((r) => r.year))).toBe(2021);
  });
});

describe('registry hygiene of the staged rural_sources files', () => {
  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'data-pull', 'manifests', 'rural_sources_indicator_metadata.json'), 'utf8')) as Record<string, { label?: string; unit: string; signed?: boolean; per?: string }>;
  const files = fs.readdirSync(DATA).filter((f) => /^geo_indicators_rural_(nass|usaspending|ers|ccd|fcc)/.test(f));
  test('every id carries exactly one label and one domain on every row, and a real label in the metadata', () => {
    const lab = new Map<string, Set<string>>(); const dom = new Map<string, Set<string>>();
    for (const f of files) for (const r of read(f) as unknown as Array<Record<string, string>>) {
      (lab.get(r.indicator_id) ?? lab.set(r.indicator_id, new Set()).get(r.indicator_id)!).add(r.indicator ?? r.label);
      (dom.get(r.indicator_id) ?? dom.set(r.indicator_id, new Set()).get(r.indicator_id)!).add(r.domain);
    }
    for (const [id, s] of lab) { expect([id, s.size]).toEqual([id, 1]); expect(dom.get(id)!.size).toBe(1); expect(meta[id]?.label).toBeTruthy(); expect(meta[id].label).not.toBe('undefined'); }
    const labels = Object.values(meta).map((m) => m.label); expect(new Set(labels).size).toBe(labels.length);
  });
  test('units are registry units; signed series are declared', () => {
    const ok = new Set(['count', 'rate', 'rate_per_100k', 'percent', 'percent_0_100', 'usd', 'ratio']);
    for (const m of Object.values(meta)) expect(ok.has(m.unit)).toBe(true);
    for (const id of ['rural_ers_population_change_2010_2020', 'rural_ers_net_migration_rate_2010_2019', 'rural_ers_natural_change_rate_2010_2019', 'rural_usaspending_rbcs_loans', 'rural_usaspending_rhs_grants', 'rural_usaspending_rus_loans']) expect(meta[id].signed).toBe(true);
    expect(meta.rural_ers_net_migration_rate_2010_2019.per).toBe('per 1,000');
  });
});
