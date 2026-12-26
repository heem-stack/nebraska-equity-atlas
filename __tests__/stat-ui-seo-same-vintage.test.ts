/**
 * stat-ui (statistical accuracy sweep): a crawlable geography page prints ONE vintage ("ACS 2020-2024" = shard year 2024) over its race table, so every
 * cell must be that year's value. decodeShard took each (measure, race) cell from the group's own newest year, so a group suppressed in 2024 showed
 * an older value: Adams County Black median household income $115,946 (2021) next to 2024 White income, AIAN unemployment 5.67% from 2009.
 * 9-10% of the county / place cells and 7.7% of the ZIP cells were older than the page's year (scripts/audits/ui-verify/seo-year-mix.mjs).
 */
import path from 'path';
import fs from 'fs';
import { decodeShard, partFilesFor } from '@/lib/seo-geo';

const SHARDS = path.join(process.cwd(), 'public/data/geo_shards');
const MEASURE_IDS = ['acs_poverty_rate_v2', 'acs_median_household_income_v2', 'acs_unemployment_rate_v2', 'acs5_b25003_homeownership_rate', 'acs5_c15002_bachelors_or_higher_rate', 'acs5_b01001_population'];
const MID: Record<string, string> = {
  acs_poverty_rate_v2: 'acs_poverty_rate', acs_median_household_income_v2: 'acs_median_household_income', acs_unemployment_rate_v2: 'acs_unemployment_rate',
  acs5_b25003_homeownership_rate: 'acs_homeownership_rate', acs5_c15002_bachelors_or_higher_rate: 'acs_bachelors_or_higher', acs5_b01001_population: 'acs_total_population',
};

/**
 * expected table: for each measure and race, the value published in the page year (null when that year has none).
 * A geography is its core file PLUS the overflow parts of the level's manifest (county / place parts hold the economics, education and health rows
 * these measures live in), each file with its own dictionaries; reading the core alone finds only the 8 demographic cells of a county.
 */
function expected(level: string, id: string) {
  const files = [path.join(SHARDS, level, `${id}.json`), ...partFilesFor(SHARDS, level, id)];
  const cells = new Map<string, Map<number, number>>();
  let year = 0;
  for (const f of files) {
    const sh = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const [i, ri, y, v, s] of sh.rows as Array<[number, number, number, number | null, number]>) {
      const ind = sh.ind[i][0] as string; if (!MEASURE_IDS.includes(ind) || v == null || s) continue;
      const race = sh.race[ri][0] as string; if (!['all', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'].includes(race)) continue; const yr = Number(y); if (yr > year) year = yr;
      const k = `${MID[ind]}|${race}`; (cells.get(k) ?? cells.set(k, new Map()).get(k)!).set(yr, v);
    }
  }
  return { year, cells };
}

describe('SEO geography table cells are all from the page year', () => {
  it.each([['county', '31001'], ['county', '31003'], ['county', '31005']])('%s %s: no cell older than the page year', (level, id) => {
    const t = decodeShard(level as 'county', id, path.join(SHARDS, level, `${id}.json`));
    const { year, cells } = expected(level, id);
    expect(t.year).toBe(year);
    let checked = 0;
    for (const [k, byYear] of cells) {
      const [mid, race] = k.split('|');
      const got = (t.table[mid] as Record<string, number | null | undefined> | undefined)?.[race];
      const want = byYear.get(year);
      if (want == null) { expect(`${k} ${got ?? null}`).toBe(`${k} null`); } // no value in the page year: no cell, never an older year's value
      else expect(`${k} ${got}`).toBe(`${k} ${want}`);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('Adams County Black median household income is not the 2021 value $115,946', () => {
    const t = decodeShard('county', '31001', path.join(SHARDS, 'county', '31001.json'));
    expect((t.table['acs_median_household_income'] as Record<string, number | null | undefined>)?.black ?? null).not.toBe(115946);
  });

  it('a sample of places and ZIPs agrees too', () => {
    const picks: Array<['place' | 'zcta', string]> = [];
    for (const lvl of ['place', 'zcta'] as const) {
      const files = fs.readdirSync(path.join(SHARDS, lvl)).filter((f) => f.endsWith('.json')).sort();
      for (let n = 0; n < files.length; n += Math.ceil(files.length / 25)) picks.push([lvl, files[n].replace(/\.json$/, '')]);
    }
    for (const [lvl, id] of picks) {
      const t = decodeShard(lvl, id, path.join(SHARDS, lvl, `${id}.json`));
      const { cells } = expected(lvl, id);
      for (const [k, byYear] of cells) {
        const [mid, race] = k.split('|');
        const got = (t.table[mid] as Record<string, number | null | undefined> | undefined)?.[race] ?? null;
        if (got != null) expect(`${lvl}/${id} ${k} ${got}`).toBe(`${lvl}/${id} ${k} ${byYear.get(t.year)}`);
      }
    }
  });
});
