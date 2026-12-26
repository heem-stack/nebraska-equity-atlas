/**
 * topic-race-counts regression tests (fixtures only, no network).
 * __tests__/fixtures/race-counts-exact.json holds authoritative Census values (Decennial PL 94-171 exact counts, ACS 2020-2024 B01001x/B02001/B03002) written by
 * scripts/audits/race-counts/build-fixture.mjs. The tests compare what the SITE SERVES (public/data/geo_shards) to them, so a stale cache, a wrong table, a
 * race-code swap or a unit error in the pipeline fails here. Open display defects found by the audit are asserted with test.failing(): they pass today because the
 * defect exists; when the owner fixes it the test starts failing and must be switched to a plain test (the id RC-nn is in fix-reports/race-counts-ledger.csv).
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'race-counts-exact.json'), 'utf8'));
const SH = path.join(ROOT, 'public', 'data', 'geo_shards');

type Shard = { ind: [string, ...unknown[]][]; race: [string][]; rows: [number, number, number, number | null, number, number, { moe?: number } | undefined][] };
const cache = new Map<string, Shard>();
function shard(level: string, gid: string): Shard {
  const file = level === 'place' ? 'city_' + gid.replace(/^City:/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_') : gid;
  const p = path.join(SH, level, file + '.json');
  if (!cache.has(p)) cache.set(p, JSON.parse(fs.readFileSync(p, 'utf8')));
  return cache.get(p)!;
}
function served(level: string, gid: string, ind: string, race: string, year: number) {
  const s = shard(level, gid);
  const hit = s.rows.find((r) => s.ind[r[0]][0] === ind && s.race[r[1]][0] === race && r[2] === year);
  return hit ? { value: hit[3], suppressed: hit[4] > 0, moe: hit[6]?.moe ?? null } : null;
}
const DEC_GROUPS = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial'] as const;
const ACS_GROUPS = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'] as const;

describe('served decennial counts equal the exact PL 94-171 P2 counts (non-Hispanic race alone; Hispanic any race)', () => {
  for (const [key, years] of Object.entries<Record<string, { P1: Record<string, number>; P2: Record<string, number> }>>(FX.decennial)) {
    const [level, gid] = key.split('|');
    for (const [year, t] of Object.entries(years)) {
      test(`${key} ${year}`, () => {
        for (const g of [...DEC_GROUPS, 'hispanic']) {
          const s = served(level, gid, 'dec_pl94171_population', g, Number(year));
          if (s === null) { expect({ g, exactZeroRowOmitted: t.P2[g] }).toEqual({ g, exactZeroRowOmitted: 0 }); continue; } // RC-07: exact zeros are not served for place/tract
          expect({ g, v: s.value }).toEqual({ g, v: t.P2[g] });
        }
        expect(served(level, gid, 'dec_pl94171_population', 'all', Number(year))!.value).toBe(t.P2.all);
      });
    }
  }
  test('the NH series is NOT the race-alone-any-origin count: Nebraska Black 2020 is 94,405 (NH) vs 96,535 (alone, any origin)', () => {
    const t = FX.decennial['state|31']['2020'];
    expect(t.P2.black).toBe(94405);
    expect(t.P1.black).toBe(96535);
    expect(served('state', '31', 'dec_pl94171_population', 'black', 2020)!.value).toBe(t.P2.black);
  });
  test('2020 decennial shares are each group over the P2 total, rounded once to 2 decimals, and sum to 100 within rounding', () => {
    for (const key of Object.keys(FX.decennial)) {
      const [level, gid] = key.split('|');
      const t = FX.decennial[key]['2020']; if (!t) continue;
      let sum = 0;
      for (const g of [...DEC_GROUPS, 'hispanic']) {
        const sh = (served(level, gid, 'dec_pl94171_population_share', g, 2020)?.value ?? 0) as number; // an omitted row is an exact 0 (RC-07)
        expect(Math.abs(sh - (100 * t.P2[g]) / t.P2.all)).toBeLessThanOrEqual(0.0051);
        sum += sh;
      }
      expect(Math.abs(sum - 100)).toBeLessThanOrEqual(0.05);
    }
  });
});

describe('served ACS 2024 population by race equals B01001 iteration totals and the independent B02001/B03002 tables', () => {
  for (const [key, o] of Object.entries<any>(FX.acs2024)) {
    const [level, gid] = key.split('|');
    test(key, () => {
      for (const g of ACS_GROUPS) {
        const s = served(level, gid, 'acs5_b01001_population', g, 2024);
        expect(s).not.toBeNull();
        expect({ g, v: s!.value }).toEqual({ g, v: o[g].e });
      }
      // two code paths agree: B01001x totals equal B02001 (race alone) and B03002 (white NH)
      for (const g of ['black', 'aian', 'asian', 'nhpi', 'other', 'multiracial']) expect(o[g].e).toBe(o.B02001[g]);
      expect(o.white.e).toBe(o.B03002_nh.white);
    });
  }
  test('an ACS estimate of 0 is published with a margin of error, never as an exact zero: Wilber Black alone is 0 (+/-10) but the 2020 Census counted 27', () => {
    const w = FX.acs2024['place|City:Wilber'];
    expect(w.black.e).toBe(0);
    expect(w.black.m).toBe(10);
    expect(FX.decennial['place|City:Wilber']['2020'].P1.black).toBe(27);
    const s = served('place', 'City:Wilber', 'acs5_b01001_population', 'black', 2024)!;
    expect(s.value).toBe(0);
    expect(s.moe).toBe(10);
  });
});

describe('typed statewide Black figures equal the Census API (ACS 2020-2024 B02001, rounded once for display)', () => {
  const st = FX.acs2024['state|31'];
  const J = (f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));
  test('analyze_supplemental_data CP-1 / GW-1', () => {
    const s = J('analyze_supplemental_data.json');
    expect(s['GW-1'].ne_black_total_pop).toBe(st.black.e);
    expect(s['CP-1'].ne_black_population_share_pct).toBe(Math.round((1000 * st.B02001.black) / st.all.e) / 10);
    expect(st.B02001.black).toBe(94131);
  });
  test('cna_hp2030_statewide_supplement blackPopulationShare', () => {
    const c = J('cna_hp2030_statewide_supplement.json');
    expect(c['social_justice.vera_ne_jail_population_black_vs_white'].blackPopulationShare).toBe(Math.round((10000 * st.B02001.black) / st.all.e) / 100);
  });
});

describe('open findings (asserted as defects; flip to plain tests when fixed) - see fix-reports/race-counts-ledger.csv', () => {
  const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  // RC-02 results-client computePopulationShareByRace divides by the SUM of 7 overlapping groups instead of the total population
  test('RC-02 (fixed by stat-disparity) PAR% population share must not use a sum of overlapping race groups as the denominator', () => {
    const src = read('components/results-client.tsx');
    const fn = src.slice(src.indexOf('function computePopulationShareByRace'), src.indexOf('/** UI-BUG-4'));
    expect(fn).not.toMatch(/Object\.values\(byRace\)\.reduce/);
  });
  // RC-03 small-population warning must not divide the first "population"-named row of one race by that of another race
  test('RC-03 (fixed by stat-ui: lib/results-format groupTooSmall) smallPopWarning must not match any indicator id containing "population"', () => {
    const src = read('components/results-client.tsx');
    const fn = src.slice(src.indexOf('const smallPopWarning = useMemo'), src.indexOf('const showDataQualityWarning'));
    expect(fn).not.toMatch(/includes\('population'\)/);
  });
  // RC-05 Analyze prints "~0.000%" when the focus group has no share row
  test.failing('RC-05 population share cards must not default a missing group share to 0', () => {
    expect(read('components/analyze-client.tsx')).not.toMatch(/getGroupValue\(psD[A-Za-z0-9_]*, focusRace\) \?\? 0/);
  });
  // RC-06 legislation page typed population shares must match the Census (Black alone 4.76 %, ACS 2019-2023 / 4.81 % decennial NH)
  test.failing('RC-06 legislation demographics panel population shares must match a Census source', () => {
    const j = JSON.parse(read('public/data/legislation_legislator_demographics.json').replace(/^\uFEFF/, ''));
    const black = j.find((r: { group: string }) => /^Black/.test(r.group));
    expect(black.population_pct).toBe(Math.round((1000 * FX.acs2024['state|31'].B02001.black) / FX.acs2024['state|31'].all.e) / 10);
  });
  // RC-07 exact zero counts must be served as 0 ("no Black residents"), not omitted (an omitted row renders as "no data")
  test.failing('RC-07 place and tract decennial series serve exact-zero counts as 0', () => {
    for (const [lvl, gid] of [['place', 'City:Wilber']] as const) {
      expect(served(lvl, gid, 'dec_pl94171_population', 'nhpi', 2020)).not.toBeNull();
    }
  });

  // fixed findings (kept as regression tests)
  test('RC-09 the legacy "Equity Gap Score" file and label are gone from the runtime code', () => {
    for (const f of ['components/analyze-client.tsx', 'components/nebraska-map.tsx', 'components/downloads-client.tsx']) {
      const src = read(f);
      expect(src).not.toMatch(/equity_gap_by_zcta/);
      expect(src).not.toMatch(/ZIP Equity Gap Score/);
    }
    expect(fs.existsSync(path.join(ROOT, 'public/data/equity_gap_by_zcta.json'))).toBe(false);
  });
  test('RC-20 the Black population share is not gated by the White reference group flags', () => {
    const src = read('components/cna-guards.ts');
    const fn = src.slice(src.indexOf('function guardSupplement'), src.indexOf('return {', src.indexOf('function guardSupplement')));
    expect(fn).not.toMatch(/pub\(s\.blackPopulationShare, s\.white_/);
  });
  test('RC-16 UP-5 pre-1940 share is labelled as all housing units, not Black-occupied', () => {
    const s = JSON.parse(read('public/data/analyze_supplemental_data.json').replace(/^\uFEFF/, ''));
    expect(typeof s['UP-5'].pre1940_all_housing_pct).toBe('number');
    expect(s['UP-5'].pre1940_black_pct).toBeUndefined();
  });

  // typed constants in code must equal the exact Census counts (fixture = PL 94-171)
  test('lib/analyze-decennial.ts DECENNIAL_POP equals the PL 94-171 P2 state counts for 2010 and 2020', () => {
    const src = read('lib/analyze-decennial.ts');
    for (const year of ['2010', '2020']) {
      const t = FX.decennial['state|31'][year].P2;
      for (const g of ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']) {
        const m = src.match(new RegExp(g + ':\\s*\\{[^}]*y' + year + ':\\s*([0-9_]+)'));
        expect({ g, year, v: Number(String(m?.[1]).replace(/_/g, '')) }).toEqual({ g, year, v: t[g] });
      }
    }
  });
  test('components/budget-client.tsx NE_COUNTY_POPS equals the 2020 Census county totals (P1_001N) for the fixture counties', () => {
    const src = read('components/budget-client.tsx');
    for (const key of Object.keys(FX.decennial).filter((k) => k.startsWith('county|'))) {
      const gid = key.split('|')[1];
      const m = src.match(new RegExp('"' + gid + '":\\["[^"]*",([0-9]+)\\]'));
      expect({ gid, v: Number(m?.[1]) }).toEqual({ gid, v: FX.decennial[key]['2020'].P1.all });
    }
  });
});
