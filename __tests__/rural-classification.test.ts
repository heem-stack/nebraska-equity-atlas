/**
 * topic-rural-data: classification layer tests (fixtures only, no network).
 * public/data/geo_rural_classification.json is compared with __tests__/fixtures/rural-official.json (official USDA ERS RUCC 2023, UIC 2024, RUCA 2020 values parsed
 * independently of the builder) and checked for internal consistency (metro = RUCC 1-3, no metro frontier county, partitions, sums).
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const C = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_rural_classification.json'), 'utf8'));
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'rural-official.json'), 'utf8'));
const XW: Array<{ geography_id: string; geography_type: string; legacy?: boolean }> = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8'));

describe('rural classification: coverage of what the site serves', () => {
  test('every county, place, ZCTA and current tract in the crosswalk has an entry', () => {
    const want = (t: string, legacy = false) => XW.filter((e) => e.geography_type === t && !!e.legacy === legacy).map((e) => e.geography_id);
    expect(want('county').filter((id) => !C.counties[id])).toEqual([]);
    expect(want('place').filter((id) => !C.places[id])).toEqual([]);
    expect(want('zcta').filter((id) => !C.zctas[id])).toEqual([]);
    expect(want('tract').filter((id) => !C.tracts[id])).toEqual([]);
    expect(want('tract', true).filter((id) => !C.legacy_tracts[id])).toEqual([]);
  });
  test('the builder-wide consistency checks all passed (hard checks)', () => {
    const failed = C.meta.checks.filter((c: { pass: boolean; hard: boolean }) => !c.pass && c.hard);
    expect(failed).toEqual([]);
  });
});

describe('rural classification: official codes', () => {
  test('RUCC 2023, UIC 2024 and the 2020 population equal the official ERS files for all 93 counties', () => {
    for (const [f, o] of Object.entries(FX.county) as Array<[string, { rucc: number; uic: number; pop: number }]>) {
      expect(C.counties[f].rucc2023).toBe(o.rucc);
      expect(C.counties[f].uic2024).toBe(o.uic);
      expect(C.counties[f].pop2020).toBe(o.pop);
    }
  });
  test('RUCA 2020 primary code and 2020 population equal the official file for all 553 tracts', () => {
    for (const [g, o] of Object.entries(FX.tracts) as Array<[string, { ruca: number; pop: number }]>) {
      if (!C.tracts[g]) continue;
      expect(C.tracts[g].ruca2020_primary).toBe(o.ruca);
      expect(C.tracts[g].pop2020).toBe(o.pop);
    }
  });
  test('known anchors: Douglas is metro RUCC 2, McPherson is the smallest frontier county, Nebraska 2020 population', () => {
    expect(C.counties['31055'].rucc2023).toBe(2);
    expect(C.counties['31055'].flags.rural_primary).toBe(false);
    expect(C.counties['31117'].flags.frontier_ne).toBe(true);
    expect(C.counties['31117'].flags.rural_primary).toBe(true);
    expect(Object.values(C.counties).reduce((a: number, c: any) => a + c.pop2020, 0)).toBe(FX.state_2020.pop);
  });
});

describe('rural classification: logic that must always hold', () => {
  const counties = Object.values(C.counties) as any[];
  test('RUCC 1-3 is exactly the OMB metropolitan counties; UIC metro codes 1 and 4 agree', () => {
    for (const c of counties) {
      expect(c.rucc2023 <= 3).toBe(c.omb2023 === 'metro');
      expect([1, 4].includes(c.uic2024)).toBe(c.omb2023 === 'metro');
      expect(c.flags.rural_primary).toBe(c.rucc2023 >= 4);
    }
  });
  test('a metropolitan county can never be frontier; frontier means 6 or fewer people per square mile', () => {
    for (const c of counties) {
      if (c.omb2023 === 'metro') expect(c.flags.frontier_ne).toBe(false);
      expect(c.flags.frontier_ne).toBe(c.pop2020 / c.land_sqmi <= 6);
    }
  });
  test('Census urban plus rural equals the 2020 population at every level that has both', () => {
    for (const grp of [C.counties, C.tracts]) for (const v of Object.values(grp) as any[]) expect(v.census_urban_pop + v.census_rural_pop).toBe(v.pop2020);
  });
  test('tract populations sum to the county population and counties to the state', () => {
    const byCounty: Record<string, number> = {};
    for (const [g, t] of Object.entries(C.tracts) as Array<[string, any]>) byCounty[g.slice(0, 5)] = (byCounty[g.slice(0, 5)] || 0) + t.pop2020;
    for (const [f, c] of Object.entries(C.counties) as Array<[string, any]>) expect(byCounty[f]).toBe(c.pop2020);
  });
  test('pools: rural + urban partition the state; frontier is inside rural; micropolitan + noncore = rural', () => {
    const P = C.pools;
    const rural = new Set<string>(P.rural_nonmetro.members), urban = new Set<string>(P.urban_metro.members);
    expect(rural.size + urban.size).toBe(93);
    for (const m of urban) expect(rural.has(m)).toBe(false);
    for (const m of P.frontier.members) expect(rural.has(m)).toBe(true);
    expect(new Set([...P.micropolitan.members, ...P.noncore.members])).toEqual(rural);
    expect(P.rural_nonmetro.pop2020 + P.urban_metro.pop2020).toBe(FX.state_2020.pop);
  });
  test('derived classifications are labelled as derived (NCHS scheme and HRSA FORHP), never presented as the official file', () => {
    expect(C.meta.sources.nchs.status).toMatch(/DERIVED/);
    expect(C.meta.sources.hrsa_forhp.status).toMatch(/DERIVED/);
    expect(C.meta.definitions.rural_forhp_derived).toMatch(/DERIVED/);
  });
  test('legacy (pre-2020) tracts get only the parent-county class, no tract-level codes', () => {
    for (const v of Object.values(C.legacy_tracts) as any[]) { expect(v.ruca2020_primary).toBeUndefined(); expect(typeof v.flags.rural_primary).toBe('boolean'); }
  });
});

describe('2010-boundary tracts (ACS 5-year vintages 2011-2021)', () => {
  test('532 2010 tracts sum to the 2010 Census state population 1,826,341 and every tract has a RUCA 2010 code', () => {
    const t = Object.values(C.tracts_2010) as any[];
    expect(t.length).toBe(532);
    expect(t.reduce((a, x) => a + x.pop2010, 0)).toBe(1826341);
    for (const x of t) { expect(x.ruca2010_primary).not.toBeNull(); expect(x.census_urban_pop_2010 + x.census_rural_pop_2010).toBe(x.pop2010); }
  });
  test('each tract pool has 2010 members that are a subset of the 2010 tracts; census rural + urban partition them', () => {
    const all = new Set(Object.keys(C.tracts_2010));
    for (const k of ['tract_ruca_rural', 'tract_ruca_urban', 'tract_ruca_small_town_rural', 'tract_census_rural', 'tract_census_urban']) for (const m of C.pools[k].members_2010) expect(all.has(m)).toBe(true);
    expect(C.pools.tract_census_rural.members_2010.length + C.pools.tract_census_urban.members_2010.length).toBe(532);
  });
});
