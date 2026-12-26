/**
 * topic-environment regression tests (staged files and fixtures only; no network).
 *
 * The staged files (public/data/geo_indicators_environment_*.json, written by scripts/data-pull/environment/*.py) must satisfy:
 *  - structure: required fields, canonical race slugs, geography ids that exist in geo_crosswalk, unique (indicator, geo, year, race) keys, allowed units
 *  - semantics: a null value is flagged suppressed with a reason and is never 0; percent/percentile in 0-100, proportion in 0-1, counts non-negative integers
 *  - arithmetic: derived shares equal numerator / denominator x 100; race groups are never summed (the 'all' denominator is its own ACS total)
 *  - anchors confirmed against the live sources by scripts/data-pull/environment/verify_env.py (FEMA NRI Douglas County, derived Nebraska race exposure)
 *  - metadata: every staged id of the files this session owns has registry-style metadata (unit, direction, definition, source), ids avoid the words
 *    lib/canonical/units.ts inferUnit() misreads, and labels are unique within the topic and against the existing registry (finding stat-datawriter-15)
 *  - the Python unit tests run as part of this file when python is available
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const PREFIX = 'geo_indicators_environment_';
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'count', 'index', 'zscore', 'quintile', 'percentile', 'percent_change', 'rate', 'ratio', 'years']);
const OWN = /^geo_indicators_environment_(fema_|cdc_|epa_airdata|epa_airtox|usdm_|derived_|noaa_|doe_)/;

type Row = {
  indicator_id: string; indicator: string; domain: string; geography_id: string; geography_level: string; geography_name: string; race_group: string;
  value: number | null; unit: string; year: number; suppressed: boolean; suppression_reason?: string; numerator?: number | null; denominator?: number | null;
  moe?: number | null; per?: string; rating?: string; derived?: boolean; group_population?: number;
};
const files = fs.readdirSync(DATA).filter((f) => f.startsWith(PREFIX) && f.endsWith('.json') && OWN.test(f) && !f.endsWith('_suppressed.json')).sort();
const cache: Record<string, Row[]> = {};
const rowsOf = (f: string) => (cache[f] ??= JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')));
// stat-datawriter's split-suppressed step moves value-less rows of a registered file into <file>_suppressed.json (same folder, never registered): read both when a test needs the suppressed cells
const rowsAll = (f: string) => rowsOf(f).concat(fs.existsSync(path.join(DATA, f.replace(/\.json$/, '_suppressed.json'))) ? rowsOf(f.replace(/\.json$/, '_suppressed.json')) : []);
const xw = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')) as { geography_id: string; geography_type: string }[];
const ids = (t: string) => new Set(xw.filter((x) => x.geography_type === t).map((x) => x.geography_id));
const COUNTY = ids('county'), TRACT = ids('tract'), ZCTA = ids('zcta');
const PLACE = new Set((JSON.parse(fs.readFileSync(path.join(DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')) as { city_id: string }[]).map((b) => b.city_id));
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'environment_indicator_metadata.json'), 'utf8')) as Record<string, any>;

const firstViolations = (rows: Row[], pred: (r: Row) => boolean, n = 5) => rows.filter(pred).slice(0, n).map((r) => `${r.indicator_id}|${r.geography_id}|${r.year}|${r.race_group}|${r.value}`);

describe('staged environment files exist for every source family', () => {
  const need = ['fema_nri_county', 'fema_nri_tract', 'cdc_svi_county', 'cdc_svi_tract', 'cdc_air_county', 'cdc_air_tract_2001_2008', 'cdc_air_tract_2009_2015', 'cdc_air_tract_2016_2022',
    'cdc_eji_tract_2022', 'cdc_eji_tract_2024_ranks', 'cdc_eji_tract_2024_values', 'epa_airdata_county', 'epa_airtoxscreen_county', 'epa_airtoxscreen_tract', 'epa_airtoxscreen_county_hist', 'doe_lead_energy_place', 'fema_openfema_county', 'fema_openfema_zcta', 'fema_openfema_tract',
    'usdm_county', 'noaa_storm_county', 'noaa_climate_county', 'doe_lead_energy_county', 'doe_lead_energy_tract',
    'derived_race_exposure_county', 'derived_race_exposure_state'];
  test.each(need)('%s', (n) => expect(files).toContain(`${PREFIX}${n}.json`));
  test('every file is at most 25 MB', () => {
    for (const f of files) expect(fs.statSync(path.join(DATA, f)).size).toBeLessThanOrEqual(25 * 1024 * 1024);
  });
});

describe.each(files)('structure and semantics of %s', (f) => {
  const rows = () => rowsOf(f);
  test('required fields, domain, race slug, allowed unit, finite or null value', () => {
    const r = rows();
    expect(r.length).toBeGreaterThan(0);
    expect(firstViolations(r, (x) => !x.indicator_id || !x.indicator || x.domain !== 'environmental_health' || !x.geography_id || !x.geography_name || !Number.isInteger(x.year))).toEqual([]);
    expect(firstViolations(r, (x) => !RACES.has(x.race_group))).toEqual([]);
    expect(firstViolations(r, (x) => !UNITS.has(x.unit))).toEqual([]);
    expect(firstViolations(r, (x) => x.value !== null && !Number.isFinite(x.value))).toEqual([]);
  });
  test('geography ids exist in geo_crosswalk and match the level', () => {
    const r = rows();
    const set: Record<string, Set<string> | null> = { county: COUNTY, tract: TRACT, zcta: ZCTA, state: new Set(['31']), place: PLACE };
    expect(firstViolations(r, (x) => !set[x.geography_level] || !set[x.geography_level]!.has(x.geography_id))).toEqual([]);
  });
  test('no duplicate (indicator, geography, year, race) keys', () => {
    const seen = new Set<string>();
    const dup: string[] = [];
    for (const x of rows()) {
      const k = `${x.indicator_id}|${x.geography_id}|${x.year}|${x.race_group}`;
      if (seen.has(k)) dup.push(k);
      seen.add(k);
    }
    expect(dup.slice(0, 5)).toEqual([]);
  });
  test('a null value is suppressed with a reason; a published value is never flagged suppressed', () => {
    const r = rows();
    expect(firstViolations(r, (x) => x.value === null && !x.suppressed)).toEqual([]);
    expect(firstViolations(r, (x) => x.value === null && !x.suppression_reason)).toEqual([]);
    expect(firstViolations(r, (x) => x.value !== null && x.suppressed)).toEqual([]);
  });
  test('ranges by unit: percent/percentile 0-100, proportion 0-1, count and usd non-negative, counts are integers', () => {
    const r = rows();
    expect(firstViolations(r, (x) => x.value !== null && (x.unit === 'percent_0_100' || x.unit === 'percentile') && (x.value < 0 || x.value > 100.0001))).toEqual([]);
    expect(firstViolations(r, (x) => x.value !== null && x.unit === 'proportion' && (x.value < 0 || x.value > 1.0001))).toEqual([]);
    expect(firstViolations(r, (x) => x.value !== null && (x.unit === 'count' || x.unit === 'usd') && x.value < 0)).toEqual([]);
    expect(firstViolations(r, (x) => x.value !== null && x.unit === 'count' && !Number.isInteger(x.value))).toEqual([]);
  });
  test('a rate-unit row carries its `per` text (concentrations and risks are not bare numbers)', () => {
    expect(firstViolations(rows(), (x) => x.unit === 'rate' && !x.per)).toEqual([]);
  });
});

describe('arithmetic of derived and share rows', () => {
  test('derived race-exposure shares equal numerator / denominator x 100; the denominator is the group population', () => {
    const r = rowsOf(`${PREFIX}derived_race_exposure_county.json`).concat(rowsOf(`${PREFIX}derived_race_exposure_state.json`)).filter((x) => x.indicator_id.endsWith('_share_by_race') && x.value !== null);
    expect(r.length).toBeGreaterThan(1000);
    expect(firstViolations(r, (x) => Math.abs((100 * (x.numerator as number)) / (x.denominator as number) - (x.value as number)) > 1e-3 * Math.max(1, x.value as number))).toEqual([]);
    expect(firstViolations(r, (x) => x.group_population !== x.denominator)).toEqual([]);
  });
  test('cells with a group population under 100 are suppressed, never shown', () => {
    const r = rowsAll(`${PREFIX}derived_race_exposure_county.json`);
    expect(firstViolations(r, (x) => (x.denominator as number) < 100 && x.value !== null)).toEqual([]);
    const suppressed = r.filter((x) => x.value === null);
    expect(suppressed.length).toBeGreaterThan(0);
    expect([...new Set(suppressed.map((x) => x.suppression_reason))].sort()).toEqual(['group_population_under_100', 'high_moe']);
  });
  test('AQI good-day percent equals good days / days with an AQI', () => {
    const r = rowsOf(`${PREFIX}epa_airdata_county.json`).filter((x) => x.indicator_id === 'nea_env_aqi_good_days_pct');
    expect(r.length).toBeGreaterThan(300);
    expect(firstViolations(r, (x) => Math.abs((100 * (x.numerator as number)) / (x.denominator as number) - (x.value as number)) > 1e-2)).toEqual([]);
  });
  test('NFIP penetration: published value = contracts / structures, the 19 counties FEMA leaves blank are suppressed, not zero', () => {
    const r = rowsAll(`${PREFIX}fema_openfema_county.json`).filter((x) => x.indicator_id === 'nea_env_nfip_penetration');
    expect(r).toHaveLength(93);
    expect(r.filter((x) => x.value === null)).toHaveLength(19);
    expect(firstViolations(r, (x) => x.value !== null && Math.abs((x.numerator as number) / (x.denominator as number) - (x.value as number)) > 1e-5)).toEqual([]);
  });
  test('the all-race group count is its own ACS total, not the sum of overlapping groups', () => {
    const r = rowsOf(`${PREFIX}derived_race_exposure_state.json`).filter((x) => x.indicator_id === 'nea_env_pm25_exposure_by_race' && x.year === 2022);
    const by = Object.fromEntries(r.map((x) => [x.race_group, x.denominator as number]));
    expect(by.all).toBe(1958939);
    const sum = (['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'] as const).reduce((a, g) => a + by[g], 0);
    expect(sum).toBeGreaterThan(by.all); // Hispanic overlaps the race-alone groups: summing would double count
  });
});

describe('provenance anchors (values confirmed against the live source by verify_env.py)', () => {
  test('FEMA NRI v1.20: Douglas County risk score, rating, expected annual loss', () => {
    const r = rowsOf(`${PREFIX}fema_nri_county.json`).filter((x) => x.geography_id === '31055');
    const get = (id: string) => r.find((x) => x.indicator_id === id)!;
    expect(get('nea_env_nri_risk_score').value).toBeCloseTo(95.865, 2);
    expect(get('nea_env_nri_risk_score').rating).toBe('Relatively High');
    expect(get('nea_env_nri_eal_total').value).toBeCloseTo(233918866.79, 0);
    expect(get('nea_env_nri_tornado_eal').value).toBeGreaterThan(60_000_000);
  });
  test('NRI: a tract with no expected loss keeps a real $0, a "No Rating" score is null with a reason', () => {
    const t = rowsAll(`${PREFIX}fema_nri_tract.json`);
    expect(t.filter((x) => x.rating === 'No Expected Annual Losses' && x.value === 0).length).toBeGreaterThan(0);
    const nr = t.filter((x) => x.suppression_reason === 'nri_no_rating');
    expect(nr.length).toBeGreaterThan(0);
    expect(firstViolations(nr, (x) => x.value !== null)).toEqual([]);
  });
  test('derived Nebraska residents: share in high NRI-risk tracts, all groups and Black', () => {
    const r = rowsOf(`${PREFIX}derived_race_exposure_state.json`).filter((x) => x.indicator_id === 'nea_env_nri_high_risk_share_by_race');
    const v = (g: string) => r.find((x) => x.race_group === g)!.value as number;
    expect(v('all')).toBeCloseTo(22.0273, 2);
    expect(v('black')).toBeCloseTo(5.8924, 2);
    expect(v('aian')).toBeCloseTo(41.29, 1);
  });
  test('CDC SVI ranks are within Nebraska: overall rank spans 0 to 100 in every release', () => {
    for (const lv of ['county', 'tract']) {
      const r = rowsOf(`${PREFIX}cdc_svi_${lv}.json`).filter((x) => x.indicator_id === 'nea_env_svi_overall' && x.value !== null);
      for (const y of [2010, 2014, 2016, 2018, 2020, 2022]) {
        const v = r.filter((x) => x.year === y).map((x) => x.value as number);
        expect(Math.min(...v)).toBe(0);
        expect(Math.max(...v)).toBe(100);
      }
    }
  });
});

describe('2010 back-fill (user directive 2026-12-24): years present and measured values', () => {
  test('SVI reaches 2010, AirToxScreen history covers the five assessments with tract files, LEAD has 2018 and 2022', () => {
    const yrs = (f: string, id: string) => [...new Set(rowsOf(`${PREFIX}${f}.json`).filter((x) => x.indicator_id === id).map((x) => x.year))].sort();
    expect(yrs('cdc_svi_tract', 'nea_env_svi_overall')).toEqual([2010, 2014, 2016, 2018, 2020, 2022]);
    expect(yrs('epa_airtoxscreen_tract', 'nea_env_airtox_cancer_risk_total')).toEqual([2011, 2014, 2017, 2018, 2019]);
    expect(yrs('epa_airtoxscreen_county_hist', 'nea_env_airtox_resp_hazard_index')).toEqual([2011, 2014, 2017, 2018, 2019]);
    expect(yrs('doe_lead_energy_tract', 'nea_env_energy_burden')).toEqual([2018, 2022]);
    expect(yrs('doe_lead_energy_place', 'nea_env_energy_burden')).toEqual([2018]);
    expect(Math.max(...yrs('epa_airdata_county', 'nea_env_aqi_median'))).toBe(2026);
  });
  test('historic AirToxScreen: every tract and county present each assessment year; respiratory hazard index has no negative value', () => {
    const t = rowsOf(`${PREFIX}epa_airtoxscreen_tract.json`).filter((x) => x.indicator_id === 'nea_env_airtox_cancer_risk_total');
    for (const y of [2011, 2014, 2017, 2018, 2019]) expect(t.filter((x) => x.year === y)).toHaveLength(532);
    const c = rowsOf(`${PREFIX}epa_airtoxscreen_county_hist.json`).filter((x) => x.indicator_id === 'nea_env_airtox_cancer_risk_total');
    for (const y of [2011, 2014, 2017, 2018, 2019]) expect(c.filter((x) => x.year === y)).toHaveLength(93);
    expect(firstViolations(rowsOf(`${PREFIX}epa_airtoxscreen_tract.json`), (x) => x.value !== null && x.value < 0)).toEqual([]);
  });
});

describe('metadata', () => {
  const staged = new Map<string, string>();
  for (const f of files) for (const x of rowsOf(f)) if (!staged.has(x.indicator_id)) staged.set(x.indicator_id, x.indicator);
  test('every staged id has metadata with unit, direction, definition and source', () => {
    const missing = [...staged.keys()].filter((i) => !meta[i]);
    expect(missing).toEqual([]);
    for (const [id, m] of Object.entries(meta)) {
      expect(UNITS.has(m.unit)).toBe(true);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.definition && m.source && m.label).toBeTruthy();
      expect(id.startsWith('nea_env_')).toBe(true);
    }
  });
  test('count, index, ratio ids are not comparable across races; derived race series are flagged derived', () => {
    for (const m of Object.values(meta)) if (['count', 'index', 'ratio'].includes(m.unit)) expect(m.comparableAcrossRaces).toBe(false);
    for (const [id, m] of Object.entries(meta)) if (id.endsWith('_by_race')) expect(m.derived).toBe(true);
  });
  test('ids avoid the words lib/canonical/units.ts inferUnit() misreads', () => {
    const bad = [...staged.keys()].filter((i) => /income|wage|earning|salary|revenue|mortality|incarcera|rate_per_100k|dlrs/.test(i));
    expect(bad).toEqual([]);
  });
  test('labels are unique within the topic and do not collide with an existing registry label (stat-datawriter-15)', () => {
    const seen = new Map<string, string>();
    for (const [id, m] of Object.entries(meta)) {
      const k = String(m.label).toLowerCase();
      expect(seen.has(k) ? `${k} used by ${seen.get(k)} and ${id}` : 'ok').toBe('ok');
      seen.set(k, id);
    }
    const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators as Record<string, { label?: string; hidden?: boolean }>;
    const taken = new Map<string, string>();
    for (const [id, e] of Object.entries(reg)) if (e.label && !id.startsWith('nea_env_')) taken.set(e.label.toLowerCase(), id);
    const clash = [...seen.entries()].filter(([k]) => taken.has(k)).map(([k, id]) => `${id} vs ${taken.get(k)}`);
    expect(clash).toEqual([]);
  });
});

describe('python unit tests', () => {
  const py = spawnSync('python', ['--version'], { encoding: 'utf8' });
  const has = py.status === 0;
  (has ? test : test.skip)('scripts/data-pull/environment/test_environment.py passes', () => {
    const r = spawnSync('python', ['-I', path.join(ROOT, 'scripts', 'data-pull', 'environment', 'test_environment.py')], { encoding: 'utf8', cwd: ROOT });
    expect(r.stderr + r.stdout).toMatch(/OK/);
    expect(r.status).toBe(0);
  });
});

describe('batch 2 gate fixes (2026-12-24): years, zero-percent rule, scales', () => {
  test('no shard-bound file carries a year before 1990; the long history sits in unregistered *_history_download.json files', () => {
    for (const f of files) expect(firstViolations(rowsOf(f), (x) => x.year < 1990)).toEqual([]);
    const hist = fs.readdirSync(DATA).filter((f) => /^environment_.*_history_download\.json$/.test(f));
    expect(hist.length).toBeGreaterThan(0);
    for (const f of hist) {
      expect(fs.statSync(path.join(DATA, f)).size).toBeLessThanOrEqual(25 * 1024 * 1024);
      const r = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
      expect(r.every((x) => x.year < 1990 && x.indicator_id.startsWith('nea_env_'))).toBe(true);
    }
    expect(hist).toContain('environment_noaa_climate_county_history_download.json');
  });
  test('ZERO_PCT_HIGH_MOE: no unsuppressed percent of exactly 0 with MOE above 9 points', () => {
    const bad: string[] = [];
    for (const f of files) for (const x of rowsOf(f)) {
      if (x.value !== 0 || x.suppressed || typeof x.moe !== 'number') continue;
      const pts = x.unit === 'percent_0_100' ? x.moe : x.unit === 'proportion' ? x.moe * 100 : null;
      if (pts !== null && pts > 9) bad.push(`${f}|${x.indicator_id}|${x.geography_id}|${x.year}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
  test('derived zero-percent cells with high MOE are suppressed with reason high_moe and keep numerator and denominator', () => {
    const r = rowsAll(`${PREFIX}derived_race_exposure_county.json`).filter((x) => x.suppression_reason === 'high_moe');
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) { expect(x.value).toBeNull(); expect(x.suppressed).toBe(true); expect(x.denominator).toBeGreaterThan(0); }
  });
  test('private well share is a percent (0-100), not a 0-1 fraction', () => {
    const v = rowsOf(`${PREFIX}water_epht_wells_tract.json`).filter((x) => x.indicator_id === 'nea_env_water_well_share' && x.value !== null).map((x) => x.value as number);
    expect(v.length).toBeGreaterThan(400);
    expect(Math.max(...v)).toBeLessThanOrEqual(100);
    expect(Math.max(...v)).toBeGreaterThan(50);
  });
  test('PM2.5 top-quintile share: one scale in every year (all residents about 20 percent), fixed-cut series retired', () => {
    const r = rowsOf(`${PREFIX}derived_race_exposure_state.json`);
    expect(r.some((x) => x.indicator_id === 'nea_env_pm25_above_standard_share_by_race')).toBe(false);
    const all = r.filter((x) => x.indicator_id === 'nea_env_pm25_top_quintile_tract_share_by_race' && x.race_group === 'all' && x.value !== null);
    expect(all.length).toBe(13);
    for (const x of all) { expect(x.value as number).toBeGreaterThan(10); expect(x.value as number).toBeLessThan(35); }
  });
});

