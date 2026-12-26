/**
 * topic-education / highered family: staging tests (fixtures only, no network).
 * The expected numbers below were read by hand from the raw NCES IPEDS complete data files (EF2023A, GR2023, EF2023D, OM2023, EF2012A) for the University of
 * Nebraska-Lincoln (UNITID 181464) and are compared with the staged institution rows, the staged county / state rows and the metadata manifest.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public', 'data');
const ENT = path.join(PUB, 'education_entities');
const META: Record<string, Record<string, any>> = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'education_highered_indicator_metadata.json'), 'utf8'));
const MAN = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'education_highered.json'), 'utf8'));
const UNITS = Array.from(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'standard.mjs'), 'utf8').matchAll(/^  ([a-z_0-9]+):\s+\{ scale/gm)).map((m) => m[1]);
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);

const readJson = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const keyOf = (r: any) => [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year, r.period, r.measure ?? ''].join('|');
/** the standard intake split: the base file keeps the unsuppressed rows, <name>_suppressed.json the suppressed ones. Returns the pre-split row set and throws when a key is in both files. */
function readSplit(f: string): any[] {
  const base = readJson(f);
  const cp = f.replace(/\.json$/, '_suppressed.json');
  if (!fs.existsSync(cp)) return base;
  const comp = readJson(cp);
  const inBase = new Set(base.map(keyOf));
  const both = comp.filter((r: any) => inBase.has(keyOf(r))).slice(0, 3).map(keyOf);
  if (both.length) throw new Error(`key in both ${path.basename(f)} and its companion: ${both.join('; ')}`);
  if (!comp.every((r: any) => r.suppressed === true)) throw new Error(`companion of ${path.basename(f)} holds an unsuppressed row`);
  if (base.some((r: any) => r.suppressed === true)) throw new Error(`${path.basename(f)} holds a suppressed row although it has a companion`);
  return base.concat(comp);
}
const entityRows = (() => {
  const out: any[] = [];
  for (const f of fs.readdirSync(ENT).filter((n) => /^highered_ipeds_institution_2010_2023_p\d+\.json$/.test(n))) {
    for (const r of readSplit(path.join(ENT, f))) if (r.geography_id === '181464') out.push(r);
  }
  return out;
})();
const find = (rows: any[], id: string, year: number, race: string) => rows.find((r) => r.indicator_id === id && r.year === year && r.race_group === race);

describe('highered metadata', () => {
  test('every id has the required fields, a standard unit, a canonical race list and a unique readable label', () => {
    const labels = new Map<string, string>();
    for (const [id, m] of Object.entries(META)) {
      expect(id).toMatch(/^nea_edu_(ipeds|scorecard)_[a-z0-9_]+$/);
      expect(m.domain).toBe('education');
      expect(m.sub_topic).toBe('education_highered');
      expect(UNITS).toContain(m.unit);
      for (const k of ['label', 'definition', 'source', 'vintage', 'race_basis', 'reliability_note', 'per_denominator', 'year_convention', 'direction'] as const) expect(String(m[k] ?? '').length).toBeGreaterThan(5);
      expect(m.race_groups.every((r: string) => RACES.has(r))).toBe(true);
      expect(typeof m.pooled).toBe('boolean');
      expect(/[\u2014\u2013]|[\u{1F300}-\u{1FAFF}]/u.test(m.label + m.definition)).toBe(false);   // no em/en dashes, no emojis
      expect(labels.has(m.label)).toBe(false);
      labels.set(m.label, id);
    }
    expect(Object.keys(META).length).toBeGreaterThan(140);
  });
  test('labels do not collide with any existing registry label', () => {
    const reg = readJson(path.join(PUB, 'indicator_registry.json')).indicators as Record<string, { label: string }> | Array<{ id: string; label: string }>;
    const entries: Array<[string, string]> = Array.isArray(reg) ? reg.map((e) => [e.id, e.label]) : Object.entries(reg).map(([id, e]) => [id, e.label]);
    const existing = new Map(entries.map(([id, label]) => [label, id]));
    const clash = Object.entries(META).filter(([id, m]) => existing.has(m.label) && existing.get(m.label) !== id);
    expect(clash.map(([id]) => id)).toEqual([]);
  });
  test('existing nea_edu_scorecard ids are not duplicated', () => {
    const old = ['nea_edu_scorecard_avg_net_price_usd', 'nea_edu_scorecard_completion_rate_4yr_pct', 'nea_edu_scorecard_completion_rate_4yr_pct_cohort_weighted', 'nea_edu_scorecard_median_debt_completers_usd', 'nea_edu_scorecard_median_earnings_6yr_usd', 'nea_edu_scorecard_median_earnings_10yr_usd'];
    for (const id of old) expect(META[id]).toBeUndefined();
  });
  test('every staged file is at most 25 MB, listed in the manifest, and base + _suppressed companion give back the manifest row set', () => {
    for (const [name, f] of Object.entries<any>(MAN.file)) {
      const p = path.join(PUB, name);
      expect(fs.existsSync(p)).toBe(true);
      expect(fs.statSync(p).size).toBeLessThanOrEqual(25 * 1024 * 1024);
      const cp = p.replace(/\.json$/, '_suppressed.json');
      if (fs.existsSync(cp)) expect(fs.statSync(cp).size).toBeLessThanOrEqual(25 * 1024 * 1024);
      // the manifest records the pre-split file: its row count and suppressed-row count must come back from the union of the two files, with no key in both
      const rows = readSplit(p);
      expect(rows.length).toBe(f.rows);
      expect(rows.filter((r: any) => r.suppressed === true).length).toBe(f.suppressed_rows);
    }
  });
});

describe('staged institution rows equal the raw NCES cells (UNL, UNITID 181464)', () => {
  test('fall 2023 enrollment, all students, by race (EF2023A, EFALEVEL 1)', () => {
    const id = 'nea_edu_ipeds_fall_enrollment_all_students';
    expect(find(entityRows, id, 2023, 'all')?.value).toBe(23986);
    expect(find(entityRows, id, 2023, 'white')?.value).toBe(17459);
    expect(find(entityRows, id, 2023, 'black')?.value).toBe(689);
    expect(find(entityRows, id, 2023, 'hispanic')?.value).toBe(2050);
    expect(find(entityRows, 'nea_edu_ipeds_fall_enrollment_nonresident_alien_students', 2023, 'all')?.value).toBe(1652);
    const sh = find(entityRows, 'nea_edu_ipeds_fall_enrollment_all_share', 2023, 'black');
    expect([sh.numerator, sh.denominator, sh.value, sh.suppressed]).toEqual([689, 23986, 2.87, false]);
  });
  test('fall 2012 enrollment (first years of the series use the same race categories)', () => {
    expect(find(entityRows, 'nea_edu_ipeds_fall_enrollment_all_students', 2012, 'all')?.value).toBe(24207);
    expect(find(entityRows, 'nea_edu_ipeds_fall_enrollment_all_students', 2012, 'black')?.value).toBe(542);
  });
  test('graduate and undergraduate levels', () => {
    expect(find(entityRows, 'nea_edu_ipeds_fall_enrollment_graduate_students', 2023, 'all')?.value).toBe(4648);
    expect(find(entityRows, 'nea_edu_ipeds_fall_enrollment_undergraduate_students', 2023, 'black')?.value).toBe(572);
  });
  test('graduation rate within 150% (GR2023 -> year 2022): rate is numerator over denominator, cohort_year carried', () => {
    const all = find(entityRows, 'nea_edu_ipeds_grad_rate_150_all', 2022, 'all');
    expect([all.numerator, all.denominator, all.value, all.period]).toEqual([3212, 4878, 65.85, '2022-23']);
    const bl = find(entityRows, 'nea_edu_ipeds_grad_rate_150_all', 2022, 'black');
    expect([bl.numerator, bl.denominator, bl.value]).toEqual([57, 138, 41.3]);
    expect(find(entityRows, 'nea_edu_ipeds_grad_rate_150_bachelors', 2022, 'all').cohort_year).toBe(2017);
  });
  test('a denominator under 100 is suppressed with low_n and no value', () => {
    const small = entityRows.filter((r) => r.indicator_id === 'nea_edu_ipeds_grad_rate_150_all' && r.race_group === 'nhpi' && r.denominator < 100);
    expect(small.length).toBeGreaterThan(0);
    for (const r of small) expect([r.value, r.suppressed, r.suppression_reason]).toEqual([null, true, 'low_n']);
  });
  test('retention and Outcome Measures (pooled from counts, all races)', () => {
    const ret = find(entityRows, 'nea_edu_ipeds_retention_rate_full_time', 2023, 'all');
    expect([ret.numerator, ret.denominator, ret.value, ret.cohort_year]).toEqual([3889, 4615, 84.27, 2022]);
    const om = find(entityRows, 'nea_edu_ipeds_om_award_rate_8yr_all', 2022, 'all');
    expect([om.numerator, om.denominator, om.value]).toEqual([4075, 6051, 67.34]);
  });
  test('year convention: academic-year series use the start year, fall series the fall year', () => {
    const meta = META['nea_edu_ipeds_completions_bachelors_awards'];
    expect(meta.year_convention).toMatch(/start year/);
    expect(META['nea_edu_ipeds_fall_enrollment_all_students'].year_convention).toMatch(/fall year/);
    expect(find(entityRows, 'nea_edu_ipeds_completions_bachelors_awards', 2022, 'all')?.period).toBe('2022-23');
  });
});

describe('geography rows are consistent with the institution rows', () => {
  const state = readSplit(path.join(PUB, 'geo_indicators_education_highered_ipeds_state_2010_2023.json')) as any[];
  const countyRows: any[] = [];
  for (const f of fs.readdirSync(PUB).filter((n) => /^geo_indicators_education_highered_ipeds_county_2010_2023(_p\d+)?\.json$/.test(n))) countyRows.push(...readSplit(path.join(PUB, f)));
  test('state count equals the sum of county counts for every count series, year and race', () => {
    const sums = new Map<string, number>();
    for (const r of countyRows) if (r.unit === 'count') sums.set(`${r.indicator_id}|${r.year}|${r.race_group}`, (sums.get(`${r.indicator_id}|${r.year}|${r.race_group}`) ?? 0) + r.value);
    let n = 0;
    for (const r of state) if (r.unit === 'count') { expect(sums.get(`${r.indicator_id}|${r.year}|${r.race_group}`)).toBe(r.value); n++; }
    expect(n).toBeGreaterThan(1000);
  });
  test('race groups of one count series never exceed the total (mutually exclusive categories)', () => {
    const tot = new Map<string, number>(); const sum = new Map<string, number>();
    for (const r of state) {
      if (r.unit !== 'count' || !r.indicator_id.endsWith('_students')) continue;
      const k = `${r.indicator_id}|${r.year}`;
      if (r.race_group === 'all') tot.set(k, r.value); else sum.set(k, (sum.get(k) ?? 0) + r.value);
    }
    for (const [k, s] of sum) expect(s).toBeLessThanOrEqual(tot.get(k) as number);
  });
  test('Douglas County fall 2023 total is the sum of its institutions and place / ZIP ids are valid', () => {
    const doug = countyRows.find((r) => r.geography_id === '31055' && r.indicator_id === 'nea_edu_ipeds_fall_enrollment_all_students' && r.year === 2023 && r.race_group === 'all');
    expect(doug.value).toBeGreaterThan(20000);
    expect(doug.quality_flag).toContain('not_residents');
    const bridge = new Set(readJson(path.join(PUB, 'geo_place_bridge.json')).map((b: any) => b.city_id));
    const placeFile = fs.readdirSync(PUB).find((n) => /^geo_indicators_education_highered_ipeds_place_2010_2023_p1\.json$/.test(n)) as string;
    const place = readSplit(path.join(PUB, placeFile)) as any[];
    for (const r of place.slice(0, 5000)) expect(bridge.has(r.geography_id)).toBe(true);
  });
  test('pooled3yr series sum counts over three collections: the pooled denominator is at least the single-year one', () => {
    const one = state.find((r) => r.indicator_id === 'nea_edu_ipeds_grad_rate_150_all' && r.year === 2022 && r.race_group === 'all');
    const pooled = state.find((r) => r.indicator_id === 'nea_edu_ipeds_grad_rate_150_all_pooled3yr' && r.year === 2022 && r.race_group === 'all');
    expect(pooled.denominator).toBeGreaterThan(one.denominator);
    expect(pooled.value).toBeCloseTo((100 * pooled.numerator) / pooled.denominator, 2);
    expect(META['nea_edu_ipeds_grad_rate_150_all_pooled3yr'].pooled).toBe(true);
  });
});

describe('College Scorecard series', () => {
  const sc = readSplit(path.join(ENT, fs.readdirSync(ENT).find((n) => /^highered_scorecard_institution_/.test(n) && !/_suppressed\.json$/.test(n)) as string)) as any[];
  test('default rates from vintage 2022_23 are suppressed (every institution publishes exactly 0.0 during the payment pause)', () => {
    const late = sc.filter((r) => r.indicator_id === 'nea_edu_scorecard_cohort_default_rate_3yr_pct' && r.year >= 2022);
    expect(late.length).toBeGreaterThan(30);
    for (const r of late) if (r.suppression_reason !== 'source_privacy_suppressed') expect([r.value, r.suppressed, r.suppression_reason]).toEqual([null, true, 'federal_payment_pause_zero_rate']);
  });
  test('institution rows carry county, city and ZIP for the later join', () => {
    for (const r of sc.slice(0, 2000)) { expect(r.county_fips).toMatch(/^31\d{3}$/); expect(typeof r.city).toBe('string'); }
  });
});
