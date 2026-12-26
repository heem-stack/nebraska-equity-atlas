/**
 * /analyze/compare data layer (CMP-1, CMP-1b). The page used to read two legacy files (county + city, 5 domains) and
 * never touched the geography shards. These tests pin the rewire: the geography list covers state/county/place/ZIP/tract,
 * the indicator list is the registry's (not a hand-picked handful), one fetch per geography is a shard that fits the
 * budget, rows are de-duplicated, suppressed cells never carry a number, and every number is formatted in its unit.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { isPooledAreaId } from '../lib/disparity-exclusions';
import { encodeShard, shardUrl, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import {
  COMPARE_LEVELS, buildCompareGeos, buildCatalog, shardToCompareRows, loadGeoRows, clearGeoRowCache,
  normalizeRaceGroup, RACE_ORDER, raceLabel, compareYears, defaultCompareYear, idForYear, measuresFor, seriesFor,
  formatCompareValue, formatCompareDiff, compareCsv, type CompareRow,
} from '../lib/compare-data';

const DATA = path.join(__dirname, '..', 'public', 'data');
const readJson = <T,>(rel: string): T => JSON.parse(fs.readFileSync(path.join(DATA, rel), 'utf8')) as T;
const registryDoc = readJson<IndicatorRegistry>('indicator_registry.json');
const registry = createRegistry(registryDoc);
const shardIndex = readJson<{ levels: Record<string, Record<string, unknown>> }>('geo_shards/index.json');
const crosswalk = readJson<Array<{ geography_id: string; geography_type: string; name: string }>>('geo_crosswalk.json');
const dlMeta = readJson<{ indicators: Array<{ id: string; levels?: Record<string, number> }> }>('downloads_meta.json');

describe('geography list: state, county, place, ZIP and tract (CMP-1b)', () => {
  const geos = buildCompareGeos(shardIndex, crosswalk);
  const byLevel = (l: string) => geos.filter((g) => g.level === l);

  test('every shard in the index is offered, at all five levels', () => {
    expect(COMPARE_LEVELS.map((l) => l.level)).toEqual(['state', 'county', 'place', 'zcta', 'tract']);
    for (const { level } of COMPARE_LEVELS) {
      expect(byLevel(level).length).toBe(Object.keys(shardIndex.levels[level]).length);
      expect(byLevel(level).length).toBeGreaterThan(0);
    }
    expect(byLevel('state')).toHaveLength(1);
    expect(byLevel('county')).toHaveLength(93);
  });

  test('an id is never offered twice, so a row can be matched by its geography id alone', () => {
    const ids = geos.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('names read as places, not codes, and are unique within a level', () => {
    const name = (id: string) => geos.find((g) => g.id === id)?.name;
    expect(name('31')).toBe('Nebraska (statewide)');
    expect(name('31055')).toBe('Douglas County, Nebraska');
    expect(name('city_omaha')).toBe('Omaha, Nebraska');
    expect(name('68105')).toBe('ZIP 68105');
    expect(name('31001965400')).toMatch(/^Census Tract 9654, Adams County, Nebraska$/);
    for (const { level } of COMPARE_LEVELS) {
      const names = byLevel(level).map((g) => g.name);
      expect(new Set(names).size).toBe(names.length);
    }
    for (const g of geos) expect(g.name).not.toMatch(/^\d{5,}$|ZCTA5|^city_/);
  });

  test('the list is ordered statewide, counties, places, ZIP codes, tracts, each alphabetical', () => {
    const order = geos.map((g) => g.level);
    expect(order.join(',')).toBe([...order].sort((a, b) => COMPARE_LEVELS.findIndex((l) => l.level === a) - COMPARE_LEVELS.findIndex((l) => l.level === b)).join(','));
    const counties = byLevel('county').map((g) => g.name);
    expect(counties).toEqual([...counties].sort((a, b) => a.localeCompare(b)));
  });
});

describe('indicator catalog: the registry, not a hand-picked handful (CMP-1)', () => {
  const { entries, legacyOnly, servableIds } = buildCatalog(registry, dlMeta.indicators);

  test('lists far more than the 10 indicators the legacy files gave, across the domains the shards cover', () => {
    expect(entries.length).toBeGreaterThan(400);
    const domains = new Set(entries.map((e) => e.domain));
    expect(domains.size).toBe(14); // Release 2: the three domains that had no shard data are covered too
  });

  test('only visible registry ids appear: nothing superseded, hidden or unregistered', () => {
    for (const e of entries) {
      const m = registry.get(e.id);
      expect(m).toBeDefined();
      expect(m!.supersededBy).toBeUndefined();
      expect(m!.hidden).not.toBe(true);
    }
  });

  test('no indicator twice, and no two entries of one domain share a label', () => {
    const ids = entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = entries.map((e) => `${e.domain}|${e.label}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('labels are reader text, never a raw id, and every entry names the levels it has data at', () => {
    for (const e of entries) {
      expect(e.label.length).toBeGreaterThan(2);
      expect(e.label).not.toBe(e.id);
      expect(e.levels.length).toBeGreaterThan(0);
    }
  });

  test('the indicators the shards do not hold are counted, so the page can say so instead of hiding them', () => {
    const visible = registry.ids().filter((id) => { const m = registry.get(id)!; return !m.supersededBy && !m.hidden && !isPooledAreaId(id); }); // pooled rural/urban areas are not places: neither offered nor counted as missing
    const members = entries.flatMap((e) => e.variants.flatMap((v) => v.ids));
    expect(new Set(members).size).toBe(members.length); // every registry id sits in exactly one entry
    expect(members.length + legacyOnly).toBe(visible.length);
    expect(servableIds.size).toBe(members.length);
  });
});

describe('one picker entry per indicator: years, vintages and survey variants live behind other controls (R2)', () => {
  const { entries } = buildCatalog(registry, dlMeta.indicators);
  const byLabel = (re: RegExp) => entries.filter((e) => re.test(e.label));

  test('no label carries a year range, a survey tag, an id, an underscore or an ellipsis', () => {
    for (const e of entries) {
      expect(e.label).not.toMatch(/\((?:19|20)\d\d(?:\s*[-–]\s*(?:19|20)?\d\d)?\)\s*$/);
      // the survey tag is a control (variant) unless the entry only exists as 1-year estimates
      if (/\(ACS 1-year\)/i.test(e.label)) expect(e.variants.map((v) => v.key)).toEqual(['1yr']);
      expect(e.label).not.toMatch(/_|…|\.\.\.\s*$/);
      expect(e.label).not.toBe(e.id);
      expect((e.label.match(/\(/g) ?? []).length).toBe((e.label.match(/\)/g) ?? []).length);
    }
  });

  test('the versions of one BRFSS question are one entry with several ids; the years come from the data', () => {
    const dep = byLabel(/^Ever told you that you have a form of depression$/);
    expect(dep).toHaveLength(1);
    expect(dep[0].variants).toHaveLength(1);
    expect(dep[0].variants[0].ids).toEqual(expect.arrayContaining(['brfss_q.addepev2', 'brfss_q.addepev3']));
    expect(byLabel(/^Ever told you have COPD$/)[0].variants[0].ids).toHaveLength(5); // the four question versions plus the 2025 single-year series folded in Release 2 (label now carries its year like its siblings)
    expect(byLabel(/^Ever told you have COPD$/)).toHaveLength(1);
  });

  test('ACS 5-year and 1-year estimates are one entry with two named variants, not two list rows', () => {
    const pov = entries.filter((e) => e.domain === 'economics' && e.label === 'Poverty rate');
    expect(pov).toHaveLength(1);
    expect(pov[0].variants.map((v) => v.label)).toEqual(['ACS 5-year estimates', 'ACS 1-year estimates']);
    expect(pov[0].variants[0].ids).toEqual(['acs_poverty_rate_v2']);
    expect(pov[0].variants[1].ids).toEqual(['acs_poverty_rate_v2_1yr']);
    expect(pov[0].id).toBe('acs_poverty_rate_v2');
  });

  test('different series that the registry titles alike stay apart and say how, in words', () => {
    const reg = entries.filter((e) => e.domain === 'civic' && /^Registered to vote, citizens 18\+/.test(e.label));
    expect(reg).toHaveLength(3);
    expect(reg.map((e) => e.label).sort()).toEqual([
      'Registered to vote, citizens 18+',
      'Registered to vote, citizens 18+ (pooled midterm)',
      'Registered to vote, citizens 18+ (pooled presidential)',
    ]);
  });

  test('no two entries of a domain share a label, and an entry has a variant with ids', () => {
    const keys = entries.map((e) => `${e.domain}|${e.label}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of entries) { expect(e.variants.length).toBeGreaterThan(0); for (const v of e.variants) expect(v.ids.length).toBeGreaterThan(0); }
  });

  test('the list is much shorter than the id list because families are merged', () => {
    const ids = entries.flatMap((e) => e.variants.flatMap((v) => v.ids)).length;
    expect(entries.length).toBeLessThan(ids - 100);
  });
});

describe('years across the ids of one entry', () => {
  const r = (id: string, year: number | string, over: Partial<CompareRow> = {}): CompareRow =>
    ({ indicator_id: id, domain: 'health', geography_id: 'A', race_group: 'black', value: 5, year, ...over } as CompareRow);
  const idsList = ['q2', 'q3'];

  test('the year list is the union over the ids, newest first, and the id that holds a year answers for it', () => {
    const a = [r('q2', 2016), r('q2', 2018), r('q3', 2019), r('q3', 2024)];
    const b = [r('q2', 2018, { geography_id: 'B' }), r('q3', 2024, { geography_id: 'B' })];
    expect(compareYears(a, idsList, '')).toEqual([2024, 2019, 2018, 2016]);
    expect(defaultCompareYear(a, b, idsList, '')).toBe(2024);
    expect(idForYear(a, b, idsList, '', 2018)).toBe('q2');
    expect(idForYear(a, b, idsList, '', 2024)).toBe('q3');
  });

  test('a single id still works as before', () => {
    expect(compareYears([r('q2', 2016)], 'q2', '')).toEqual([2016]);
  });
});

describe('shard rows (one fetch per geography, within the budget)', () => {
  const shardPath = (level: string, id: string) => path.join(DATA, 'geo_shards', level, `${id}.json`);

  test('a county shard decodes to compare rows keyed by the shard id, with no duplicate cell', () => {
    const shard = JSON.parse(fs.readFileSync(shardPath('county', '31055'), 'utf8')) as GeoShard;
    const rows = shardToCompareRows(shard);
    expect(rows.length).toBeGreaterThan(1000);
    expect(new Set(rows.map((r) => r.geography_id))).toEqual(new Set(['31055']));
    const keys = rows.map((r) => [r.indicator_id, r.measure ?? '', r.race_group, r.year].join('|'));
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(rows.map((r) => r.indicator_id)).size).toBeGreaterThan(300);
    // every race group in the shard maps onto one of the known groups (no 'All Races' / 'Latino' spelling variants left over)
    expect(Array.from(new Set(rows.filter((r) => !RACE_ORDER.includes(r.race_group)).map((r) => r.race_group)))).toEqual([]);
  });

  test('a suppressed cell keeps no number: the raw value never leaves the loader', () => {
    const shard = JSON.parse(fs.readFileSync(shardPath('county', '31055'), 'utf8')) as GeoShard;
    const rows = shardToCompareRows(shard);
    const suppressed = rows.filter((r) => r.suppressed);
    expect(suppressed.length).toBeGreaterThan(0);
    for (const r of suppressed) expect(r.value).toBeNull();
    for (const r of rows.filter((x) => !x.suppressed)) expect(typeof r.value).toBe('number');
  });

  test('geography names used in rows are the same ids the picker offers', () => {
    const geos = buildCompareGeos(shardIndex, crosswalk);
    expect(geos.find((g) => g.id === '31055')).toBeDefined();
  });

  // What this protects: Compare fetches ONE shard per geography, so the biggest shard of a level is the most a visitor downloads for
  // one side. The ceiling is the data gate's own per-geography cap (scripts/data-quality/shard-budget.mjs, default --limit-kb=400,
  // "one page must never load more than ~400 KB gzipped for its geography"). It used to be a separate, undocumented 250 KB figure
  // (added 2026-12-21, one day after the 400 KB coordinator budget) that only Douglas exceeded once more series were published
  // (324 KB gz, 2026-12-24); two budgets that disagree make the test fail while the gate is green. Reading the cap from the gate
  // script keeps them one number.
  const gateCapKb = Number(/--limit-kb=(\d+)/.exec(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'data-quality', 'shard-budget.mjs'), 'utf8'))?.[1]);
  test('the gate cap is a real number (400 KB gzip per geography)', () => { expect(gateCapKb).toBe(400); });
  test.each(['county', 'place', 'zcta', 'tract'])('the largest %s shard fits the data gate cap (400 KB gzip)', (level) => {
    const dir = path.join(DATA, 'geo_shards', level);
    const biggest = fs.readdirSync(dir).map((f) => ({ f, s: fs.statSync(path.join(dir, f)).size })).sort((a, b) => b.s - a.s)[0];
    const gz = zlib.gzipSync(fs.readFileSync(path.join(dir, biggest.f))).length;
    expect(gz).toBeLessThanOrEqual(gateCapKb * 1024);
  });

  test('de-duplication keeps the published value over a suppressed twin, and a CV > 0.40 estimate is flagged unreliable', () => {
    const base = { geography_level: 'county', geography_id: '31001', indicator_id: 'x_rate', indicator: 'X rate', domain: 'health', unit: 'percent', year: 2022 };
    const shard = encodeShard({ level: 'county', id: '31001', gid: '31001' }, [
      { ...base, race_group: 'black', raceth_label: 'Black', value: 12.5, suppressed: true, suppression_reason: 'low_n' },
      { ...base, race_group: 'black', raceth_label: 'Black', value: 11.2 },
      { ...base, race_group: 'white', raceth_label: 'White', value: 8.1 },
      { ...base, race_group: 'asian', raceth_label: 'Asian', value: 5, moe: 9 }, // CV = 9/1.645/5 > 0.4
      { ...base, race_group: 'hispanic', raceth_label: 'Latino', value: null },
    ]);
    const rows = shardToCompareRows(shard);
    const black = rows.filter((r) => r.race_group === 'black');
    expect(black).toHaveLength(1);
    expect(black[0].value).toBe(11.2);
    expect(black[0].suppressed).toBeFalsy();
    const asian = rows.find((r) => r.race_group === 'asian')!;
    expect(asian.value).toBeNull();
    expect(asian.suppressed).toBe(true);
    expect(rows.find((r) => r.race_group === 'hispanic')).toBeUndefined(); // no value and not flagged: nothing to show
  });
});

describe('loadGeoRows: fetches exactly one shard per geography and caches it', () => {
  const geo = { id: '31055', level: 'county' as const, name: 'Douglas County, Nebraska' };
  const shardJson = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'county', '31055.json'), 'utf8')) as GeoShard;
  beforeEach(() => clearGeoRowCache());

  test('requests only the geography shard url and decodes it once', async () => {
    const urls: string[] = [];
    // no <level>-parts.json manifest exists: the manifest lookup answers 404 (unsplit) and is made once per fetcher; the core shard is fetched once
    const fetcher = async (u: string) => { urls.push(u); return u.endsWith('-parts.json') ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => shardJson }; };
    const a = await loadGeoRows(geo, fetcher);
    const b = await loadGeoRows(geo, fetcher);
    expect(urls.filter((u) => !u.endsWith('-parts.json'))).toEqual([shardUrl('county', '31055')]);
    expect(b).toBe(a);
    expect(a.length).toBeGreaterThan(1000);
  });

  test('a failed fetch rejects and is not cached, so Try again works', async () => {
    let n = 0;
    const fetcher = async (u: string) => {
      if (u.endsWith('-parts.json')) return { ok: false, status: 404, json: async () => ({}) };
      n++; return n === 1 ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => shardJson };
    };
    await expect(loadGeoRows(geo, fetcher)).rejects.toThrow(/404/);
    await expect(loadGeoRows(geo, fetcher)).resolves.toBeDefined();
    expect(n).toBe(2);
  });
});

describe('choosing what to show for two geographies', () => {
  const r = (over: Partial<CompareRow>): CompareRow => ({
    indicator_id: 'i1', domain: 'economics', geography_id: 'A', race_group: 'black', value: 10, year: 2022, ...over,
  } as CompareRow);

  test('race codes of every source map onto one group; all-races totals are labelled as totals, not as a state average', () => {
    expect(normalizeRaceGroup('B')).toBe('black');
    expect(normalizeRaceGroup('multi')).toBe('multiracial');
    expect(normalizeRaceGroup('All Races')).toBe('all');
    expect(normalizeRaceGroup('total')).toBe('all');
    expect(normalizeRaceGroup('people_of_color')).toBe('people_of_color');
    expect(raceLabel('all')).toBe('All races');
    expect(RACE_ORDER).toEqual(expect.arrayContaining(['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color', 'unknown', 'all']));
  });

  test('years are listed newest first, period strings sort by their last year, and the default is the newest year both geographies share', () => {
    const rows = [r({ year: 2020 }), r({ year: 2022 }), r({ year: '2014-2016' }), r({ geography_id: 'B', year: 2022 }), r({ geography_id: 'B', year: 2023 })];
    expect(compareYears(rows, 'i1', '')).toEqual([2023, 2022, 2020, '2014-2016']);
    const a = rows.filter((x) => x.geography_id === 'A'); const b = rows.filter((x) => x.geography_id === 'B');
    expect(defaultCompareYear(a, b, 'i1', '')).toBe(2022);
    expect(defaultCompareYear(a, [], 'i1', '')).toBe(2022);
    expect(defaultCompareYear([], [], 'i1', '')).toBeNull();
  });

  test('a year with only suppressed cells is not offered as the shared default', () => {
    const a = [r({ year: 2023, value: null, suppressed: true }), r({ year: 2022 })];
    const b = [r({ geography_id: 'B', year: 2023 }), r({ geography_id: 'B', year: 2022 })];
    expect(defaultCompareYear(a, b, 'i1', '')).toBe(2022);
  });

  test('measures of one indicator are listed once each', () => {
    const rows = [r({ measure: 'm1' }), r({ measure: 'm1', race_group: 'white' }), r({ measure: 'm2' }), r({ indicator_id: 'other', measure: 'zz' })];
    expect(measuresFor(rows, 'i1')).toEqual(['m1', 'm2']);
    expect(measuresFor([r({})], 'i1')).toEqual([]);
  });

  test('a series has one cell per race group in the fixed order, lists suppressed groups apart and never sums groups', () => {
    const rows = [
      r({ race_group: 'white', value: 6 }), r({ race_group: 'black', value: 9 }),
      r({ race_group: 'hispanic', value: 77777, suppressed: true, suppression_reason: 'high_moe' }),
      r({ race_group: 'all', value: 7 }), r({ race_group: 'people_of_color', value: 8 }), r({ race_group: 'other', value: 4 }),
      r({ year: 2021, race_group: 'asian', value: 3 }),
    ];
    const s = seriesFor(rows, { geoId: 'A', indicatorId: 'i1', measure: '', year: 2022 });
    expect(s.cells.map((c) => c.race)).toEqual(['black', 'white', 'other', 'people_of_color', 'all']);
    expect(s.cells.map((c) => c.value)).toEqual([9, 6, 4, 8, 7]);
    expect(s.suppressed.map((c) => c.race)).toEqual(['hispanic']);
    expect(JSON.stringify(s)).not.toContain('77777');
    expect(s.cells.some((c) => c.value === 9 + 6 + 4 + 8 + 7)).toBe(false);
  });
});

describe('numbers carry their unit and thousands separators', () => {
  const reg = createRegistry({
    schemaVersion: 1,
    indicators: {
      pov: { label: 'Poverty rate', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'rate', direction: 'lower_better', comparableAcrossRaces: true, unitLabel: 'percent' },
      mhi: { label: 'Median household income', domain: 'economics', unit: 'usd', decimals: 0, kind: 'amount', direction: 'higher_better', comparableAcrossRaces: true, unitLabel: 'dollars' },
      pop: { label: 'Population', domain: 'demographics', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, unitLabel: 'count' },
    },
  } as IndicatorRegistry);

  test('percent, dollars and counts', () => {
    expect(formatCompareValue(reg, 'pov', '', 25.317)).toBe('25.3%');
    expect(formatCompareValue(reg, 'mhi', '', 40000)).toBe('$40,000');
    expect(formatCompareValue(reg, 'pop', '', 1234567)).toBe('1,234,567');
    expect(formatCompareValue(reg, 'pov', '', null)).toBe('N/A');
  });

  test('before the registry arrives, the row unit still gives a readable number (never 40000.00)', () => {
    expect(formatCompareValue(null, 'mhi', '', 40000, 'usd')).toBe('$40,000');
    expect(formatCompareValue(null, 'pov', '', 25.3, 'percent')).toBe('25.3%');
    expect(formatCompareValue(null, 'pop', '', 1234567.4, 'count')).toBe('1,234,567');
  });

  test('a difference is signed and carries its unit', () => {
    expect(formatCompareDiff(reg, 'pov', '', 1.25)).toBe('+1.3 pts');
    expect(formatCompareDiff(reg, 'mhi', '', -2500)).toBe('-$2,500');
    expect(formatCompareDiff(reg, 'pov', '', null)).toBe('N/A');
  });
});

describe('CSV export', () => {
  test('a geography name with a comma stays one column, and quotes are doubled', () => {
    const csv = compareCsv({
      indicator: 'Poverty rate', year: 2022, unit: 'percent',
      geoA: 'Douglas County, Nebraska', geoB: 'Say "Hi" Town',
      rows: [{ race: 'Black', a: 25.3, b: null }],
    });
    const lines = csv.split('\n');
    expect(lines[0]).toBe('Race,"Douglas County, Nebraska","Say ""Hi"" Town"');
    expect(lines[1]).toBe('Black,25.3,');
    expect(csv).toMatch(/Poverty rate/);
    expect(csv).toMatch(/2022/);
  });
});

describe('registry quirk: average household size is typed as a ratio', () => {
  test('is shown as a plain number of people, never "2.41x"', () => {
    const real = createRegistry(registryDoc);
    expect(formatCompareValue(real, 'acs5_b25010_avg_household_size', '', 2.414)).not.toMatch(/x$/);
    expect(formatCompareValue(real, 'acs5_b25010_avg_household_size', '', 2.414)).toBe('2.41');
    // a true ratio keeps its x
    expect(formatCompareValue(real, 'acs_earnings_ratio_female_to_male_ftyr', '', 0.82)).toMatch(/x$/);
  });
});
