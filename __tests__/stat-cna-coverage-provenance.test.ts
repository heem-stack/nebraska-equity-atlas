/**
 * stat-cna-coverage-provenance: the statewide numbers the CNA still prints from its two typed/curated files (home_stats.json headline rows and
 * cna_hp2030_statewide_supplement.json Black/White pairs) must equal the published cell of the state shard series that the CNA now shows beside
 * them, for the same race group and year. Two different numbers for one statewide fact on one card would be a defect.
 */
import fs from 'fs';
import path from 'path';
import { mergedShard } from './helpers/geo-shard-serve';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const readJson = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as T;

type Shard = { ind: [string, ...unknown[]][]; race: [string, ...unknown[]][]; meas: string[]; rows: [number, number, number | string, number | null, number, number][] };
const state = mergedShard<Shard>('state', '31'); // core + parts: the state shard is split by domain
const cell = (id: string, race: string, year: number): number | null => {
  for (const [ii, ri, y, v, s] of state.rows) if (state.ind[ii][0] === id && state.race[ri][0] === race && Number(y) === year && s === 0) return v;
  return null;
};

interface Headline { indicator_id: string; label: string; source_indicator_id?: string; vintage: string; rates_by_race: Record<string, { rate?: number | null }> }
const home = readJson<{ headline_indicators: Headline[] }>('home_stats.json');
const supplement = readJson<Record<string, { displayMode?: string; black?: number; white?: number; vintage?: string; verification?: string }>>('cna_hp2030_statewide_supplement.json');

const endYear = (v: string) => Math.max(...(v.match(/(?:19|20)\d{2}/g) ?? ['0']).map(Number));

describe('home_stats.json headline rows equal the state shard cell of their vintage, for every race group', () => {
  const RACES = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
  for (const h of home.headline_indicators) {
    it(`${h.indicator_id} (${h.vintage})`, () => {
      expect(h.source_indicator_id).toBeTruthy();
      const year = endYear(h.vintage);
      const bad: string[] = [];
      for (const race of RACES) {
        const typed = h.rates_by_race[race]?.rate;
        const shard = cell(h.source_indicator_id!, race, year);
        if (typed == null && shard == null) continue;
        if (typed == null || shard == null || Math.abs(typed - shard) > 0.006) bad.push(`${race}: home_stats ${typed} vs shard ${shard}`);
      }
      expect(bad).toEqual([]);
    });
  }
});

describe('Black/White supplement pairs equal the state shard series bound to them', () => {
  // [curated key, shard id, year, scale applied to the shard value to reach the typed unit]
  const PAIRS: [string, string, number, number][] = [
    ['education.nde_ne_graduation_rate_state_2024_2025', 'education.graduation_4yr_cohort_race', 2025, 1],
    ['education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023', 'acs5_c15002_bachelors_or_higher_rate', 2024, 1],
    ['education.acs_ne_less_than_hs_black_vs_white_nh_2023', 'acs5_c15002_less_than_hs_rate', 2024, 1],
    ['economics.acs_ne_median_home_value_black_vs_white_2023', 'acs5_b25077_median_home_value', 2024, 1],
    ['economics.hmda_ne_2023_denial_rate_black_vs_white', 'hmda_denial_rate', 2025, 1],
    ['health.usda_lila_black_share', 'health.usda_lila_black_share', 2019, 1],
    // typed per 100,000, shard per 10,000
    ['health.hud_pit_ne_black_homelessness_rate', 'nea_sj_pit_homelessness_rate_per10k', 2024, 10],
  ];
  for (const [key, id, year, scale] of PAIRS) {
    it(`${key} = ${id} ${year}`, () => {
      const s = supplement[key];
      expect(s?.displayMode).toBe('black_white');
      for (const race of ['black', 'white'] as const) {
        const typed = s[race]!;
        const shard = cell(id, race, year);
        expect(shard).not.toBeNull();
        // the typed value is rounded to one decimal (two for the PIT per-100k rate); the shard value is the unrounded source
        expect(Math.abs(typed - shard! * scale)).toBeLessThanOrEqual(scale === 1 ? 0.051 : 0.051);
      }
    });
  }
});
