/**
 * topic-disability-dd staged data tests (ACS disability tables, ACS PUMS race split, CDC DHDS, CDC PLACES disability, CDC VEHSS).
 * Reads only the staged files under public/data and the provenance manifests: no network. Guards the rules in scripts/data-pull/disability/*.py:
 * suppressed cells are null with a reason (never 0), published percent cells carry counts and a margin of error, a published numerator never exceeds its
 * denominator, universes below 100 are never published, race groups are canonical and never summed, PUMS race rows carry the sample counts, DHDS values sit inside
 * their 95% limits, and anchor values independently re-verified against the live APIs on 2026-12-24 (verify_*_result.json: 100% agreement) stay put.
 * Row loops collect violations and assert once (hundreds of thousands of rows: a per-row expect() is far too slow).
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
const readFile = (f: string, dir = DATA) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));
const has = (f: string) => fs.existsSync(path.join(DATA, f));
/** a staged file plus its integration-time `_suppressed` companion (stat-datawriter splits suppressed-only rows out of the shard-bound file); de-duplicated so a regenerated file that still holds them inline counts once */
const readWithSuppressed = (f: string): any[] => {
  const main = readFile(f) as any[];
  const comp = f.replace(/\.json$/, '_suppressed.json');
  if (!has(comp)) return main;
  const key = (r: any) => [r.indicator_id, r.geography_id, r.year, r.race_group, r.measure ?? '', r.source_key ?? ''].join('|');
  const seen = new Set(main.map(key));
  return main.concat((readFile(comp) as any[]).filter((r) => !seen.has(key(r))));
};

type Row = {
  indicator_id: string; indicator: string; geography_id: string; geography_level: string; race_group: string; year: number; value: number | null; unit: string;
  moe?: number; numerator?: number; denominator?: number; suppressed: boolean; suppression_reason?: string; source: string;
  sample_n?: number; sample_num?: number; ci_low?: number; ci_high?: number; weighted_num?: number; table?: string; modeled?: boolean; source_key?: string;
};
const files = (re: RegExp) => fs.readdirSync(DATA).filter((f) => re.test(f)).sort();
const rowsOf = (re: RegExp): Row[] => files(re).flatMap((f) => readFile(f) as Row[]);

const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const NE_COUNTY = /^31(00[1-9]|0[1-9]\d|1[0-7]\d|18[0-5])$/;

const ACS_PUB_RE = /^geo_indicators_disability_acs_(?!suppressed_|b18101_race).*\.json$/;
const ACS_SUP_RE = /^geo_indicators_disability_acs_suppressed_.*\.json$/;

/** run `check` on every row; return the first few violations as strings so one expect() reports them */
function violations<T>(rows: T[], check: (r: T) => string | null, max = 5): string[] {
  const out: string[] = [];
  for (const r of rows) { const v = check(r); if (v) { out.push(v); if (out.length >= max) break; } }
  return out;
}
const tag = (r: Row) => `${r.indicator_id}|${r.geography_id}|${r.year}|${r.race_group}`;

describe('ACS disability tables (B18102-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131)', () => {
  const pub = rowsOf(ACS_PUB_RE);
  const sup = rowsOf(ACS_SUP_RE);
  const statePub = pub.filter((r) => !r.suppressed);

  test('files exist and are large enough to be the full pull', () => {
    expect(pub.length).toBeGreaterThan(200000);
    expect(sup.length).toBeGreaterThan(80000);
    expect(new Set(pub.map((r) => r.indicator_id)).size).toBe(89);
  });

  test('published rows: finite value in range, counts consistent, universe at least 100', () => {
    expect(statePub.length).toBeGreaterThan(200000);
    expect(violations(statePub, (r) => {
      if (!Number.isFinite(r.value as number)) return `not finite ${tag(r)}`;
      if (r.unit === 'usd') return (r.value as number) > 0 ? null : `usd <= 0 ${tag(r)}`;
      if (r.unit !== 'percent') return `unit ${r.unit} ${tag(r)}`;
      if ((r.value as number) < 0 || (r.value as number) > 100) return `range ${tag(r)}`;
      if ((r.denominator as number) < 100) return `universe < 100 ${tag(r)}`;
      if ((r.numerator as number) > (r.denominator as number)) return `num > den ${tag(r)}`;
      if (Math.abs((100 * (r.numerator as number)) / (r.denominator as number) - (r.value as number)) >= 0.0051) return `derived mismatch ${tag(r)}`;
      return null;
    })).toEqual([]);
  });

  test('suppressed cells are null with a reason; never 0; low_n rows have a universe under 100', () => {
    const all = [...pub.filter((r) => r.suppressed), ...sup];
    expect(violations(all, (r) => {
      if (r.value !== null) return `value not null ${tag(r)}`;
      if (!['low_n', 'zero_population', 'api_no_estimate', 'high_moe'].includes(r.suppression_reason as string)) return `reason ${tag(r)}`;
      if (r.suppression_reason === 'high_moe' && !(typeof r.moe === 'number' && r.moe > 9)) return `high_moe without a margin above 9 points ${tag(r)}`;
      if (r.suppression_reason === 'low_n' && !((r.denominator as number) < 100)) return `low_n with universe >= 100 ${tag(r)}`;
      return null;
    })).toEqual([]);
    expect(violations(sup, (r) => (['place', 'zcta', 'tract'].includes(r.geography_level) && r.suppressed ? null : `unexpected ${tag(r)}`))).toEqual([]);
  });

  test('no duplicate key; geography ids valid; race is all', () => {
    const seen = new Set<string>();
    expect(violations([...pub, ...sup], (r) => {
      const k = tag(r);
      if (seen.has(k)) return `duplicate ${k}`;
      seen.add(k);
      if (r.race_group !== 'all') return `race ${k}`;
      if (r.geography_level === 'state' && r.geography_id !== '31') return `state id ${k}`;
      if (r.geography_level === 'county' && !NE_COUNTY.test(r.geography_id)) return `county id ${k}`;
      if (r.geography_level === 'zcta' && !/^6[89]\d{3}$/.test(r.geography_id)) return `zcta id ${k}`;
      if (r.geography_level === 'tract' && !/^31\d{9}$/.test(r.geography_id)) return `tract id ${k}`;
      if (r.geography_level === 'place' && !r.geography_id.startsWith('City:')) return `place id ${k}`;
      return null;
    })).toEqual([]);
  });

  test('vintages (back-filled to the first vintage the Census API serves): state and county 2012-2024; place and ZCTA 2012-2024; tract 2013-2024 (2000 tract boundaries before)', () => {
    const years = (lvl: string) => [...new Set(pub.filter((r) => r.geography_level === lvl).map((r) => r.year))].sort();
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    expect(years('state')).toEqual(range(2012, 2024));
    expect(years('county')).toEqual(range(2012, 2024));
    expect(years('place')).toEqual(range(2012, 2024));
    expect(years('zcta')).toEqual(range(2012, 2024));
    expect(years('tract')).toEqual(range(2013, 2024));
  });

  test('B18135 is never published for the 2015-2016 vintages (different age bands)', () => {
    expect(pub.filter((r) => r.table === 'B18135' && r.year < 2017).length).toBe(0);
    expect(pub.filter((r) => r.table === 'B18135').length).toBeGreaterThan(1000);
  });

  test('sex-specific ids exist only at state and county', () => {
    expect(violations([...pub, ...sup], (r) => (/_(male|female)(_pct)?$/.test(r.indicator_id) && !['state', 'county'].includes(r.geography_level) ? tag(r) : null))).toEqual([]);
  });

  test('anchors re-verified against the Census API (state and Douglas County, 2020-2024)', () => {
    const get = (id: string, g: string, y = 2024) => pub.find((r) => r.indicator_id === id && r.geography_id === g && r.year === y) as Row;
    const a = get('acs5_b18102_hearing_pct', '31');
    expect([a.value, a.moe, a.numerator, a.denominator]).toEqual([3.86, 0.09, 75365, 1950854]);
    const b = get('acs5_b18102_hearing_pct', '31055');
    expect([b.value, b.numerator, b.denominator]).toEqual([2.97, 17340, 584484]);
    const c = get('acs5_b18105_ambulatory_65plus_pct', '31');
    expect([c.value, c.numerator, c.denominator]).toEqual([18.36, 58878, 320690]);
    const d = get('acs5_c18120_unemployment_rate_with_disability_pct', '31');
    expect([d.value, d.numerator, d.denominator]).toEqual([7.55, 5271, 69815]);
    const e = get('acs5_b18135_uninsured_with_disability_19_64_pct', '31');
    expect([e.value, e.numerator, e.denominator]).toEqual([10.14, 11978, 118169]);
    const f = get('acs5_b18140_median_earnings_with_disability', '31');
    expect([f.value, f.moe]).toEqual([31701, 906]);
    const g = get('acs5_c18130_poverty_with_disability_pct', '31');
    expect([g.value, g.numerator, g.denominator]).toEqual([18.93, 45117, 238352]);
  });
});

describe('ACS PUMS race split (disability type, employment, poverty, insurance by race)', () => {
  const rows = has('geo_indicators_disability_pums_state_county_race_2019_2024.json') ? (readWithSuppressed('geo_indicators_disability_pums_state_county_race_2019_2024.json') as Row[]) : [];
  test('shape: state plus Douglas, Lancaster, Sarpy; 8 race groups; 2019 and 2024; 37 ids', () => {
    expect(rows.length).toBe(2368);
    expect(new Set(rows.map((r) => r.geography_id))).toEqual(new Set(['31', '31055', '31109', '31153']));
    expect(new Set(rows.map((r) => r.race_group))).toEqual(new Set(['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']));
    expect(new Set(rows.map((r) => r.year))).toEqual(new Set([2019, 2024]));
    expect(new Set(rows.map((r) => r.indicator_id)).size).toBe(37);
  });
  test('the all-race row is never staged here (it comes from the tables)', () => {
    expect(rows.filter((r) => r.race_group === 'all').length).toBe(0);
  });
  test('published cells have at least 100 sampled persons, a positive MOE and sample counts; suppressed cells are null with a reason', () => {
    expect(violations(rows, (r) => {
      if (r.suppressed) return r.value === null && ['low_n', 'zero_cases_in_sample'].includes(r.suppression_reason as string) ? null : `suppressed row ${tag(r)}`;
      if ((r.sample_n as number) < 100 || (r.sample_num as number) <= 0 || !((r.moe as number) > 0)) return `sample ${tag(r)}`;
      if ((r.numerator as number) > (r.denominator as number)) return `num>den ${tag(r)}`;
      if (Math.abs((100 * (r.numerator as number)) / (r.denominator as number) - (r.value as number)) >= 0.0051) return `derived ${tag(r)}`;
      return null;
    })).toEqual([]);
  });
  test('anchors re-verified by the independent pure-Python recomputation (state 2024, ambulatory difficulty age 5+)', () => {
    const f = (g: string, race: string) => rows.find((r) => r.indicator_id === 'acs5_b18105_ambulatory_pct' && r.geography_id === g && r.year === 2024 && r.race_group === race) as Row;
    const black = f('31', 'black');
    expect([black.value, black.moe, black.sample_n, black.sample_num]).toEqual([6.39, 0.92, 2166, 176]);
    const white = f('31', 'white');
    expect([white.value, white.sample_n]).toEqual([5.99, 76962]);
    const dBlack = f('31055', 'black');
    expect([dBlack.value, dBlack.moe, dBlack.sample_n]).toEqual([6.91, 1.13, 1437]);
  });
  test('race basis: the NHPI state cell is suppressed for low n, not published', () => {
    const n = rows.find((r) => r.indicator_id === 'acs5_b18105_ambulatory_pct' && r.geography_id === '31' && r.year === 2024 && r.race_group === 'nhpi') as Row;
    expect(n.suppressed).toBe(true); expect(n.suppression_reason).toBe('low_n'); expect(n.value).toBeNull();
  });
});

describe('2010 back-fill: PUMS race rows for every vintage the API serves (2012-2024)', () => {
  const pumsFiles = files(/^geo_indicators_disability_pums_state_county_race_.*\.json$/);
  const rows = pumsFiles.flatMap((f) => readFile(f) as Row[]);
  test('vintages 2012-2024 all present (2010-2011 PUMS carry no disability variables); 4 geographies per vintage', () => {
    expect([...new Set(rows.map((r) => r.year))].sort()).toEqual([2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]);
    for (const y of [2012, 2016, 2023]) expect(new Set(rows.filter((r) => r.year === y).map((r) => r.geography_id))).toEqual(new Set(['31', '31055', '31109', '31153']));
    expect(rows.length).toBe(13 * 1184);
  });
  test('same sampling rules in every vintage: published cells have at least 100 sampled persons, positive MOE, consistent counts; no duplicate key', () => {
    const seen = new Set<string>();
    expect(violations(rows, (r) => {
      const k = tag(r); if (seen.has(k)) return `dup ${k}`; seen.add(k);
      if (r.race_group === 'all') return `all-race row ${k}`;
      if (r.suppressed) return r.value === null && ['low_n', 'zero_cases_in_sample'].includes(r.suppression_reason as string) ? null : `suppressed ${k}`;
      if ((r.sample_n as number) < 100 || !((r.moe as number) > 0) || (r.numerator as number) > (r.denominator as number)) return `sample ${k}`;
      return null;
    })).toEqual([]);
  });
  test('anchors independently recomputed (pure Python, server-side race predicates): ambulatory difficulty age 5+, Nebraska', () => {
    const f = (y: number, race: string) => rows.find((r) => r.indicator_id === 'acs5_b18105_ambulatory_pct' && r.geography_id === '31' && r.year === y && r.race_group === race) as Row;
    expect([f(2016, 'black').value, f(2016, 'black').moe, f(2016, 'black').sample_n, f(2016, 'black').sample_num]).toEqual([6.38, 0.91, 2369, 204]);
    expect([f(2016, 'white').value, f(2016, 'white').sample_n]).toEqual([6.05, 75807]);
    expect([f(2012, 'black').value, f(2012, 'black').moe, f(2012, 'black').sample_n]).toEqual([6.89, 1.03, 2171]);
  });
});

describe('2010 back-fill: B18101 any disability by race 2012-2014 (extends the sibling ids 2015-2024)', () => {
  const rows = files(/^geo_indicators_disability_acs_b18101_race_.*\.json$/).flatMap((f) => readFile(f) as Row[]);
  test('years 2012-2014, nine race groups, the four existing ids, never 2010-2011 (the API serves no B18 tables then)', () => {
    expect([...new Set(rows.map((r) => r.year))].sort()).toEqual([2012, 2013, 2014]);
    expect(new Set(rows.map((r) => r.race_group))).toEqual(new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']));
    expect([...new Set(rows.map((r) => r.indicator_id))].sort()).toEqual(['acs5_b18101_disability_18_64_pct', 'acs5_b18101_disability_65plus_pct', 'acs5_b18101_disability_pct', 'acs5_b18101_disability_under18_pct']);
  });
  test('published rows: universe at least 100, numerator at most denominator, share equals count ratio; suppressed rows null; no duplicate key', () => {
    const seen = new Set<string>();
    expect(violations(rows, (r) => {
      const k = tag(r); if (seen.has(k)) return `dup ${k}`; seen.add(k);
      if (r.suppressed) return r.value === null ? null : `suppressed ${k}`;
      if ((r.denominator as number) < 100 || (r.numerator as number) > (r.denominator as number)) return `counts ${k}`;
      return Math.abs((100 * (r.numerator as number)) / (r.denominator as number) - (r.value as number)) < 0.0051 ? null : `derived ${k}`;
    })).toEqual([]);
  });
  test('anchors: Nebraska 2012, any disability, Black and all (ACS B18101B / B18101)', () => {
    const f = (race: string) => rows.find((r) => r.indicator_id === 'acs5_b18101_disability_pct' && r.geography_id === '31' && r.year === 2012 && r.race_group === race) as Row;
    expect([f('black').value, f('black').moe, f('black').numerator, f('black').denominator]).toEqual([13.28, 0.73, 10508, 79128]);
    expect([f('all').value, f('all').numerator, f('all').denominator]).toEqual([10.77, 193583, 1797941]);
  });
});

describe('CDC DHDS (BRFSS disability and health data system), Nebraska', () => {
  const prev = readWithSuppressed('geo_indicators_disability_dhds_prevalence.json') as Row[];
  const health = readWithSuppressed('geo_indicators_disability_dhds_health.json') as Row[];
  const all = [...prev, ...health];
  test('counts and levels: state only, years 2016-2022, canonical race groups', () => {
    expect(prev.length).toBe(735); expect(health.length).toBe(3026);
    expect(violations(all, (r) => (r.geography_level === 'state' && r.geography_id === '31' && r.year >= 2016 && r.year <= 2022 && CANON.has(r.race_group) ? null : tag(r)))).toEqual([]);
  });
  test('published values lie inside their 95% limits; suppressed cells are null with a source reason', () => {
    expect(violations(all, (r) => {
      if (r.suppressed) return r.value === null && ['source_suppressed', 'source_no_estimate'].includes(r.suppression_reason as string) ? null : `suppressed ${tag(r)}`;
      if ((r.value as number) < 0 || (r.value as number) > 100) return `range ${tag(r)}`;
      if (r.ci_low != null && !(r.ci_low <= (r.value as number) && (r.ci_high as number) >= (r.value as number))) return `ci ${tag(r)}`;
      if (r.ci_low != null && Math.abs((r.moe as number) - ((r.ci_high as number) - r.ci_low) / 2) > 0.06) return `moe ${tag(r)}`;
      return null;
    })).toEqual([]);
  });
  test('no duplicate keys; source_key carried', () => {
    const seen = new Set<string>();
    expect(violations(all, (r) => { const k = tag(r); if (seen.has(k)) return `dup ${k}`; seen.add(k); return typeof r.source_key === 'string' ? null : `no source_key ${k}`; })).toEqual([]);
  });
  test('any disability is at least as common as each single type (same year and race)', () => {
    const cell = new Map(prev.map((r) => [`${r.indicator_id}|${r.year}|${r.race_group}`, r.value]));
    expect(violations(prev, (r) => {
      const m = r.indicator_id.match(/^dd\.dhds\.prev\.(?!any)([a-z]+)$/);
      if (!m || r.value == null) return null;
      const any = cell.get(`dd.dhds.prev.any|${r.year}|${r.race_group}`);
      return any != null && r.value > (any as number) + 0.05 ? tag(r) : null;
    })).toEqual([]);
  });
  test('anchors verified against the CDC CSV export (any disability, adults, 2022)', () => {
    const f = (race: string) => prev.find((r) => r.indicator_id === 'dd.dhds.prev.any' && r.year === 2022 && r.race_group === race) as Row;
    expect([f('black').value, f('black').ci_low, f('black').ci_high, f('black').sample_num]).toEqual([22.3, 16.1, 30, 37]);
    expect([f('white').value, f('white').sample_num]).toEqual([23, 1873]);
    expect([f('all').value, f('all').ci_low, f('all').ci_high]).toEqual([24.5, 23.1, 26]);
    expect(f('asian').suppressed).toBe(true);
  });
});

describe('CDC PLACES disability: earlier data years and age-adjusted series', () => {
  const crude = readFile('geo_indicators_disability_places_crude_2021_2022.json') as Row[];
  const aa = readFile('geo_indicators_disability_places_ageadj_2021_2023.json') as Row[];
  test('crude extension only adds data years 2021 and 2022 to the EXISTING ids', () => {
    expect([...new Set(crude.map((r) => r.year))].sort()).toEqual([2021, 2022]);
    expect([...new Set(crude.map((r) => r.indicator_id))].sort()).toEqual(['places_cognition_crude_pct', 'places_disability_crude_pct', 'places_hearing_crude_pct', 'places_indeplive_crude_pct', 'places_mobility_crude_pct', 'places_selfcare_crude_pct', 'places_vision_crude_pct']);
  });
  test('age-adjusted series exist for county and place only (PLACES publishes none for tract or ZCTA)', () => {
    expect([...new Set(aa.map((r) => r.geography_level))].sort()).toEqual(['county', 'place']);
    expect([...new Set(aa.map((r) => r.year))].sort()).toEqual([2021, 2022, 2023]);
    expect(violations(aa, (r) => (/_ageadj_pct$/.test(r.indicator_id) ? null : tag(r)))).toEqual([]);
  });
  test('values are percentages with 95% limits that bracket them; race is all; age-adjusted rows flagged modeled', () => {
    expect(violations([...crude, ...aa], (r) => {
      if (r.race_group !== 'all') return `race ${tag(r)}`;
      if (r.suppressed) return r.value === null ? null : `suppressed ${tag(r)}`;
      if (!((r.value as number) > 0 && (r.value as number) < 100)) return `range ${tag(r)}`;
      if (r.ci_low != null && !(r.ci_low <= (r.value as number) && (r.ci_high as number) >= (r.value as number))) return `ci ${tag(r)}`;
      if (r.indicator_id.includes('_ageadj_') && r.modeled !== true) return `modeled flag ${tag(r)}`;
      return null;
    })).toEqual([]);
  });
  test('anchors verified against the CDC CSV (Douglas County)', () => {
    const f = (id: string, y: number) => aa.find((r) => r.indicator_id === id && r.geography_id === '31055' && r.year === y) as Row;
    expect([f('places_disability_ageadj_pct', 2021).value, f('places_disability_ageadj_pct', 2021).ci_low, f('places_disability_ageadj_pct', 2021).ci_high]).toEqual([23.9, 21, 27]);
    expect(f('places_disability_ageadj_pct', 2023).value).toBe(25.7);
    expect(crude.find((r) => r.indicator_id === 'places_mobility_crude_pct' && r.geography_id === '31055' && r.year === 2022)?.value).toBe(12.2);
  });
});

describe('CDC VEHSS modeled vision loss, Nebraska 2024', () => {
  const rows = readFile('geo_indicators_disability_vehss_state_county_2024.json') as Row[];
  test('shape and bounds', () => {
    expect(rows.length).toBe(2027);
    expect(new Set(rows.map((r) => r.geography_level))).toEqual(new Set(['state', 'county']));
    expect(violations(rows, (r) => (r.value !== null && r.value >= 0 && r.value < 100 && (r.ci_low as number) <= r.value && (r.ci_high as number) >= r.value && r.modeled === true ? null : tag(r)))).toEqual([]);
  });
  test('anchors: US-defined blindness, age-adjusted, state', () => {
    const f = (race: string) => rows.find((r) => r.indicator_id === 'dd.vehss.blindness.ageadj' && r.geography_id === '31' && r.race_group === race) as Row;
    expect([f('all').value, f('all').ci_low, f('all').ci_high]).toEqual([0.21, 0.16, 0.27]);
    expect([f('black').value, f('black').ci_low, f('black').ci_high]).toEqual([0.37, 0.24, 0.54]);
  });
});

describe('manifests and metadata (all parts)', () => {
  const metaFiles = fs.readdirSync(MAN).filter((f) => /^disability_.*_indicator_metadata\.json$/.test(f));
  const UNITS = new Set(['percent_0_100', 'count', 'rate_per_100k', 'rate', 'usd', 'ratio', 'years', 'index', 'proportion']);
  const meta: Record<string, Record<string, unknown>> = {};
  for (const f of metaFiles) Object.assign(meta, readFile(f, MAN));
  test('every metadata entry has label, unit, direction, definition, source, race basis', () => {
    expect(Object.keys(meta).length).toBeGreaterThan(300);
    expect(violations(Object.entries(meta), ([id, m]) => {
      if (typeof m.label !== 'string' || (m.label as string).length <= 10) return `label ${id}`;
      if (!UNITS.has(m.unit as string)) return `unit ${id}`;
      if (!['higher_better', 'lower_better', 'neutral'].includes(m.direction as string)) return `direction ${id}`;
      if (typeof m.definition !== 'string' || typeof m.source !== 'string') return `definition/source ${id}`;
      if (!(m.race_basis_note || m.race_basis)) return `race basis ${id}`;
      if (typeof m.comparableAcrossRaces !== 'boolean') return `comparable ${id}`;
      return null;
    })).toEqual([]);
  });
  test('labels are unique across the disability metadata (finding stat-datawriter-15)', () => {
    const seen = new Map<string, string>();
    expect(violations(Object.entries(meta), ([id, m]) => {
      const k = (m.label as string).toLowerCase();
      const dup = seen.has(k) ? `${id} duplicates ${seen.get(k)}` : null;
      seen.set(k, id);
      return dup;
    })).toEqual([]);
  });
  test('every staged id (own parts) has metadata', () => {
    const staged = new Set<string>();
    for (const f of files(/^geo_indicators_disability_(acs|pums|dhds|vehss)_(?!b18101_race).*\.json$/)) for (const r of readFile(f) as Row[]) staged.add(r.indicator_id);
    // PLACES crude rows extend EXISTING ids (their metadata belongs to the health_places provider)
    for (const f of files(/^geo_indicators_disability_places_ageadj.*\.json$/)) for (const r of readFile(f) as Row[]) staged.add(r.indicator_id);
    expect([...staged].filter((id) => !meta[id])).toEqual([]);
  });
});
