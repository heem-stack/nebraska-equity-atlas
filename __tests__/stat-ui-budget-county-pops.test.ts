/**
 * stat-ui: the per-capita figures on /budget divide by a hand-typed table of 2020 county populations (components/budget-client.tsx NE_COUNTY_POPS).
 * Verified against api.census.gov/data/2020/dec/pl P1_001N (93 of 93 equal on 2026-12-23); this test keeps it equal to the county shards
 * (dec_pl94171_population, race "all", 2020), which stat-census verified against the same API.
 */
import fs from 'fs';
import path from 'path';

it('NE_COUNTY_POPS equals the 2020 decennial county shard value for all 93 counties', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'components/budget-client.tsx'), 'utf8');
  const start = src.indexOf('const NE_COUNTY_POPS');
  const block = src.slice(start, src.indexOf('};', start));
  const typed = new Map<string, number>();
  for (const m of block.matchAll(/"(31\d{3})":\["([^"]+)",(\d+)\]/g)) typed.set(m[1], Number(m[3]));
  expect(typed.size).toBe(93);
  for (const [fips, pop] of typed) {
    const sh = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/geo_shards/county', `${fips}.json`), 'utf8'));
    const idx = new Set<number>(sh.ind.map((x: string[], i: number) => (x[0] === 'dec_pl94171_population' ? i : -1)).filter((i: number) => i >= 0));
    const row = sh.rows.find((r: [number, number, number, number | null]) => idx.has(r[0]) && sh.race[r[1]][0] === 'all' && Number(r[2]) === 2020);
    expect(`${fips} ${row?.[3]}`).toBe(`${fips} ${pop}`);
  }
});
