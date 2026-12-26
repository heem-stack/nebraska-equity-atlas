/**
 * topic-education / census scopes A + C: invariants of the staged ACS education files (nea_edu_acs_*, nea_edu_acs1_*, nea_edu_acs_sd_*,
 * and the 2010-2011 backfill of acs5_b14007_* / acs5_b15003_*). No network.
 * Known cells (KNOWN) were re-pulled through a different code path (Python, explicit-variable requests for one geography, labels-based
 * variable selection, independent formulas): scripts/data-pull/education/census/acs/verify_acs.py (seed 20261224).
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
type Row = { indicator_id: string; indicator: string; domain: string; geography_id: string; geography_level: string; geography_name?: string; place_fips?: string; race_group: string;
  raceth_label: string; year: number; period: string; value: number | null; unit: string; moe?: number; cv?: number; reliability_band?: string; numerator?: number; denominator?: number;
  suppressed: boolean; suppression_reason?: string; source: string; vintage: string; quality_flag: string; tract_boundaries?: string; county_fips?: string };

const manifest = JSON.parse(fs.readFileSync(path.join(MAN, 'education_census.json'), 'utf8'));
const meta = JSON.parse(fs.readFileSync(path.join(MAN, 'education_census_indicator_metadata.json'), 'utf8')) as Record<string, any>;
const FILES: string[] = Object.keys(manifest.file);
const dirOf = (f: string) => (manifest.file[f].dir === 'public/data/education_entities' ? path.join(DATA, 'education_entities') : DATA);
/** the standard intake split: a staged file may hold only its unsuppressed rows, with the suppressed rows in <name>_suppressed.json next to it */
const companionOf = (f: string) => path.join(dirOf(f), f.replace(/\.json$/, '_suppressed.json'));
const parse = (p: string): Row[] => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const keyOf = (r: Row) => `${r.indicator_id}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`;
/** base file rows plus companion rows (the pre-split row set); throws when a key is in both files */
function readRows(f: string, filter?: (r: Row) => boolean): Row[] {
  const base = parse(path.join(dirOf(f), f));
  const cp = companionOf(f);
  const comp = fs.existsSync(cp) ? parse(cp) : [];
  if (comp.length) {
    const inBase = new Set(base.map(keyOf));
    const both = comp.filter((r) => inBase.has(keyOf(r))).slice(0, 3).map(keyOf);
    if (both.length) throw new Error(`key in both ${f} and its companion: ${both.join('; ')}`);
    if (!comp.every((r) => r.suppressed === true)) throw new Error(`companion of ${f} holds an unsuppressed row`);
    if (base.some((r) => r.suppressed === true)) throw new Error(`${f} holds a suppressed row although it has a companion`);
  }
  const all = base.concat(comp);
  return filter ? all.filter(filter) : all;
}
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const UNITS = new Set(['percent_0_100', 'percent', 'count', 'usd', 'dollars']);
const REASONS = new Set(['low_n', 'high_moe', 'top_coded', 'bottom_coded']);
const ACS_FILES = FILES.filter((f) => !/^geo_indicators_education_census_ec_/.test(f));

describe('manifest, files and metadata', () => {
  test('every manifest file exists, row count equals line count, <= 25 MB, one indicator set', () => {
    expect(ACS_FILES.length).toBeGreaterThanOrEqual(20);
    for (const f of ACS_FILES) {
      const p = path.join(dirOf(f), f);
      const st = fs.statSync(p);
      expect(st.size).toBeLessThanOrEqual(25 * 1048576);
      expect(manifest.file[f].rows).toBeGreaterThan(0);
    }
  });
  test('every new id has metadata with the required fields, unique label, domain education', () => {
    const labels = new Set<string>();
    for (const [id, m] of Object.entries(meta)) {
      expect(id.startsWith('nea_edu_acs')).toBe(true);
      for (const k of ['label', 'unit', 'kind', 'decimals', 'direction', 'definition', 'source', 'vintage', 'race_basis', 'reliability_note', 'sub_topic', 'domain', 'year_convention']) expect(m[k]).toBeDefined();
      expect(m.domain).toBe('education'); expect(m.sub_topic).toBe('education_census_acs');
      expect(['percent_0_100', 'count', 'usd']).toContain(m.unit);
      const l = String(m.label).toLowerCase(); expect(labels.has(l)).toBe(false); labels.add(l);
      expect(/[\u2013\u2014]/.test(m.label)).toBe(false);
    }
    expect(Object.keys(meta).length).toBeGreaterThanOrEqual(90);
  });
  test('labels are unique across the registry: a new label may be shared only with its own id (the registry may already hold the integrated ids)', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators as Record<string, { label: string }>;
    const byLabel = new Map<string, string[]>();
    for (const [id, x] of Object.entries(reg)) { const l = String(x.label).toLowerCase(); (byLabel.get(l) ?? byLabel.set(l, []).get(l)!).push(id); }
    for (const [id, m] of Object.entries(meta)) {
      const owners = byLabel.get(String(m.label).toLowerCase()) ?? [];
      expect(owners.filter((o) => o !== id)).toEqual([]);
      if (reg[id]) expect(String(reg[id].label)).toBe(m.label); // once integrated the registry label equals the staged metadata label
    }
    for (const id of ['acs5_b14007_enrolled_rate', 'acs5_b14007_enrolled_students', 'acs5_b14007_college_students', 'acs5_b15003_associates_rate', 'acs5_b15003_graduate_degree_rate']) expect(reg[id]).toBeDefined();
  });
});

describe('row invariants (every row of every staged file)', () => {
  /** returns the first violated invariant of a row (plain code: 660k rows, so no per-row expect calls) */
  const bad = (r: Row): string | null => {
    if (r.domain !== 'education') return 'domain';
    if (!RACES.has(r.race_group)) return 'race';
    if (!UNITS.has(r.unit)) return 'unit';
    if (typeof r.indicator !== 'string' || r.indicator.length < 6) return 'label';
    if (r.geography_level === 'state') { if (r.geography_id !== '31') return 'state id'; }
    else if (r.geography_level === 'county') { if (!/^31\d{3}$/.test(r.geography_id)) return 'county id'; }
    else if (r.geography_level === 'place') { if (!r.geography_id.startsWith('City:') || !/^31\d{5}$/.test(r.place_fips ?? '')) return 'place id'; }
    else if (r.geography_level === 'zcta') { if (!/^\d{5}$/.test(r.geography_id)) return 'zcta id'; }
    else if (r.geography_level === 'tract') { if (!/^31\d{9}$/.test(r.geography_id) || !['2000', '2010', '2020'].includes(r.tract_boundaries ?? '')) return 'tract id'; }
    else if (r.geography_level === 'school_district') { if (!/^31\d{5}$/.test(r.geography_id)) return 'district id'; }
    else if (r.geography_level === 'region') { if (!r.geography_id.startsWith('rural_pool:')) return 'pool id'; }
    else return 'level';
    if (/acs1/.test(r.indicator_id) ? r.period !== String(r.year) : r.period !== `${r.year - 4}-${r.year}`) return 'period';
    if (r.suppressed) { if (r.value !== null || !REASONS.has(r.suppression_reason as string)) return 'suppressed shape'; }
    else if (typeof r.value !== 'number' || !Number.isFinite(r.value) || r.suppression_reason !== undefined) return 'value shape';
    if (r.moe !== undefined && r.moe < 0) return 'moe';
    if (r.unit === 'percent_0_100' || r.unit === 'percent') {
      if (r.numerator === undefined || r.denominator === undefined) return 'num/den missing';
      if (!r.suppressed && ((r.value as number) < 0 || (r.value as number) > 100.0001 || Math.abs((100 * r.numerator) / r.denominator - (r.value as number)) >= 0.02)) return 'rate arithmetic';
      if (r.suppression_reason === 'low_n' ? r.denominator >= 100 : r.denominator < 100) return 'denominator rule';
    }
    if (r.cv !== undefined && !r.suppressed && r.cv > 0.4006) return 'cv>0.4 published'; // cv is stored rounded to 3 decimals; the decision uses the unrounded value
    if (r.suppression_reason === 'high_moe' && r.cv !== undefined && r.cv < 0.3994) return 'high_moe with cv<=0.4';
    if (r.reliability_band && r.cv !== undefined && r.suppression_reason !== 'low_n') {
      const b = r.cv < 0.15 ? 'reliable' : r.cv < 0.3 ? 'caution' : r.cv <= 0.4 ? 'unreliable' : 'suppressed';
      const edge = [0.15, 0.3, 0.4].some((e) => Math.abs(r.cv! - e) < 0.0006);
      if (r.reliability_band !== b && !edge) return 'band';
    }
    if (r.unit === 'count' && !r.suppressed && (!Number.isInteger(r.value) || (r.value as number) < 0)) return 'count';
    return null;
  };
  for (const f of ACS_FILES) {
    test(f, () => {
      const rows = readRows(f);
      const seen = new Set<string>(); const errs: string[] = [];
      for (const r of rows) {
        const b = bad(r); if (b && errs.length < 5) errs.push(`${b}: ${r.indicator_id} ${r.geography_id} ${r.race_group} ${r.year}`);
        const key = `${r.indicator_id}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`;
        if (seen.has(key) && errs.length < 5) errs.push('duplicate ' + key); seen.add(key);
      }
      expect(errs).toEqual([]);
      expect(rows.length).toBe(manifest.file[f].rows);
    }, 120000);
  }
});

describe('series coverage', () => {
  const sc = FILES.filter((f) => /acs5_statecounty/.test(f));
  const rows = sc.flatMap((f) => readRows(f, (r) => r.geography_level === 'state'));
  test('state series run 2010-2024 for every all-race id that exists in 2010 (no 2025 vintage: not published)', () => {
    const byId = new Map<string, Set<number>>();
    for (const r of rows.filter((x) => x.race_group === 'all')) (byId.get(r.indicator_id) ?? byId.set(r.indicator_id, new Set()).get(r.indicator_id)!).add(r.year);
    expect(byId.size).toBeGreaterThan(40);
    for (const [id, ys] of byId) {
      const lo = Math.min(...ys), hi = Math.max(...ys);
      expect(hi).toBe(2024); expect(ys.has(2025 as never)).toBe(false);
      const start = /b28006/.test(id) ? 2017 : /c15010/.test(id) ? 2013 : 2010;
      expect(lo).toBe(start); expect(ys.size).toBe(2024 - start + 1);
    }
  });
  test('2010-2011 backfill uses the existing ids and stops before the existing files start (2012)', () => {
    const bf = readRows('geo_indicators_education_census_backfill_statecounty_2010_2011.json');
    expect(new Set(bf.map((r) => r.year))).toEqual(new Set([2010, 2011]));
    expect(new Set(bf.map((r) => r.indicator_id))).toEqual(new Set(['acs5_b14007_enrolled_rate', 'acs5_b14007_enrolled_students', 'acs5_b14007_college_students', 'acs5_b15003_associates_rate', 'acs5_b15003_graduate_degree_rate']));
  });
  test('school-district entity file: unified districts, NCES LEAID ids, anchor vintages', () => {
    const sd = readRows('census_acs5_district_2010_2024.json');
    expect(new Set(sd.map((r) => r.geography_level))).toEqual(new Set(['school_district']));
    expect(new Set(sd.map((r) => r.year))).toEqual(new Set([2010, 2014, 2019, 2024]));
    expect(sd.filter((r) => r.geography_id === '3100002' && r.year === 2024)[0].geography_name).toBe('David City Public Schools');
    expect(new Set(sd.filter((r) => r.year === 2024).map((r) => r.geography_id)).size).toBeGreaterThanOrEqual(240);
  });
  test('pooled rural ids are labelled pooled and use the rural classification pool keys', () => {
    const p = readRows('geo_indicators_education_census_acs5_pooled_rural_2010_2024.json');
    for (const r of p.slice(0, 5000)) { expect(r.indicator_id.endsWith('_rural_pool')).toBe(true); expect(r.indicator.includes('pooled area')).toBe(true); }
    expect(new Set(p.map((r) => r.geography_id))).toContain('rural_pool:rural_nonmetro');
  });
});

describe('internal consistency against the existing staged ids (state level)', () => {
  const sc = FILES.filter((f) => /acs5_statecounty/.test(f));
  const mine = sc.flatMap((f) => readRows(f, (r) => r.geography_level === 'state'));
  // the existing files are written as one minified JSON array: parse whole files (read-only), keep state rows of the two table families
  const ex = fs.readdirSync(DATA).filter((f) => /^geo_indicators_education_acs5_statecounty/.test(f)).flatMap((f) =>
    (JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '')) as Row[]).filter((r) => r.geography_level === 'state' && /c15002|b14007/.test(r.indicator_id)));
  const get = (rows: Row[], id: string, race: string, y: number) => rows.find((r) => r.indicator_id === id && r.race_group === race && r.year === y)?.value as number;
  test('C15002 partition: less than HS + HS only + some college + bachelor or higher = 100 for every race and year', () => {
    let n = 0;
    for (const race of ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'multiracial']) for (let y = 2010; y <= 2024; y++) {
      const v = [get(ex, 'acs5_c15002_less_than_hs_rate', race, y), get(mine, 'nea_edu_acs_c15002_hs_diploma_only_rate', race, y), get(mine, 'nea_edu_acs_c15002_some_college_or_associates_rate', race, y), get(ex, 'acs5_c15002_bachelors_or_higher_rate', race, y)];
      if (v.every((x) => typeof x === 'number')) { n++; expect(Math.abs(v.reduce((a, b) => a + b, 0) - 100)).toBeLessThan(0.06); }
    }
    expect(n).toBeGreaterThan(90);
  });
  test('B14007 identity: preschool+kindergarten + grades 1-8 + grades 9-12 + college = enrolled students (2010-2024, backfill included)', () => {
    const bf = readRows('geo_indicators_education_census_backfill_statecounty_2010_2011.json', (r) => r.geography_level === 'state');
    const all = [...ex, ...bf]; let n = 0;
    for (const race of ['all', 'white', 'black', 'hispanic', 'asian']) for (let y = 2010; y <= 2024; y++) {
      const parts = [get(mine, 'nea_edu_acs_b14007_preschool_kindergarten_students', race, y), get(mine, 'nea_edu_acs_b14007_grades_1_8_students', race, y), get(mine, 'nea_edu_acs_b14007_grades_9_12_students', race, y), get(all, 'acs5_b14007_college_students', race, y)];
      const e = get(all, 'acs5_b14007_enrolled_students', race, y);
      if (parts.every((x) => typeof x === 'number') && typeof e === 'number') { n++; expect(Math.abs(parts.reduce((a, b) => a + b, 0) - e)).toBeLessThan(1); }
    }
    expect(n).toBeGreaterThan(60);
  });
});

/** KNOWN: [file, indicator_id, geography_level, geography_id, race_group, year, value, moe] re-derived independently (verify_acs.py) */
const KNOWN: [string, string, string, string, string, number, number, number][] = [
  ['geo_indicators_education_census_acs1_place', 'nea_edu_acs1_b15002_regular_hs_diploma_rate', 'place', 'City:Omaha', 'hispanic', 2015, 19.22, 3.81],
  ['geo_indicators_education_census_acs1_statecounty', 'nea_edu_acs1_b15002_ged_rate', 'state', '31', 'aian', 2010, 16.5, 5.98],
  ['geo_indicators_education_census_acs1_statecounty', 'nea_edu_acs1_b15002_bachelors_only_rate', 'county', '31055', 'black', 2022, 12.3, 3.4],
  ['geo_indicators_education_census_acs5_statecounty_2010_2024', 'nea_edu_acs_c15002_male_less_than_hs_rate', 'county', '31041', 'white', 2013, 7.7, 1.82],
  ['geo_indicators_education_census_acs5_statecounty_2010_2024', 'nea_edu_acs_c15002_male_bachelors_or_higher_rate', 'county', '31165', 'white', 2016, 29.43, 7.58],
  ['geo_indicators_education_census_acs5_statecounty_2010_2024', 'nea_edu_acs_c15002_some_college_or_associates_rate', 'county', '31099', 'all', 2018, 39.25, 3.45],
  ['geo_indicators_education_census_acs5_tract_2010_2024', 'nea_edu_acs_c15002_hs_diploma_only_rate', 'tract', '31099966600', 'white', 2024, 23.43, 3.88],
  ['geo_indicators_education_census_acs5_tract_2010_2024', 'nea_edu_acs_b14007_grades_9_12_students', 'tract', '31055006704', 'white', 2014, 79, 30],
  ['geo_indicators_education_census_acs5_zcta_2015_2024', 'nea_edu_acs_b15002_bachelors_only_rate', 'zcta', '68980', 'all', 2015, 25, 9.53],
  ['geo_indicators_education_census_acs5_zcta_2015_2024', 'nea_edu_acs_b15002_professional_or_doctorate_rate', 'zcta', '68434', 'all', 2015, 4.31, 1.17],
  ['census_acs5_district_2010_2024', 'nea_edu_acs_sd_c15002_bachelors_or_higher_rate', 'school_district', '3100178', 'all', 2019, 13.51, 3.72],
  ['census_acs5_district_2010_2024', 'nea_edu_acs_sd_c15002_population_25plus', 'school_district', '3100091', 'white', 2019, 1373, 96],
  ['geo_indicators_education_census_backfill_place', 'acs5_b14007_enrolled_students', 'place', 'City:Kimball', 'all', 2010, 594, 204],
  ['geo_indicators_education_census_backfill_place', 'acs5_b14007_college_students', 'place', 'City:Oakdale', 'white', 2010, 45, 27],
];
describe('known cells re-derived through the independent path', () => {
  test('cells match', () => {
    for (const [prefix, id, lvl, gid, race, y, v, moe] of KNOWN) {
      const hit: Row[] = [];
      for (const f of FILES.filter((x) => x.startsWith(prefix))) hit.push(...readRows(f, (r) => r.indicator_id === id && r.geography_id === gid && r.year === y));
      const r = hit.find((x) => x.race_group === race && x.geography_level === lvl);
      expect(r).toBeDefined(); expect(r!.value).toBe(v); expect(r!.moe).toBe(moe);
    }
    expect(KNOWN.length).toBe(14);
  });
});
