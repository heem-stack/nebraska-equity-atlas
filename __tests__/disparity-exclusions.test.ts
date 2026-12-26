import { gapRankingExclusion, isPooledAreaId } from '@/lib/disparity-exclusions';

describe('gapRankingExclusion (stat-apidata verified defects, after batches 1 and 2)', () => {
  test.each([
    'criminal_justice.arrest_representation_ratio_black', 'criminal_justice.arrest_share_race', 'justice.arrests',
    'social_justice.nibrs_arrestees_share_race', 'social_justice.nibrs_offenders_share_race', 'social_justice.nibrs_victims_share_race',
    'nea_sj_nibrs_arrests_black_rr_homicide', 'nea_sj_nibrs_arrests_total_count',
  ])('no lineage: %s', id => { expect(gapRankingExclusion(id)).toMatch(/cannot be traced/); });
  test.each([
    'nea.qwi_avg_quarterly_earnings', 'mortgage_denial_rate', 'qwi_employment_count_2024', 'qwi_employment_share_2024', 'qwi_monthly_earnings_2024',
  ])('wrong values: %s', id => { expect(gapRankingExclusion(id)).toMatch(/being corrected/); });
  test('qwi.avg_employment is excluded for counties only', () => {
    expect(gapRankingExclusion('qwi.avg_employment', { level: 'county' })).toMatch(/being corrected/);
    expect(gapRankingExclusion('qwi.avg_employment', { level: 'state' })).toBeNull();
  });
  test('cfpb HMDA 2024: only multiracial and NHPI (small n) are withheld', () => {
    expect(gapRankingExclusion('cfpb_hmda_mortgage_denial_rate_ne_2024', { race: 'multiracial' })).toMatch(/too few cases/);
    expect(gapRankingExclusion('cfpb_hmda_mortgage_denial_rate_ne_2024', { race: 'nhpi' })).toMatch(/too few cases/);
    expect(gapRankingExclusion('cfpb_hmda_mortgage_denial_rate_ne_2024', { race: 'black' })).toBeNull();
    expect(gapRankingExclusion('cfpb_hmda_mortgage_denial_rate_ne_2024')).toBeNull();
  });
  test('released after batches 1-2 and API re-verification: ABS, qwi.avg_annual_earnings, human trafficking, every FBI pooled series incl. Thurston and Knox', () => {
    expect(gapRankingExclusion('abs_employer_firms', { level: 'state', year: 2019 })).toBeNull();
    expect(gapRankingExclusion('qwi.avg_annual_earnings')).toBeNull();
    expect(gapRankingExclusion('nea_cj_fbi_arrests_human_trafficking_count')).toBeNull();
    for (const id of ['nea_cj_fbi_arrests_burglary_rate_per100k_pooled5yr', 'nea_cj_fbi_shr_homicide_victims_count_pooled5yr', 'nea_cj_fbi_arrests_count_pooled5yr', 'nea_cj_fbi_hate_crime_incidents_count_pooled5yr']) {
      for (const geographyId of ['31173', '31107', '31055']) expect(gapRankingExclusion(id, { geographyId })).toBeNull();
    }
  });
  test('screening-sensitive cancer incidence is context only (topic-cancer); mortality, stage share, other sites stay rankable', () => {
    for (const id of ['cancer.incidence_rate.female_breast', 'cancer.incidence_rate_5yr.prostate', 'cancer.incidence_rate.thyroid_female', 'cancer.incidence_rate.melanoma', 'cancer.incidence_rate_5yr.female_breast_hr_pos_her2_neg']) {
      expect(gapRankingExclusion(id)).toMatch(/screening/);
    }
    for (const id of ['cancer.incidence_rate.lung_bronchus', 'cancer.incidence_rate.all_sites', 'cancer.death_rate.female_breast', 'cancer.incidence_count_5yr.prostate']) {
      expect(gapRankingExclusion(id)).toBeNull();
    }
  });
  test('verified series stay rankable', () => {
    expect(gapRankingExclusion('nea_cj_fbi_arrest_rate_per100k')).toBeNull();
    expect(gapRankingExclusion('acs_poverty_rate_v2', { geographyId: '31055', level: 'county', year: 2024 })).toBeNull();
  });
});

describe('pooled rural/urban areas (shard level region) are not places', () => {
  const fs = require('fs'); const path = require('path');
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'indicator_registry.json'), 'utf8')) as { indicators: Record<string, { pooled?: boolean; pooled_area?: boolean; hidden?: boolean; supersededBy?: string }> };
  const registry = doc.indicators;
  const allIds = Object.keys(registry);
  const flagged = allIds.filter(k => registry[k].pooled_area === true);
  const notFlagged = allIds.filter(k => registry[k].pooled_area !== true);
  const POOLED_TEXT = /pooled rural or urban area/;

  test('the embedded id list equals the registry flag pooled_area exactly (regenerate: node scripts/audits/disparity-verify/gen-pooled-area-ids.mjs)', () => {
    const { POOLED_AREA_INDICATOR_IDS } = require('@/lib/known-pooled-area-ids');
    expect(flagged.length).toBeGreaterThanOrEqual(23);
    expect([...POOLED_AREA_INDICATOR_IDS].sort()).toEqual([...flagged].sort());
  });
  test('EVERY registry id flagged pooled_area is excluded from gap, ratio and ranking, at every level and with no context', () => {
    for (const id of flagged) {
      expect(isPooledAreaId(id)).toBe(true);
      for (const ctx of [{}, { level: 'county' }, { level: 'state', geographyId: '31' }, { level: 'place', geographyId: '3137000' }, { level: 'region', geographyId: 'rural_pool_frontier' }]) {
        expect(gapRankingExclusion(id, ctx)).toMatch(POOLED_TEXT);
      }
    }
  });
  test('no registry id WITHOUT the flag is excluded for the pooled-area reason (nothing lost from the non-pooled set), time-pooled series included', () => {
    for (const id of notFlagged) {
      expect(isPooledAreaId(id)).toBe(false);
      for (const level of ['state', 'county']) expect(gapRankingExclusion(id, { level, geographyId: '31055' }) ?? '').not.toMatch(POOLED_TEXT);
    }
    const timePooled = allIds.filter(k => registry[k].pooled === true && registry[k].pooled_area !== true);
    expect(timePooled.length).toBeGreaterThan(500); // the flag `pooled` is overloaded: cancer 5-year, disability, ...
    for (const id of timePooled) expect(isPooledAreaId(id)).toBe(false);
  });
  test('an id that looks like a pooled area but is not flagged is NOT excluded (the rule is the registry flag, not the prefix)', () => {
    expect(isPooledAreaId('rural_pool_not_in_the_registry')).toBe(false);
    expect(gapRankingExclusion('rural_pool_not_in_the_registry', { level: 'county', geographyId: '31055' })).toBeNull();
  });
  test('the caller can pass the meta flag when it has it', () => {
    expect(gapRankingExclusion('some_future_indicator', { level: 'county', pooledArea: true })).toMatch(POOLED_TEXT);
    expect(gapRankingExclusion('some_future_indicator', { level: 'county', pooledArea: false })).toBeNull();
  });
  test.each([['region', 'rural_pool_frontier'], ['region', null], [null, 'rural_pool_nebraska'], ['REGION', 'rural_pool_micropolitan']])('a region geography (%s, %s) is excluded for any indicator', (level, gid) => {
    expect(gapRankingExclusion('acs5_b17001_poverty_rate', { level, geographyId: gid })).toMatch(POOLED_TEXT);
    for (const id of notFlagged.slice(0, 300)) expect(gapRankingExclusion(id, { level, geographyId: gid })).toMatch(POOLED_TEXT);
  });
  test('counties, places and the state keep their ratios', () => {
    for (const level of ['state', 'county', 'place', 'zcta', 'tract']) expect(gapRankingExclusion('acs5_b17001_poverty_rate', { level, geographyId: '31055' })).toBeNull();
  });
  test('Compare (real registry, every id published at county level): no pooled-area id is offered or counted missing, and every other visible id is either offered or listed as missing', () => {
    const { createRegistry } = require('@/lib/indicator-registry'); const { buildCatalog } = require('@/lib/compare-data');
    const reg = createRegistry(doc);
    const cat = buildCatalog(reg, allIds.map(id => ({ id, levels: { county: 5 }, published: { county: 5 } })));
    const flaggedSet = new Set(flagged);
    for (const id of flagged) expect(cat.servableIds.has(id)).toBe(false);
    expect(cat.unavailable.filter((u: { id: string }) => flaggedSet.has(u.id))).toEqual([]);
    const visibleNonPooled = notFlagged.filter(id => !registry[id].hidden && !registry[id].supersededBy);
    const accounted = new Set<string>([...cat.servableIds, ...cat.unavailable.map((u: { id: string }) => u.id)]);
    expect(visibleNonPooled.filter(id => !accounted.has(id))).toEqual([]);
    expect(cat.servableIds.size + cat.legacyOnly).toBe(visibleNonPooled.length);
    // a pooled-area flag that is only on the registry meta (id list not regenerated yet) is honoured too
    const probe = createRegistry({ schemaVersion: 1, indicators: { fresh_pool_x: { label: 'Fresh pool x', domain: 'economy', unit: 'percent_0_100', decimals: 1, kind: 'rate', direction: 'neutral', comparableAcrossRaces: true, pooled_area: true } } });
    const c2 = buildCatalog(probe, [{ id: 'fresh_pool_x', levels: { county: 3 }, published: { county: 3 } }]);
    expect(c2.servableIds.has('fresh_pool_x')).toBe(false); expect(c2.unavailable).toEqual([]); expect(c2.legacyOnly).toBe(0);
  });
});
