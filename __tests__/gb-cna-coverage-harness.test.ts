/**
 * Coverage proof for the Grant Builder needs statement and the CNA tool (stat-coverage).
 * Runs scripts/audits/gb-cna-coverage/harness.ts on a bounded sample (at least 5 geographies per level plus anchors, every race group,
 * every year of each shard) against the REAL data objects of both tools, and FAILS when a published value of the served data is neither
 * carried by the tool nor excluded with a stated reason (a silently dropped cell), when a drop cannot be attributed to a layer, or when
 * a statistical cross-check (traceability to the shard, recomputed ratio, direction, race basis, scope) fails.
 * Full run (all 2,000+ geographies): node scripts/audits/gb-cna-coverage/run.mjs
 */
import {
  LEVELS, buildUniverse, cellKey, componentWiring, curatedCnaTrace, loadGeoShardRowsReader, loaderChecks, shardLoaderContract, openData, pickGeos, reachability, registryMeasureLabelCollisions, run, supersededCycles, supersededToNowhere, uKey,
  type DropSeries, type Level, type RunResult,
} from '../scripts/audits/gb-cna-coverage/harness';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { decodeShard, type GeoShard } from '../lib/geo-shard';

jest.setTimeout(900_000);

const ANCHORS: { level: Level; id: string }[] = [
  { level: 'state', id: '31' }, { level: 'county', id: '31055' }, { level: 'county', id: '31109' },
  { level: 'place', id: 'city_omaha' }, { level: 'zcta', id: '68104' },
];
const data = openData(process.cwd());

let result: RunResult;
beforeAll(() => {
  result = run(data, { perLevel: 5, anchors: ANCHORS, rankingChecks: false, cnaTableYears: 'default' });
});

function totals(tool: 'gb' | 'cna', cls: 'P' | 'F') {
  const t = { universe: 0, carried: 0, excluded: 0, dropped: 0, unexplained: 0, layers: {} as Record<string, number> };
  for (const [k, n] of result.counts.map) {
    const [kt, kc, status, why] = k.split('|');
    if (kt !== tool || kc !== cls) continue;
    t.universe += n;
    t[status as 'carried' | 'excluded' | 'dropped'] += n;
    if (status === 'dropped') t.layers[why] = (t.layers[why] ?? 0) + n;
    if (why === 'unexplained') t.unexplained += n;
  }
  return t;
}

describe('harness sample is bounded and complete', () => {
  it('covers at least 5 geographies of every level (the one state shard for state), every race group and every year of the sampled shards', () => {
    for (const level of LEVELS) expect(result.geosEvaluated.filter((g) => g.level === level).length).toBeGreaterThanOrEqual(level === 'state' ? 1 : 5); // Nebraska has one state shard
    const races = new Set<string>();
    const years = new Set<number>();
    for (const k of result.counts.map.keys()) { const p = k.split('|'); races.add(p[6]); years.add(Number(p[7])); }
    for (const r of ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'all']) expect(races.has(r)).toBe(true);
    expect(years.size).toBeGreaterThanOrEqual(20);
    expect(Math.min(...years)).toBeLessThanOrEqual(2000);
    expect(Math.max(...years)).toBeGreaterThanOrEqual(2024);
  });

  it('every universe cell is accounted for exactly once per tool (carried + excluded + dropped = universe)', () => {
    const universeCells = result.geosEvaluated.reduce((a, g) => a + g.universeCells, 0);
    for (const tool of ['gb', 'cna'] as const) {
      const p = totals(tool, 'P');
      const f = totals(tool, 'F');
      expect(p.carried + p.excluded + p.dropped).toBe(p.universe);
      expect(p.universe + f.universe).toBe(universeCells);
    }
    const published = result.geosEvaluated.reduce((a, g) => a + g.publishedCells, 0);
    expect(totals('gb', 'P').universe).toBe(published);
    expect(totals('cna', 'P').universe).toBe(published);
  });
});

describe('harness detection works (a dropped cell is found, a carried one is not)', () => {
  it('buildUniverse keeps a suppressed row as a flagged cell, a CV>0.40 row as flagged, and a published row as P', () => {
    const rows = [
      { indicator_id: 'acs_poverty_rate_v2', geography_id: '31', geography_level: 'state', race_group: 'black', value: 20, year: 2024 },
      { indicator_id: 'acs_poverty_rate_v2', geography_id: '31', geography_level: 'state', race_group: 'asian', value: 9, year: 2024, suppressed: true, suppression_reason: 'low_n' },
      { indicator_id: 'acs_poverty_rate_v2', geography_id: '31', geography_level: 'state', race_group: 'nhpi', value: 30, year: 2024, moe: 60 },
      { indicator_id: 'acs_poverty_rate_v2', geography_id: '31', geography_level: 'state', race_group: 'other', value: null, year: 2024 },
    ] as never;
    const u = buildUniverse(rows, data.registry);
    expect(u.get(uKey('acs_poverty_rate_v2', '', 'black', '2024'))?.cls).toBe('P');
    expect(u.get(uKey('acs_poverty_rate_v2', '', 'asian', '2024'))?.cls).toBe('F');
    expect(u.get(uKey('acs_poverty_rate_v2', '', 'nhpi', '2024'))?.cls).toBe('F');
    expect(u.get(uKey('acs_poverty_rate_v2', '', 'other', '2024'))?.cls).toBe('F');
  });

  it('two source rows of one cell that disagree are flagged as a conflict', () => {
    const rows = [
      { indicator_id: 'acs_poverty_rate_v2', geography_id: '31', geography_level: 'state', race_group: 'black', value: 20, year: 2024 },
      { indicator_id: 'acs_poverty_rate_v2', geography_id: '31', geography_level: 'state', race_group: 'black', value: 21, year: 2024 },
    ] as never;
    const c = buildUniverse(rows, data.registry).get(uKey('acs_poverty_rate_v2', '', 'black', '2024'));
    expect(c?.conflict).toBe(true);
    expect(c?.conflictPublished).toBe(true);
  });

  it('the universe of a real shard equals its published rows (nothing invented, nothing lost)', () => {
    const shard = data.loadShard('state', '31')!;
    const rows = decodeShard(shard);
    const u = buildUniverse(rows, data.registry);
    const keys = new Set(rows.map((r) => uKey(r.indicator_id, r.measure ?? '', String(r.race_group ?? '').trim() || 'unknown', String(r.year ?? 'undated'))));
    expect(u.size).toBeLessThanOrEqual(rows.length);
    expect(u.size).toBe(keys.size);
  });

  it('the tally key round-trips', () => {
    const k = cellKey('gb', 'P', 'dropped', 'whitelist', 'health', 'zcta', 'black', 2022);
    expect(k.split('|')).toEqual(['gb', 'P', 'dropped', 'whitelist', 'health', 'zcta', 'black', '2022']);
  });

  it('reachability knows the CNA picker (county and place only today) and every crosswalk entry has a shard', () => {
    const reach = reachability(data);
    expect(reach.gb('zcta', '68104')).toBe(true);
    expect(reach.cna('state', '31')).toBe(true);
    for (const g of data.crosswalk) {
      const ref = g.geography_type === 'county' ? { level: 'county' as Level, id: g.geography_id.slice(-5) } : null;
      if (ref) expect(data.shardIds('county')).toContain(ref.id);
    }
    expect(pickGeos(data, ['county'], 5).length).toBeGreaterThanOrEqual(5);
  });
});

describe('coverage: no published value is silently dropped', () => {
  const describeDrops = (tool: 'gb' | 'cna', cls: 'P' | 'F') => {
    const t = totals(tool, cls);
    const bySeries = (result.drops as DropSeries[]).filter((d) => d.tool === tool && d.cls === cls);
    const top = new Map<string, number>();
    for (const d of bySeries) top.set(`${d.layer}:${d.detail}`, (top.get(`${d.layer}:${d.detail}`) ?? 0) + d.years.length);
    return `${tool} ${cls}: ${t.dropped} of ${t.universe} dropped; layers ${JSON.stringify(t.layers)}; top ${JSON.stringify([...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5))}`;
  };

  for (const tool of ['gb', 'cna'] as const) {
    it(`${tool}: every published value is carried or excluded with a reason (0 silently dropped)`, () => {
      expect({ summary: describeDrops(tool, 'P'), dropped: totals(tool, 'P').dropped }).toEqual({ summary: expect.any(String), dropped: 0 });
    });
    it(`${tool}: every flagged (suppressed / unreliable / empty) cell is carried with its flag or excluded with a reason`, () => {
      expect({ summary: describeDrops(tool, 'F'), dropped: totals(tool, 'F').dropped }).toEqual({ summary: expect.any(String), dropped: 0 });
    });
    it(`${tool}: no drop is unexplained (every dropped cell is attributed to a layer)`, () => {
      expect(totals(tool, 'P').unexplained + totals(tool, 'F').unexplained).toBe(0);
    });
  }
});

describe('statistical accuracy cross-checks', () => {
  const failures = (prefix: string) => result.accuracy.filter((a) => `${a.tool}:${a.check}`.startsWith(prefix));
  const sample = (list: typeof result.accuracy) => list.slice(0, 5).map((a) => `${a.level}:${a.geo} ${a.indicator_id} ${a.race ?? ''} ${a.detail}`);

  it('checks actually ran (not a vacuous pass)', () => {
    expect(result.accuracyChecked.get('gb:record_ratio_recompute')).toBeGreaterThan(100);
    expect(result.accuracyChecked.get('cna:table_value_traces_to_shard')).toBeGreaterThan(100);
    expect(result.accuracyChecked.get('gb:record_unit_vs_registry')).toBeGreaterThan(100);
  });

  const mustBeZero: [string, string][] = [
    ['gb:parts_row_count', 'core + parts decode to exactly the rows geo_shards/index.json counts for the unsplit shard (nothing lost by the core/parts split)'],
    ['gb:value_equals_shard_cell', 'every Grant Builder cell equals the served shard value (scale applied)'],
    ['gb:matrix_cell_exists_in_shard', 'no Grant Builder value without a shard cell'],
    ['gb:flagged_cell_published', 'a suppressed or unreliable cell is never published by the Grant Builder'],
    ['gb:published_cell_carried_as_flagged', 'a published value is not hidden by the Grant Builder'],
    ['gb:record_ratio_recompute', 'every Grant Builder ratio recomputes from its two published values'],
    ['gb:record_verdict_vs_direction', 'every Grant Builder verdict follows the registry direction'],
    ['gb:record_unit_vs_registry', 'units agree with the registry'],
    ['gb:record_race_basis_vs_registry', 'race basis wording agrees with the registry'],
    ['gb:reference_traces_to_state_shard', 'the State Average traces to a published state shard value'],
    ['gb:ratio_reference_is_local_all_not_state_average', 'a ratio labelled Nebraska State Average is taken against the State Average'],
    ['gb:statewide_place_mix', 'statewide and place figures are never mixed'],
    ['gb:scope_wording_single', 'one geography wording per statement'],
    ['cna:value_equals_shard_cell', 'every CNA cell equals the served shard value'],
    ['cna:flagged_cell_published', 'a suppressed or unreliable cell is never published by the CNA'],
    ['cna:published_cell_carried_as_flagged', 'a published value is not hidden by the CNA'],
    ['cna:published_value_missing_from_table', 'every published value of the table year appears in the CNA race table'],
    ['cna:table_value_traces_to_shard', 'every CNA table value traces to the shard'],
    ['cna:table_ratio_recompute', 'every CNA ratio recomputes from the raw shard values of the same year'],
    ['cna:table_verdict_vs_direction', 'every CNA verdict follows the registry direction'],
    ['cna:table_rank_monotone', 'CNA ranks are monotone in the indicator direction'],
    ['cna:table_rank_ties', 'equal values share a CNA rank'],
    ['cna:table_rank_only_race_groups', 'CNA ranks only race groups'],
    ['cna:entry_vs_registry', 'CNA unit and direction agree with the registry'],
    ['cna:block_titles_unique', 'no two CNA blocks of one geography carry the same title'],
    ['cna:conflicting_duplicate_cells_in_shard', 'no served cell has two disagreeing source rows'],
    ['cna:curated_value_stale_vs_shard', 'a curated CNA value equals a cell of the shard series it is bound to'],
    ['cna:flagged_shard_value_shown_without_caveat', 'a typed CNA value that equals a flagged shard cell carries its caveat'],
    ['cna:curated_ratio_recompute', 'curated CNA ratios recompute'],
    ['cna:curated_rendered_line', 'curated CNA lines print the published numbers'],
    ['cna:curated_statewide_scope', 'a CNA statement for a place says its curated figure is statewide'],
  ];
  for (const [check, what] of mustBeZero) {
    it(what, () => {
      const f = failures(check);
      expect({ check, n: f.length, sample: sample(f) }).toEqual({ check, n: 0, sample: [] });
    });
  }
});

describe('registry, loader and wiring layers', () => {
  it('every crosswalk geography has a shard and every shard has a crosswalk entry (nothing unreachable)', () => {
    const l = loaderChecks(data).loaderGaps;
    expect(l.map((g) => `${g.kind} ${g.level}:${g.id}`)).toEqual([]);
  });

  it('the registry has no supersession cycle (a cycle hides both members from every tool) and no replacement that is missing or hidden', () => {
    expect(supersededCycles(data)).toEqual([]);
    expect(supersededToNowhere(data)).toEqual([]);
  });

  it('no registry indicator has two measures with the same label (the tools could not tell them apart)', () => {
    // nea_wages_median_20221021 keeps three agecat measures under one label; both tools now title each block with the measure code, so nothing is dropped or ambiguous
    // (the harness checks that through cna:block_titles_unique); a NEW colliding id fails here.
    expect(registryMeasureLabelCollisions(data).filter((c) => c.id !== 'nea_wages_median_20221021').map((c) => `${c.id}: ${c.measures.join(', ')}`)).toEqual([]);
  });

  it('both tool components import the data objects this harness measures (a library carrier nobody renders is not coverage)', () => {
    const w = componentWiring(process.cwd());
    expect(Object.entries(w).filter(([, ok]) => !ok).map(([k]) => k)).toEqual([]);
  });

  it('every curated CNA value traces to a cell of its bound shard series; the one documented exception is the owner cost-burden convention', () => {
    const c = curatedCnaTrace(data);
    // economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023 is the HUD convention (households whose ratio is not calculated are excluded: 20.9%)
    // while the shard series acs5_b25140_owner_cost_burdened_rate counts them differently (17.3%); the supplement note states the convention.
    const known = new Set(['economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023']);
    const stale = c.indicators.filter((i) => i.shard_status === 'stale_vs_shard' && !known.has(i.id)).map((i) => i.id);
    expect(stale).toEqual([]);
    expect(c.accuracy.filter((a) => !(a.check === 'curated_value_stale_vs_shard' && known.has(a.indicator_id))).map((a) => `${a.check} ${a.indicator_id}`)).toEqual([]);
    expect(c.indicators.length).toBe(20);
  });

  it('reads every shard through the real readGeoShardRows: part files are not geographies, and a split loses no row', () => {
    // Nebraska's shard is already split into a core and domain parts (geo_shards/state-parts.json): the state level lists ONE geography, whose rows are core + every part
    expect(data.shardIds('state')).toEqual(['31']);
    const st = result.geosEvaluated.find((g) => g.level === 'state' && g.id === '31')!;
    expect(st.rows).toBe(st.coreRows + Object.values(st.partRows).reduce((a, n) => a + n, 0));
    expect(st.rows).toBe(st.indexRows);
    for (const l of LEVELS) for (const id of data.shardIds(l)) expect(/\.(economy|health|education|health_disability)$/.test(id)).toBe(false);
    for (const g of result.geosEvaluated) if (g.indexRows !== null) expect({ g: `${g.level}:${g.id}`, rows: g.rows }).toEqual({ g: `${g.level}:${g.id}`, rows: g.indexRows });
  });

  it('Douglas County (31055): the harness row count equals the unsplit shard, whether or not its county shard is split into core + parts', () => {
    const d = result.geosEvaluated.find((g) => g.level === 'county' && g.id === '31055')!;
    expect(d).toBeDefined();
    // the unsplit value: the builder's own total for the shard (counted before any split) ...
    expect(d.indexRows).not.toBeNull();
    expect(d.rows).toBe(d.indexRows);
    expect(d.coreRows + Object.values(d.partRows).reduce((a, n) => a + n, 0)).toBe(d.rows);
    // ... and, while the county file is not split, the single file decoded directly
    const manifestPath = path.join(process.cwd(), 'public', 'data', 'geo_shards', 'county-parts.json');
    if (!fs.existsSync(manifestPath)) {
      const direct = decodeShard(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'geo_shards', 'county', '31055.json'), 'utf8')) as GeoShard).length;
      expect(d.rows).toBe(direct);
      expect(d.partRows).toEqual({});
    } else {
      // split: the parts the manifest names for Douglas hold the rows it declares, and the harness read every one of them
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { parts: { key: string; ids?: string[]; rows?: number }[] };
      for (const p of m.parts) if (!p.ids || p.ids.includes('31055')) expect(d.partRows[p.key]).toBeGreaterThan(0);
      expect(Object.keys(d.partRows).sort()).toEqual(m.parts.filter((p) => !p.ids || p.ids.includes('31055')).map((p) => p.key).sort());
    }
    // Douglas values reach the tools: the universe of the geography has published cells for every GB domain it is expected to carry
    expect(d.publishedCells).toBeGreaterThan(0);
  });

  it('a county shard split into core + part is read back whole by the harness reader (synthetic split of the real Douglas shard)', () => {
    const real = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'geo_shards', 'county', '31055.json'), 'utf8')) as GeoShard;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gbcna-parts-'));
    try {
      const cut = Math.floor(real.rows.length / 3);
      fs.mkdirSync(path.join(tmp, 'county'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'county', '31055.json'), JSON.stringify({ ...real, rows: real.rows.slice(0, cut) }));
      fs.writeFileSync(path.join(tmp, 'county', '31055.economy.json'), JSON.stringify({ ...real, id: '31055.economy', rows: real.rows.slice(cut) }));
      fs.writeFileSync(path.join(tmp, 'county-parts.json'), JSON.stringify({ v: 1, parts: [{ key: 'economy', domains: ['economics'], ids: ['31055'] }] }));
      const read = loadGeoShardRowsReader(process.cwd());
      const split = read(tmp, 'county', '31055', decodeShard);
      expect(split.length).toBe(decodeShard(real).length);
      // another county (not in the manifest ids) is read as its core alone
      fs.writeFileSync(path.join(tmp, 'county', '31001.json'), JSON.stringify({ ...real, id: '31001', rows: real.rows.slice(0, 7) }));
      expect(read(tmp, 'county', '31001', decodeShard).length).toBe(7);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('the shard loader contract holds: one <id>.json per geography, and the Grant Builder decoder can read every shard version served', () => {
    const c = shardLoaderContract(process.cwd(), result.shardVersions);
    // part files (a planned state-shard domain split) or v2 shards served to the v1-only Grant Builder decoder would drop cells silently
    expect(c.risks).toEqual([]);
  });
});
