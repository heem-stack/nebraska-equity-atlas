/**
 * topic-vital-deaths: invariants and verified anchor values for the staged vital-statistics / deaths files
 * (public/data/geo_indicators_health_vital_deaths_*.json, written only by scripts/data-pull/vital_deaths/*).
 * No network: anchors are values re-pulled through an independent code path on 2026-12-23 (scripts/data-pull/vital_deaths/verify_vital_deaths.py).
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

type Row = {
  indicator_id: string; indicator: string; geography_id: string; geography_level: string; race_group: string; year: number | string; value: number | null; unit: string;
  suppressed: boolean; suppression_reason?: string; numerator?: number; denominator?: number; ci_low?: number; ci_high?: number; quality_flag?: string; cluster_id?: string; period?: string;
};
const FILES = fs.readdirSync(DATA).filter((f) => f.startsWith('geo_indicators_health_vital_deaths_') && f.endsWith('.json')).sort();
const rowsOf = (f: string): Row[] => readJson(path.join(DATA, f));
const ALL: Record<string, Row[]> = Object.fromEntries(FILES.map((f) => [f, rowsOf(f)]));
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const UNITS: Record<string, [number, number]> = { rate_per_100k: [0, 100000], count: [0, Infinity], years: [0, 130], percent_0_100: [0, 100], rate: [0, Infinity] };
const crosswalk = readJson(path.join(DATA, 'geo_crosswalk.json')) as { geography_id: string; geography_type: string }[];
const TRACTS = new Set(crosswalk.filter((x) => x.geography_type === 'tract').map((x) => x.geography_id));
const COUNTIES = new Set(crosswalk.filter((x) => x.geography_type === 'county').map((x) => x.geography_id));
const meta: Record<string, any> = {};
for (const f of fs.readdirSync(MAN).filter((x) => /^health_vital_deaths_.*_indicator_metadata\.json$/.test(x))) Object.assign(meta, readJson(path.join(MAN, f)));
const idsInData = new Set(Object.values(ALL).flatMap((rs) => rs.map((r) => r.indicator_id)));
// ids that extend existing registry entries (nea_health_chr_*) carry no new metadata
const extendsExisting = (id: string) => id.startsWith('nea_health_chr_');

describe('topic-vital-deaths staged files: row invariants', () => {
  test('the expected files exist and are not empty', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(11);
    for (const f of FILES) expect(ALL[f].length).toBeGreaterThan(0);
  });

  test.each(FILES)('%s: shape, units, geography, race, suppression', (f) => {
    const bad: string[] = [];
    const keys = new Set<string>();
    for (const r of ALL[f]) {
      const k = [r.indicator_id, r.geography_level, r.geography_id, r.race_group, String(r.year)].join('|');
      if (keys.has(k)) bad.push('dup ' + k); keys.add(k);
      if (!CANON.has(r.race_group)) bad.push('race ' + r.race_group);
      if (!(r.unit in UNITS)) bad.push('unit ' + r.unit);
      if (r.suppressed) {
        if (r.value !== null) bad.push('suppressed but value present ' + k);
        if (!r.suppression_reason) bad.push('suppressed without reason ' + k);
      } else {
        if (typeof r.value !== 'number' || !Number.isFinite(r.value)) bad.push('non-finite value ' + k);
        else {
          const [lo, hi] = UNITS[r.unit];
          if (r.value < lo || r.value > hi) bad.push(`out of range ${k}=${r.value}`);
          if (r.value <= -999) bad.push('sentinel ' + k);
        }
      }
      if (r.numerator !== undefined && r.denominator !== undefined && r.value !== null && r.unit === 'rate_per_100k' && /fars|traffic/.test(r.indicator_id)) {
        if (Math.abs(r.value - (r.numerator / r.denominator) * 1e5) > 1e-6) bad.push('derived mismatch ' + k);
      }
      if (r.ci_low !== undefined && r.ci_high !== undefined && r.value !== null && (r.value < r.ci_low - 1e-9 || r.value > r.ci_high + 1e-9) && !/alcohol_impaired/.test(r.indicator_id)) bad.push(`value outside CI ${k}`);
      if (r.geography_level === 'state' && r.geography_id !== '31') bad.push('state id ' + r.geography_id);
      if (r.geography_level === 'county' && !COUNTIES.has(r.geography_id)) bad.push('county id ' + r.geography_id);
      if (r.geography_level === 'tract' && !TRACTS.has(r.geography_id)) bad.push('tract id ' + r.geography_id);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  test('no exact-zero count or rate was produced from a suppressed source cell (MIOV and overdose counts of 1-9)', () => {
    const miov = ALL['geo_indicators_health_vital_deaths_miov_state_county_2019_2024.json'].filter((r) => r.indicator_id.endsWith('_deaths') && r.geography_level === 'county');
    const od = ALL['geo_indicators_health_vital_deaths_overdose_2003_2026.json'].filter((r) => r.indicator_id === 'nea_vital_vsrr_overdose_deaths_county');
    for (const r of [...miov, ...od]) if (r.suppressed) expect(r.value).toBeNull();
    // a county with a real zero stays 0 (not suppressed)
    expect(od.some((r) => r.value === 0 && !r.suppressed)).toBe(true);
    expect(od.some((r) => r.suppressed && r.suppression_reason === 'low_n')).toBe(true);
  });

  test('MIOV modeled (Bayesian, 1-9 deaths) rows are flagged and carry an interval; observed rows carry the death count', () => {
    const rows = ALL['geo_indicators_health_vital_deaths_miov_state_county_2019_2024.json'].filter((r) => r.indicator_id.endsWith('_death_rate') && !r.suppressed);
    const modeled = rows.filter((r) => r.quality_flag === 'modeled_bayesian');
    const observed = rows.filter((r) => r.quality_flag === 'observed');
    expect(modeled.length).toBeGreaterThan(0);
    expect(modeled.every((r) => r.numerator === undefined || r.numerator === null)).toBe(true);
    expect(observed.every((r) => typeof r.numerator === 'number' && r.numerator >= 10 || r.numerator === 0)).toBe(true);
  });

  test('tract-group MIOV values are only under tract_group ids and every member tract of a group shares the group value', () => {
    const rows = ALL['geo_indicators_health_vital_deaths_miov_tract_group_2022_2024.json'];
    expect(rows.every((r) => r.indicator_id.includes('_tract_group_') && r.geography_level === 'tract' && !!r.cluster_id)).toBe(true);
    const by = new Map<string, Set<string>>();
    for (const r of rows) { const k = `${r.indicator_id}|${r.cluster_id}|${r.year}`; (by.get(k) ?? by.set(k, new Set()).get(k)!).add(String(r.value)); }
    expect([...by.values()].every((s) => s.size === 1)).toBe(true);
  });

  test('PEP: state deaths equal the sum of the 93 counties for every loaded year; partial years 2010 and 2020 are absent', () => {
    const rows = ALL['geo_indicators_health_vital_deaths_pep_state_county_2011_2024.json'].filter((r) => r.indicator_id === 'nea_vital_pep_deaths');
    const years = [...new Set(rows.map((r) => r.year as number))];
    expect(years).not.toContain(2010); expect(years).not.toContain(2020);
    for (const y of years) {
      const st = rows.find((r) => r.year === y && r.geography_level === 'state')!.value!;
      const sum = rows.filter((r) => r.year === y && r.geography_level === 'county').reduce((a, r) => a + (r.value ?? 0), 0);
      expect(sum).toBe(st);
    }
  });

  test('FARS: state fatalities equal the county sum every year; 93 counties each year', () => {
    const rows = ALL['geo_indicators_health_vital_deaths_fars_state_county_2010_2024.json'].filter((r) => r.indicator_id === 'nea_vital_fars_traffic_fatalities');
    for (const y of new Set(rows.map((r) => r.year as number))) {
      const c = rows.filter((r) => r.year === y && r.geography_level === 'county');
      expect(c).toHaveLength(93);
      expect(c.reduce((a, r) => a + (r.value ?? 0), 0)).toBe(rows.find((r) => r.year === y && r.geography_level === 'state')!.value);
    }
  });

  test('USALEEP tract life expectancy: 532 tracts, 34 without an estimate (null, never 0), values 60-100', () => {
    const t = ALL['geo_indicators_health_vital_deaths_life_expectancy_2010_2021.json'].filter((r) => r.geography_level === 'tract');
    expect(t).toHaveLength(532);
    expect(t.filter((r) => r.suppressed)).toHaveLength(34);
    expect(t.filter((r) => !r.suppressed).every((r) => r.value! > 60 && r.value! < 100)).toBe(true);
  });

  test('CDI: Asian, NHPI and multiracial cells with too few deaths are null; no combined Asian/Pacific Islander group was invented', () => {
    const rows = ALL['geo_indicators_health_vital_deaths_cdi_state_2015_2022.json'];
    expect(rows.some((r) => r.race_group === 'asian' && r.suppressed)).toBe(true);
    expect(rows.every((r) => CANON.has(r.race_group))).toBe(true);
  });
});

describe('topic-vital-deaths: anchor values (verified against the source through an independent path, 2026-12-23)', () => {
  const find = (f: string, id: string, geo: string, race: string, year: number | string) =>
    ALL[f].find((r) => r.indicator_id === id && r.geography_id === geo && r.race_group === race && String(r.year) === String(year))!;
  const CDI = 'geo_indicators_health_vital_deaths_cdi_state_2015_2022.json';
  const PEP = 'geo_indicators_health_vital_deaths_pep_state_county_2011_2024.json';

  test('CDI diabetes death rate 2021: Black 206.5 (169.9-243.1), White 116.1, all 118.8; Black deaths 2022 = 135', () => {
    const b = find(CDI, 'nea_vital_cdi_diabetes_death_rate', '31', 'black', 2021);
    expect([b.value, b.ci_low, b.ci_high]).toEqual([206.5, 169.9, 243.1]);
    expect(find(CDI, 'nea_vital_cdi_diabetes_death_rate', '31', 'white', 2021).value).toBe(116.1);
    expect(find(CDI, 'nea_vital_cdi_diabetes_death_rate', '31', 'all', 2021).value).toBe(118.8);
    expect(find(CDI, 'nea_vital_cdi_diabetes_deaths', '31', 'black', 2022).value).toBe(135);
  });

  test('PEP: Nebraska deaths and crude rate 2021; Douglas County 2022', () => {
    expect(find(PEP, 'nea_vital_pep_deaths', '31', 'all', 2021).value).toBe(19527);
    expect(find(PEP, 'nea_vital_pep_death_rate', '31', 'all', 2021).value).toBeCloseTo(9.9426567316, 8);
    expect(find(PEP, 'nea_vital_pep_deaths', '31055', 'all', 2022).value).toBe(4769);
    expect(find(PEP, 'nea_vital_pep_death_rate', '31055', 'all', 2022).value).toBeCloseTo(8.128321465, 8);
  });

  test('FARS Nebraska 2022 = 244 deaths; NCHS state life expectancy 2020 = 77.7 / 75.2 (male) / 80.3 (female)', () => {
    expect(find('geo_indicators_health_vital_deaths_fars_state_county_2010_2024.json', 'nea_vital_fars_traffic_fatalities', '31', 'all', 2022).value).toBe(244);
    const L = 'geo_indicators_health_vital_deaths_life_expectancy_2010_2021.json';
    expect(find(L, 'nea_vital_nchs_life_expectancy_state', '31', 'all', 2020).value).toBe(77.7);
    expect(find(L, 'nea_vital_nchs_life_expectancy_state_male', '31', 'all', 2020).value).toBe(75.2);
    expect(find(L, 'nea_vital_nchs_life_expectancy_state_female', '31', 'all', 2020).value).toBe(80.3);
  });

  test('COVID-19 deaths by race, Nebraska 2020-2023: White 5148, Black 221, AIAN 53, Hispanic 330 (NCHS final 2023-09-27)', () => {
    const C = 'geo_indicators_health_vital_deaths_counts_state_county_2014_2023.json';
    const v = (race: string) => find(C, 'nea_vital_covid19_deaths_race_state_pooled', '31', race, '2020-2023').value;
    expect([v('white'), v('black'), v('aian'), v('hispanic')]).toEqual([5148, 221, 53, 330]);
  });

  test('Nebraska suicide rate 2022 (MIOV, crude per 100,000) = 15.5 on 306 deaths; Douglas firearm death rate 2022 = 14.8 on 87 deaths', () => {
    const M = 'geo_indicators_health_vital_deaths_miov_state_county_2019_2024.json';
    const s = find(M, 'nea_vital_miov_suicide_death_rate', '31', 'all', 2022);
    expect([s.value, s.numerator]).toEqual([15.5, 306]);
    const f = find(M, 'nea_vital_miov_firearm_death_rate', '31055', 'all', 2022);
    expect([f.value, f.numerator]).toEqual([14.8, 87]);
  });
});

describe('topic-vital-deaths: CHR history (every release, keyed by data window)', () => {
  const H = 'geo_indicators_health_vital_deaths_chr_history_county_2010_2025.json';
  test('row year is the end of the documented window; no window ends before 2010; child mortality age bases are never mixed', () => {
    for (const r of ALL[H]) {
      expect(r.period).toMatch(/^\d{4}-\d{4}$/);
      expect(Number(r.period!.slice(5))).toBe(r.year);
      expect(r.year as number).toBeGreaterThanOrEqual(2010);
    }
    const u18 = ALL[H].filter((r) => r.indicator_id.endsWith('under18_rate')), u20 = ALL[H].filter((r) => r.indicator_id.endsWith('under20_rate'));
    expect(Math.max(...u18.map((r) => r.year as number))).toBeLessThan(Math.min(...u20.map((r) => r.year as number)));
  });
  test('anchor: Douglas County life expectancy, all races, window 2020-2022 = 77.726567974 (CHR 2025 release)', () => {
    const r = ALL[H].find((x) => x.indicator_id === 'nea_vital_chr_life_expectancy' && x.geography_id === '31055' && x.race_group === 'all' && x.period === '2020-2022')!;
    expect(r.value).toBeCloseTo(77.726567974, 8);
  });
  test('a window published by two releases appears once (2022 and 2023 releases repeat windows)', () => {
    const seen = new Set<string>();
    for (const r of ALL[H]) { const k = [r.indicator_id, r.geography_id, r.race_group, r.period].join('|'); expect(seen.has(k)).toBe(false); seen.add(k); }
  });
});

describe('topic-vital-deaths: indicator metadata', () => {
  test('every new indicator id has complete metadata (label sentence case, unit, direction, source, race basis, subtopic)', () => {
    const missing = [...idsInData].filter((id) => !extendsExisting(id) && !meta[id]);
    expect(missing).toEqual([]);
    const bad: string[] = [];
    for (const [id, m] of Object.entries(meta)) {
      if (!idsInData.has(id)) continue;
      if (!m.label || /^[A-Z][a-z]+( [A-Z][a-z]+){2,}( |$)/.test(m.label)) bad.push('label ' + id);
      if (!(m.unit in UNITS)) bad.push('unit ' + id);
      if (!['higher_better', 'lower_better', 'neutral'].includes(m.direction)) bad.push('direction ' + id);
      if (m.unit === 'rate' && !m.per) bad.push('per ' + id);
      if (!m.source || !m.race_basis || !m.subtopic || !m.definition) bad.push('fields ' + id);
      if (m.unit === 'count' && m.comparableAcrossRaces !== false) bad.push('count comparable ' + id);
    }
    expect(bad).toEqual([]);
  });

  test('reader labels are unique across the new ids (no LABEL_DUP)', () => {
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const [id, m] of Object.entries(meta)) { if (!idsInData.has(id)) continue; const l = String(m.label).toLowerCase(); if (seen.has(l)) dup.push(`${id} = ${seen.get(l)}`); seen.set(l, id); }
    expect(dup).toEqual([]);
  });

  test('suppressed-row reason vocabulary is limited to documented values', () => {
    const ok = new Set(['low_n', 'low_data_quality', 'unstable_rate', 'not_estimated', 'api_no_estimate', 'suppressed_by_source', 'not_published', 'weeks_suppressed']);
    const seen = new Set<string>();
    for (const rs of Object.values(ALL)) for (const r of rs) if (r.suppressed) seen.add(r.suppression_reason!);
    expect([...seen].filter((x) => !ok.has(x))).toEqual([]);
  });
});

describe('topic-vital-deaths: python unit tests (suppression, race mapping, WONDER export parser; fixtures only)', () => {
  const py = (script: string) => spawnSync('python', ['-I', '-W', 'ignore', script], { cwd: ROOT, encoding: 'utf8' });
  test('helpers and rules', () => {
    const r = py('scripts/data-pull/vital_deaths/tests/test_vd.py');
    if (r.error) return; // python not installed in this environment
    expect(r.status).toBe(0);
  });
  test('WONDER export ingest parser', () => {
    const r = py('scripts/data-pull/vital_deaths/wonder/test_ingest.py');
    if (r.error) return;
    expect(r.status).toBe(0);
  });
});
