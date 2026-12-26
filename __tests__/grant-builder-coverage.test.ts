/**
 * Grant builder data coverage, measured on the real shards and the real indicator registry (no mocks):
 * every geography level the builder offers (state, county, city, ZIP, tract) must produce equity gaps from the same
 * registry-driven rows, in each of the 13 Equity Domains whose data is shipped in the shards. The three domains the shards do
 * not carry (social_justice, child_family_welfare, environmental_health) are listed explicitly: they are served by the legacy
 * source files in components/grant-builder-client.tsx, so a new domain in the shards that is not wired fails this test.
 */
import fs from 'fs';
import path from 'path';
import { buildShardGaps, dedupeGapsByConcept, type GapBase, type ShardRowLike } from '../lib/grant-builder-gaps';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';
import { legacyIndicatorIds } from '../components/grant-builder-client';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);

const ALL_DOMAINS = [
  'education', 'health', 'economics', 'social_justice', 'civic_engagement', 'workforce_development', 'demographics',
  'social_services', 'housing_infrastructure', 'criminal_justice', 'environmental_health', 'health_insurance', 'child_family_welfare',
];
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));

// the shard as served: the core plus every part of geo_shards/<level>-parts.json that applies to the id (no manifest = the core alone), lookup
// tables unioned and each row's indicator / race / measure index remapped. The state shard is split, so the core alone lacks whole topics.
const mergedShard = (level: string, id: string): GeoShard => {
  const core = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', level, `${id}.json`), 'utf8')) as GeoShard;
  const mp = path.join(DATA, 'geo_shards', `${level}-parts.json`);
  const parts: { key: string; file?: string; ids?: string[] }[] = fs.existsSync(mp) ? (JSON.parse(fs.readFileSync(mp, 'utf8')).parts ?? []) : [];
  const files: GeoShard[] = [core];
  for (const part of parts) {
    if (Array.isArray(part.ids) && !part.ids.includes(id)) continue;
    const file = (part.file ?? `${level}/{id}.${part.key}.json`).replace(/\{id\}/g, id);
    const pp = path.join(DATA, 'geo_shards', file);
    if (!fs.existsSync(pp)) throw new Error(`${level}/${id}: part ${part.key} is listed in the manifest but its file is missing`);
    files.push(JSON.parse(fs.readFileSync(pp, 'utf8')) as GeoShard);
  }
  if (files.length === 1) return core;
  const out = { ...core, ind: [] as unknown[], race: [] as unknown[], meas: [] as unknown[], rows: [] as unknown[][] };
  const seen: Record<'ind' | 'race' | 'meas', Map<string, number>> = { ind: new Map(), race: new Map(), meas: new Map() };
  const slot = (t: 'ind' | 'race' | 'meas', e: unknown): number => {
    const k = JSON.stringify(e);
    let i = seen[t].get(k);
    if (i === undefined) { i = out[t].length; out[t].push(e); seen[t].set(k, i); }
    return i;
  };
  for (const x of files) {
    const im = (x.ind as unknown[]).map((e) => slot('ind', e));
    const rm = (x.race as unknown[]).map((e) => slot('race', e));
    const mm = ((x.meas ?? []) as unknown[]).map((e) => slot('meas', e));
    for (const r of x.rows as unknown as unknown[][]) {
      const n = r.slice();
      n[0] = im[r[0] as number];
      n[1] = rm[r[1] as number];
      if (n[5] != null && (n[5] as number) >= 0) n[5] = mm[n[5] as number];
      out.rows.push(n);
    }
  }
  return out as unknown as GeoShard;
};
const shard = (level: string, id: string): ShardRowLike[] => decodeShard(mergedShard(level, id)) as unknown as ShardRowLike[];

const state = shard('state', '31');
const tractId = fs.readdirSync(path.join(DATA, 'geo_shards', 'tract')).find((f) => f.startsWith('31055'))!.replace('.json', '');
const LEVELS: { name: string; scope: 'statewide' | 'county' | 'city' | 'zip' | 'tract'; rows: ShardRowLike[] }[] = [
  { name: 'state', scope: 'statewide', rows: state },
  { name: 'county 31055 (Douglas)', scope: 'county', rows: shard('county', '31055') },
  { name: 'city Omaha', scope: 'city', rows: shard('place', 'city_omaha') },
  { name: 'ZIP 68104', scope: 'zip', rows: shard('zcta', '68104') },
  { name: `tract ${tractId}`, scope: 'tract', rows: shard('tract', tractId) },
];

const SHARDS_DO_NOT_CARRY = ['social_justice', 'child_family_welfare', 'environmental_health'];
// Domains whose shard indicators are, per the registry, all-races-only or not comparable across races at that geography
// (checked indicator by indicator: acs5_b09010 / b19057 / b22003 carry only an all-races row; the rest are descriptive). Not a wiring gap.
const SPARSE: Record<string, string[]> = {
  county: ['social_services', 'criminal_justice'],
  city: ['social_services', 'criminal_justice'],
  zip: ['demographics', 'social_services', 'civic_engagement', 'criminal_justice'],
};
// (criminal_justice below state level, since the reliability gate of 2026-12-23: the justice series (BJS, FBI, CRDC, jail counts) ship neither a
// margin of error nor counts, so the reliability standard classes them 'unknown', and an unknown value is derivable only at state level or for
// county all-races rows. The statewide figure is used and labelled. The stale-exemption test below fails the day stat-datawriter carries
// numerator/denominator for these series (reliability standard section 4).)
// (civic_engagement at ZIP level: the only comparable ZIP civic series is ACS 2010-2014, older than MIN_GAP_YEAR, so the builder uses the statewide figure and says so.)
// (civic_engagement at county and city level, after the Release 1 data freeze: the race-complete limited-English series moved to the demographics
// domain as acs5_b16005_limited_english_rate and its civic twin nea_civ_lep_share_pct is superseded; what remains in civic at these levels is
// descriptive or "all races only" (nea_civ_limited_english_household_share_pct), so no race comparison exists. The statewide figure is used and labelled.
// The test "every SPARSE entry is still empty" below fails the day a race-comparable civic series reaches the county or city shards.)

function gapsFor(level: (typeof LEVELS)[number], target: string, domains: string[]): GapBase[] {
  return buildShardGaps({
    rows: level.rows, referenceRows: state, domains, domainOf, primaryRaceKey: target, comparisonRaceKey: 'ne_state_avg', registry, scope: level.scope,
  });
}

describe('every geography level yields gaps from the shards', () => {
  for (const level of LEVELS) {
    test(`${level.name}: gaps for White residents against the Nebraska State Average, in every domain the shards carry`, () => {
      const byDomain: Record<string, number> = {};
      for (const d of ALL_DOMAINS) byDomain[d] = gapsFor(level, 'white', [d]).length;
      const empty = ALL_DOMAINS.filter((d) => byDomain[d] === 0);
      // a tract or a small place may lack a domain entirely; the state, county, city and ZIP levels may not
      if (level.scope === 'tract') {
        expect(Object.values(byDomain).reduce((a, b) => a + b, 0)).toBeGreaterThan(5);
      } else {
        expect(empty.filter((d) => !SHARDS_DO_NOT_CARRY.includes(d) && !(SPARSE[level.scope] ?? []).includes(d))).toEqual([]);
      }
    });
  }

  test('each gap carries registry label, domain, vintage, source and a ratio in range; no duplicate concept after de-duplication', () => {
    for (const level of LEVELS) {
      const gaps = gapsFor(level, 'white', ALL_DOMAINS);
      for (const g of gaps) {
        expect(g.label).toBeTruthy();
        expect(g.label).not.toMatch(/undefined|NaN/);
        expect(ALL_DOMAINS).toContain(g.domain);
        expect(g.vintage).toMatch(/\d{4}/);
        expect(Number.isFinite(g.rate_ratio) && g.rate_ratio > 0 && g.rate_ratio < 20).toBe(true);
        expect(g.scope).toBe(level.scope);
      }
      const dd = dedupeGapsByConcept(gaps);
      expect(new Set(dd.map((g) => g.label.toLowerCase())).size).toBe(dd.length);
    }
  });

  test('the shards\' own indicators are all registered: nothing is silently skipped for lack of registry metadata', () => {
    const missing = new Set<string>();
    for (const level of LEVELS) for (const r of level.rows) if (!registry.has(r.indicator_id)) missing.add(r.indicator_id);
    expect([...missing].slice(0, 10)).toEqual([]);
  });

  test('every SPARSE entry is still empty: a stale exemption fails here instead of hiding a wiring gap', () => {
    for (const level of LEVELS) {
      for (const d of SPARSE[level.scope] ?? []) {
        expect({ level: level.name, domain: d, gaps: gapsFor(level, 'white', [d]).length }).toEqual({ level: level.name, domain: d, gaps: 0 });
      }
    }
  });

  test('the keeper that replaced the retired bachelors id still produces a statewide gap (no coverage lost when the legacy entry was dropped)', () => {
    const statewide = gapsFor(LEVELS[0], 'black', ['education']).map((g) => g.indicator_id);
    expect(statewide).toContain('acs5_c15002_bachelors_or_higher_rate');
  });

  test('a superseded id never appears: Poverty rate is listed once at ZIP level', () => {
    const zip = LEVELS.find((l) => l.scope === 'zip')!;
    const gaps = gapsFor(zip, 'white', ['economics']);
    expect(gaps.some((g) => registry.get(g.indicator_id)?.supersededBy)).toBe(false);
  });
});

describe('group-specific coverage: Black and Hispanic residents against the State Average', () => {
  for (const target of ['black', 'hispanic']) {
    for (const level of LEVELS.filter((l) => l.scope !== 'tract')) {
      test(`${target} at ${level.name}: gaps in at least 5 domains`, () => {
        const withGaps = ALL_DOMAINS.filter((d) => gapsFor(level, target, [d]).length > 0);
        expect(withGaps.length).toBeGreaterThanOrEqual(5);
      });
    }
  }
});

describe('the legacy hand-wired indicator lists hold nothing the registry has superseded or marked not comparable', () => {
  test('every registered legacy id is current and comparable across races', () => {
    const bad = legacyIndicatorIds().filter((id) => {
      const m = registry.get(id);
      return !!m && (!!m.supersededBy || m.comparableAcrossRaces !== true);
    });
    expect(bad).toEqual([]);
  });
  test('the legacy lists are not empty (the domains the shards do not carry still have a source)', () => {
    expect(legacyIndicatorIds().length).toBeGreaterThan(40);
    expect(legacyIndicatorIds()).toContain('nea_air_pollution_20230309');
    expect(legacyIndicatorIds()).toContain('search_rate');
  });
});
