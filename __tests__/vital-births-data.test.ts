/**
 * topic-vital-births regression tests (fixtures and staged files only; no network).
 *
 * What the staged files must satisfy (written by scripts/data-pull/vital_births/*.py, verified against the live APIs by
 * verify_acs.py / verify_chr.py / verify_nchs.py / verify_wonder.py; the anchors below are values those scripts confirmed):
 *  - structural: required fields, canonical race slugs, unique keys, units and ranges, suppression semantics (never 0 for a suppressed cell)
 *  - arithmetic: value = numerator / denominator x scale for ACS rows; share and rate bounds
 *  - provenance anchors: Nebraska 2019-2023 ACS births, CHR 2017-2023 pooled LBW, NCHS state LBW, PEP births
 *  - metadata: every staged indicator id has registry-style metadata with a direction and unit; ids avoid the words that lib/canonical/units.ts
 *    inferUnit() misreads ('mortality' -> rate_per_100k)
 *  - the Python unit tests (census MOE formulas, variable resolution, WONDER hidden-cell bounds) run as part of this file when python is available
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { inferUnit } from '../lib/canonical/units';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const PREFIX = 'geo_indicators_vital_births_';
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const LEVELS = new Set(['state', 'county', 'place', 'zcta', 'tract']);

type Row = {
  indicator_id: string; indicator: string; domain: string; geography_id: string; geography_level: string; race_group: string;
  value: number | null; unit: string; year: number; moe?: number | null; numerator?: number | null; denominator?: number | null;
  suppressed: boolean; suppression_reason?: string; source: string; data_window?: string; place_fips?: string; table?: string;
  ci_low?: number | null; ci_high?: number | null; bounds_low?: number; bounds_high?: number;
};
// a published file may have been split by the intake: valued rows stay in the file, suppressed-only rows move to <name>_suppressed.json (downloads only); the union is what the generator wrote
const load = (f: string): Row[] => {
  const rows: Row[] = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
  const comp = path.join(DATA, f.replace(/\.json$/, '_suppressed.json'));
  return fs.existsSync(comp) ? rows.concat(JSON.parse(fs.readFileSync(comp, 'utf8'))) : rows;
};
const files = fs.readdirSync(DATA).filter((f) => f.startsWith(PREFIX) && f.endsWith('.json') && !f.endsWith('_suppressed.json')).sort();
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'vital_births_indicator_metadata.json'), 'utf8')) as Record<string, any>;

// files parsed once and shared
const SMALL = [
  'geo_indicators_vital_births_chr_county_2010_2025.json', 'geo_indicators_vital_births_nchs_statecounty.json',
  'geo_indicators_vital_births_wonder_birthweight_state_2016_2024.json', 'geo_indicators_vital_births_wonder_gestation_state_2016_2024.json',
  'geo_indicators_vital_births_acs5_statecounty_2010_2024.json', 'geo_indicators_vital_births_acs1_2010_2025.json', 'geo_indicators_vital_births_prams_state_2010_2011.json',
];
const SAMPLE_ACS = ['geo_indicators_vital_births_acs5_place_2023.json', 'geo_indicators_vital_births_acs5_zcta_2023.json', 'geo_indicators_vital_births_acs5_tract_2023.json',
  'geo_indicators_vital_births_acs5_tract_2012.json', 'geo_indicators_vital_births_acs5_place_2010.json'];
const cache: Record<string, Row[]> = {};
const rowsOf = (f: string) => (cache[f] ??= load(f));

describe('staged files exist for every vintage and level', () => {
  test('ACS place and tract files for 2010-2024, ZCTA for 2011-2024 (the 2006-2010 5-year has no ZCTA table), state/county combined', () => {
    for (let y = 2010; y <= 2024; y++) {
      expect(files).toContain(`${PREFIX}acs5_place_${y}.json`);
      expect(files).toContain(`${PREFIX}acs5_tract_${y}.json`);
      if (y >= 2011) expect(files).toContain(`${PREFIX}acs5_zcta_${y}.json`);
    }
    expect(files).toContain(`${PREFIX}acs5_statecounty_2010_2024.json`);
    expect(files).toContain(`${PREFIX}chr_county_2010_2025.json`);
    expect(files).toContain(`${PREFIX}nchs_statecounty.json`);
    expect(files).toContain(`${PREFIX}acs1_2010_2025.json`);
    expect(files).toContain(`${PREFIX}prams_state_2010_2011.json`);
  });
});

// Rows are checked with plain loops that collect the first violations (one expect per rule): millions of expect() calls would take minutes.
const firstBad = (rows: Row[], ok: (r: Row) => boolean, n = 3) => {
  const out: Row[] = [];
  for (const r of rows) if (!ok(r)) { out.push(r); if (out.length >= n) break; }
  return out;
};

describe.each([...SMALL, ...SAMPLE_ACS])('structure of %s', (f) => {
  const rows = () => rowsOf(f);
  test('required fields, canonical race, known level, domain health', () => {
    expect(rows().length).toBeGreaterThan(50);
    expect(firstBad(rows(), (r) => typeof r.indicator_id === 'string' && r.indicator.length > 10 && r.domain === 'health' && RACES.has(r.race_group) && LEVELS.has(r.geography_level)
      && Number.isInteger(r.year) && typeof r.suppressed === 'boolean' && r.source.length > 3)).toEqual([]);
  });
  test('suppressed rows carry no value and a reason; valued rows carry a finite number (never 0 for a suppressed cell)', () => {
    expect(firstBad(rows(), (r) => (r.suppressed ? r.value === null && (r.suppression_reason ?? '').length > 2 : Number.isFinite(r.value as number)))).toEqual([]);
  });
  test('no duplicate (indicator, geography, year, race, window) keys', () => {
    const seen = new Set<string>();
    const dups: string[] = [];
    for (const r of rows()) {
      const k = [r.indicator_id, r.geography_id, r.year, r.race_group, r.data_window ?? ''].join('|');
      if (seen.has(k)) dups.push(k);
      seen.add(k);
    }
    expect(dups.slice(0, 5)).toEqual([]);
  });
  test('units and ranges: percent in 0-100, rates non-negative and sane, counts non-negative integers, margins non-negative', () => {
    expect(firstBad(rows().filter((r) => !r.suppressed), (r) => {
      const v = r.value as number;
      if (r.unit === 'percent' && (v < 0 || v > 100)) return false;
      if (r.unit === 'rate') {
        if (v < 0) return false;
        if ((r.indicator_id.includes('per1000') || r.indicator_id.includes('teen_birth') || r.indicator_id.includes('infant_death')) && v > 1000) return false;
      }
      if (r.unit === 'count' && (v < 0 || !Number.isInteger(v))) return false;
      if (r.moe != null && r.moe < 0) return false;
      if (r.ci_low != null && r.ci_high != null && (r.ci_low > v + 1e-6 || r.ci_high < v - 1e-6)) return false;
      if (r.numerator != null && r.denominator != null && r.unit !== 'count' && r.indicator_id.startsWith('nea_births_acs_') && r.numerator > r.denominator) return false;
      return true;
    })).toEqual([]);
  });
});

describe('ACS arithmetic: value equals numerator / denominator x scale (rounding once, at 3 decimals)', () => {
  test.each(SAMPLE_ACS.concat(['geo_indicators_vital_births_acs5_statecounty_2010_2024.json']))('%s', (f) => {
    const rows = rowsOf(f).filter((r) => !r.suppressed && r.denominator != null && r.numerator != null && r.unit !== 'count');
    expect(rows.length).toBeGreaterThan(1000);
    expect(firstBad(rows, (r) => Math.abs(((r.numerator as number) / (r.denominator as number)) * (r.unit === 'percent' ? 100 : 1000) - (r.value as number)) < 0.0011)).toEqual([]);
  });
});

describe('rule F97: a percent of exactly 0 with a margin over 9 points is suppressed (high_moe), margin kept', () => {
  test.each(['geo_indicators_vital_births_acs5_statecounty_2010_2024.json', 'geo_indicators_vital_births_acs5_zcta_2023.json', 'geo_indicators_vital_births_acs1_2010_2025.json'])('%s', (f) => {
    const rows = rowsOf(f);
    expect(firstBad(rows.filter((r) => r.unit === 'percent' && !r.suppressed), (r) => !(r.value === 0 && r.moe != null && r.moe > 9))).toEqual([]);
    const hm = rows.filter((r) => r.suppression_reason === 'high_moe');
    expect(firstBad(hm, (r) => r.value === null && r.moe != null && r.moe > 9 && r.unit === 'percent')).toEqual([]);
  });
});

describe('suppression thresholds (data standard): rates need 100 women, shares need 30 women with a birth; zero estimates stay valued', () => {
  test('no valued ACS rate rests on a universe under 100 and no valued share on a base under 30', () => {
    for (const f of ['geo_indicators_vital_births_acs5_statecounty_2010_2024.json', 'geo_indicators_vital_births_acs5_zcta_2023.json']) {
      expect(firstBad(rowsOf(f).filter((r) => !r.suppressed && r.denominator != null && r.unit !== 'count'),
        (r) => (r.unit === 'rate' ? (r.denominator as number) >= 100 : (r.denominator as number) >= 30))).toEqual([]);
    }
  });
  test('suppressed ACS rows use the standard reasons', () => {
    const ok = new Set(['low_n', 'zero_population', 'api_no_estimate', 'high_moe']);
    expect(firstBad(rowsOf('geo_indicators_vital_births_acs5_zcta_2023.json').filter((r) => r.suppressed), (r) => ok.has(r.suppression_reason as string))).toEqual([]);
  });
});

describe('provenance anchors (values confirmed against the live source by the verify scripts on 2026-12-23)', () => {
  const sc = () => rowsOf('geo_indicators_vital_births_acs5_statecounty_2010_2024.json');
  const find = (rows: Row[], id: string, gid: string, year: number, race = 'all') => rows.find((r) => r.indicator_id === id && r.geography_id === gid && r.year === year && r.race_group === race);

  test('ACS 2019-2023: Nebraska women with a birth, rate per 1,000, unmarried share, and Black rate', () => {
    expect(find(sc(), 'nea_births_acs_women_with_birth_count', '31', 2023)!.value).toBe(25969);
    const g = find(sc(), 'nea_births_acs_gfr_per1000', '31', 2023)!;
    expect(g.value).toBeCloseTo(58.162, 2);
    expect(g.numerator).toBe(25969);
    expect(g.denominator).toBe(446493);
    expect(find(sc(), 'nea_births_acs_pct_births_unmarried', '31', 2023)!.value).toBeCloseTo(29.431, 2);
    const b = find(sc(), 'nea_births_acs_gfr_per1000', '31', 2023, 'black')!;
    expect(b.value).toBeCloseTo(67.689, 2);
    expect(b.moe).toBeCloseTo(13.191, 1); // wide: Black women in Nebraska, a 5-year small group
  });
  test('ACS teen (15-19) rate per 1,000 women is below 20 for Nebraska in 2023 and uses the 15-19 universe', () => {
    const t = find(sc(), 'nea_births_acs_asfr_15_19_per1000', '31', 2023)!;
    expect(t.value).toBeCloseTo(7.996, 2);
    expect(t.denominator).toBe(67033);
  });
  test('CHR 2025 release: Nebraska pooled 2017-2023 LBW 7.646% (13,256 of 173,372), Black 14.13%', () => {
    const chr = rowsOf('geo_indicators_vital_births_chr_county_2010_2025.json');
    const s = chr.find((r) => r.indicator_id === 'nea_births_chr_lbw_pct' && r.geography_id === '31' && r.race_group === 'all' && r.data_window === '2017-2023')!;
    expect(s.value).toBeCloseTo(7.646, 2);
    expect(s.numerator).toBe(13256);
    expect(s.denominator).toBe(173372);
    expect(s.year).toBe(2023);
    const b = chr.find((r) => r.indicator_id === 'nea_births_chr_lbw_pct' && r.geography_id === '31' && r.race_group === 'black' && r.data_window === '2017-2023')!;
    expect(b.value).toBeCloseTo(14.1307, 2);
    expect(b.numerator ?? null).toBeNull(); // race cells publish no counts
  });
  test('CHR child mortality is not staged here (owned by topic-vital-deaths, agreed split)', () => {
    const chr = rowsOf('geo_indicators_vital_births_chr_county_2010_2025.json');
    expect(chr.some((r) => /child/.test(r.indicator_id))).toBe(false);
    expect(Object.keys(meta).some((k) => /child/.test(k))).toBe(false);
  });
  test('CHR 2013 infant mortality release is not staged (its unit cannot be verified)', () => {
    const chr = rowsOf('geo_indicators_vital_births_chr_county_2010_2025.json');
    expect(chr.some((r) => r.indicator_id === 'nea_births_chr_infant_death_rate' && r.data_window === '2007-2010')).toBe(false);
    for (const r of chr.filter((x) => x.indicator_id === 'nea_births_chr_infant_death_rate' && !x.suppressed)) expect(r.value as number).toBeLessThan(40);
  });
  test('NCHS: state LBW 2019 7.6%, 2023 8.03%; PEP births use the newest vintage per period (2011-2025) and county births sum to the state each year', () => {
    const n = rowsOf('geo_indicators_vital_births_nchs_statecounty.json');
    expect(n.find((r) => r.indicator_id === 'nea_births_nchs_lbw_pct_state' && r.year === 2019)!.value).toBeCloseTo(7.6, 2);
    expect(n.find((r) => r.indicator_id === 'nea_births_nchs_lbw_pct_state' && r.year === 2023)!.value).toBeCloseTo(8.03, 2);
    const pep = (y: number) => n.find((r) => r.indicator_id === 'nea_births_pep_births_count' && r.geography_id === '31' && r.year === y)!;
    expect(pep(2019).value).toBe(25318); // vintage 2020 (the 2019 vintage said 25,343: births are revised with each vintage)
    expect(pep(2019).data_window).toBe('7/1/2018 to 6/30/2019');
    expect(pep(2020).value).toBe(25061); // 7/1/2019-6/30/2020, only in vintage 2020
    expect(pep(2025).value).toBe(24396);
    const sums = new Map<number, number>();
    const st = new Map<number, number>();
    for (const r of n.filter((x) => x.indicator_id === 'nea_births_pep_births_count')) {
      if (r.geography_level === 'county') sums.set(r.year, (sums.get(r.year) ?? 0) + (r.value as number));
      else st.set(r.year, r.value as number);
    }
    expect([...st.keys()].sort()).toEqual(Array.from({ length: 15 }, (_, i) => 2011 + i));
    for (const [y, v] of st) expect(sums.get(y)).toBe(v);
  });
  test('PEP never publishes the partial April-June periods; teen county model values keep their interval', () => {
    const n = rowsOf('geo_indicators_vital_births_nchs_statecounty.json');
    expect(n.filter((r: any) => String(r.data_window ?? '').startsWith('4/1/')).length).toBe(0);
    expect(n.some((r) => r.indicator_id === 'nea_births_pep_births_count' && r.year === 2010)).toBe(false);
    const t = n.filter((r) => r.indicator_id === 'nea_births_nchs_teen_birth_rate_county_modeled');
    expect(t.length).toBe(93 * 18);
    expect(firstBad(t, (r) => (r.ci_low as number) <= (r.value as number) && (r.ci_high as number) >= (r.value as number))).toEqual([]);
  });
  test('Health, United States LBW by race: Black 13.30 and White 6.58 for 2008-2010 (race basis flagged unverified)', () => {
    const n = rowsOf('geo_indicators_vital_births_nchs_statecounty.json').filter((r) => r.indicator_id === 'nea_births_nchs_lbw_pct_state_race_pooled');
    expect(n.find((r) => r.race_group === 'black')!.value).toBeCloseTo(13.3, 2);
    expect(n.find((r) => r.race_group === 'white')!.value).toBeCloseTo(6.58, 2);
    for (const r of n as any[]) { expect(r.year).toBe(2010); expect(r.data_window).toBe('2008-2010'); expect(r.race_basis).toMatch(/unverified/); }
  });
  test('PRAMS 2010-2011: Nebraska late or no prenatal care 14.6% overall, Black non-Hispanic 25.0% with interval and unweighted counts', () => {
    const p = rowsOf('geo_indicators_vital_births_prams_state_2010_2011.json');
    expect(p.length).toBe(70);
    const all = p.find((r) => r.indicator_id === 'nea_births_prams_late_or_no_prenatal_care_pct' && r.year === 2010 && r.race_group === 'all')!;
    expect(all.value).toBe(14.6);
    expect(all.numerator).toBe(325);
    expect(all.denominator).toBe(1784);
    const b = p.find((r) => r.indicator_id === 'nea_births_prams_late_or_no_prenatal_care_pct' && r.year === 2010 && r.race_group === 'black')!;
    expect(b.value).toBe(25);
    expect([b.ci_low, b.ci_high]).toEqual([20.5, 30.2]);
    expect(b.moe).toBeCloseTo(4.85, 2);
  });
  test('ACS 1-year: published for 2010-2025 except 2020, only for the state, three counties and two places; separate ids from the 5-year series', () => {
    const a1 = rowsOf('geo_indicators_vital_births_acs1_2010_2025.json');
    expect([...new Set(a1.map((r) => r.year))].sort()).toEqual([2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025]);
    expect(new Set(a1.filter((r) => r.geography_level === 'county').map((r) => r.geography_id))).toEqual(new Set(['31055', '31109', '31153']));
    expect(new Set(a1.filter((r) => r.geography_level === 'place').map((r) => r.geography_id))).toEqual(new Set(['City:Omaha', 'City:Lincoln']));
    expect(a1.every((r) => r.indicator_id.startsWith('nea_births_acs1_') && r.source.startsWith('ACS1-') && / - 1-year estimate$/.test(r.indicator))).toBe(true);
    const b25 = a1.find((r) => r.indicator_id === 'nea_births_acs1_gfr_per1000' && r.geography_id === '31' && r.year === 2025 && r.race_group === 'black')!;
    expect(b25.value).toBeCloseTo(86.357, 2);
    expect(b25.moe).toBeCloseTo(56.44, 1);
  });
  test('breastfeeding: 6 top-coded cells (>=90%) are suppressed with value_floor, never published as a number', () => {
    const n = rowsOf('geo_indicators_vital_births_nchs_statecounty.json').filter((r) => r.indicator_id === 'nea_births_cdc_breastfeeding_initiation_pct');
    expect(n.length).toBe(186);
    const top = n.filter((r: any) => r.value_floor != null);
    expect(top.length).toBe(6);
    for (const r of top) { expect(r.suppressed).toBe(true); expect(r.value).toBeNull(); }
  });
  test('WONDER-derived rows: every published value lies inside its exact bounds and displays identically at both bounds (one decimal)', () => {
    for (const f of SMALL.filter((x) => x.includes('wonder'))) {
      const rows = rowsOf(f);
      expect(firstBad(rows.filter((r) => r.suppressed), (r) => r.value === null)).toEqual([]);
      const pub = rows.filter((r) => !r.suppressed);
      expect(pub.length).toBeGreaterThan(5);
      expect(firstBad(pub, (r) => {
        const lo = r.bounds_low ?? (r.value as number);
        const hi = r.bounds_high ?? (r.value as number);
        return lo - 1e-6 <= (r.value as number) && hi + 1e-6 >= (r.value as number) && Math.round(lo * 10) === Math.round(hi * 10);
      })).toEqual([]);
    }
  });
  test('WONDER all-race LBW bounds (when published or suppressed) contain the NCHS DQS state LBW for 2016-2023', () => {
    const dqs = new Map(rowsOf('geo_indicators_vital_births_nchs_statecounty.json').filter((r) => r.indicator_id === 'nea_births_nchs_lbw_pct_state').map((r) => [r.year, r.value as number]));
    let checked = 0;
    for (const r of rowsOf('geo_indicators_vital_births_wonder_birthweight_state_2016_2024.json')) {
      if (r.indicator_id !== 'nea_births_wonder_lbw_pct' || r.race_group !== 'all' || !dqs.has(r.year) || r.bounds_low == null) continue;
      expect(dqs.get(r.year)!).toBeGreaterThanOrEqual(r.bounds_low - 0.005);
      expect(dqs.get(r.year)!).toBeLessThanOrEqual((r.bounds_high as number) + 0.005);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(7);
  });
});

describe('place, tract and ZCTA files', () => {
  test('place ids are City:<name> with a 7-digit place_fips; tract rows before 2020 are flagged as 2010 boundaries', () => {
    expect(firstBad(rowsOf('geo_indicators_vital_births_acs5_place_2023.json'), (r) => r.geography_id.startsWith('City:') && /^31\d{5}$/.test(String(r.place_fips)))).toEqual([]);
    expect(firstBad(rowsOf('geo_indicators_vital_births_acs5_tract_2012.json'), (r: any) => r.tract_boundaries === '2010')).toEqual([]);
    expect(firstBad(rowsOf('geo_indicators_vital_births_acs5_tract_2023.json'), (r: any) => r.tract_boundaries === '2020')).toEqual([]);
  });
  test('suppressed place and tract rows are not written (documented in the ledger), ZCTA keeps explicit suppressed rows', () => {
    expect(rowsOf('geo_indicators_vital_births_acs5_place_2023.json').some((r) => r.suppressed)).toBe(false);
    expect(rowsOf('geo_indicators_vital_births_acs5_tract_2023.json').some((r) => r.suppressed)).toBe(false);
    expect(rowsOf('geo_indicators_vital_births_acs5_zcta_2023.json').some((r) => r.suppressed)).toBe(true);
  });
});

describe('metadata', () => {
  const ids = new Set<string>();
  for (const f of SMALL) for (const r of rowsOf(f)) ids.add(r.indicator_id);
  test('every staged indicator id has metadata with unit, kind, direction, definition, source, race basis, sub-topic and files', () => {
    for (const id of ids) {
      const m = meta[id];
      expect(m).toBeDefined();
      expect(['percent_0_100', 'rate', 'count']).toContain(m.unit);
      expect(['lower_better', 'higher_better', 'neutral']).toContain(m.direction);
      expect(m.definition.length).toBeGreaterThan(30);
      expect(m.source.length).toBeGreaterThan(10);
      expect(['acs_iteration', 'nonhispanic_all', 'alone_any_origin', 'mixed', 'not_applicable', 'unverified']).toContain(m.race_basis);
      expect(['births_fertility', 'births_outcomes', 'infant_outcomes', 'maternal_infant_care']).toContain(m.subtopic);
      expect(m.files.length).toBeGreaterThan(0);
      expect(m.domain).toBe('health');
    }
  });
  test('ids avoid unit-inference trap words and never default to a per-100,000 unit', () => {
    for (const id of Object.keys(meta)) {
      expect(id).not.toMatch(/mortality|incarcera|income|wage|earning|salary|revenue|index|score|gini/);
      expect(inferUnit('', id)).not.toBe('rate_per_100k');
      expect(inferUnit('', id)).not.toBe('usd');
    }
  });
  test('rates carry their denominator in the metadata (per) and races of ACS iteration series state the overlap rule', () => {
    for (const [id, m] of Object.entries(meta)) {
      expect(String(m.per).length).toBeGreaterThan(3);
      if (m.race_basis === 'acs_iteration') expect(m.race_basis_note).toMatch(/never sum/i);
      if (id.startsWith('nea_births_wonder_')) expect(m.race_basis_note).toMatch(/Hispanic origin is NOT excluded/);
    }
  });
});

describe('python unit tests (Census MOE formulas, variable resolution by label, compute/suppression, WONDER hidden-cell bounds)', () => {
  test('python -m unittest scripts/data-pull/vital_births/test_vital_births.py passes', () => {
    const dir = path.join(ROOT, 'scripts', 'data-pull', 'vital_births');
    const run = (cmd: string) => spawnSync(cmd, ['-m', 'unittest', 'test_vital_births'], { cwd: dir, encoding: 'utf8' });
    let res = run('python');
    if (res.error) res = run('py');
    if (res.error) { console.warn('python not available: python unit tests skipped'); return; }
    expect(res.stderr + res.stdout).toMatch(/OK/);
    expect(res.status).toBe(0);
  });
});
