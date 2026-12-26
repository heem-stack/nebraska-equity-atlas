/**
 * stat-gb-coverage, revisit (user directive 2010-latest): every topic the registry carries is a selectable Grant Builder section, and every
 * period the shards hold for it (2010 to the latest year, and anything older) reaches the race x year matrix.
 *
 * A registry domain that does not map to one of the page's domain tick boxes (ALL_DOMAINS) would be dropped silently by every filter in
 * the component (domainsToQuery), however complete the shards are. This pins the mapping, so a new topic added to the registry cannot
 * vanish from the needs statement.
 */
import fs from 'fs';
import path from 'path';
import { buildRaceYearMatrix, coverageCounts } from '../lib/grant-builder-race-year';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';
import type { ShardRowLike } from '../lib/grant-builder-gaps';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const src = fs.readFileSync(path.join(ROOT, 'components', 'grant-builder-client.tsx'), 'utf8');
const registryDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry;
const registry = createRegistry(registryDoc);
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));

// the page's tick boxes, read from the component source
const ALL_DOMAINS = [...(src.match(/const ALL_DOMAINS = \[([\s\S]*?)\] as const/)![1].matchAll(/'([a-z_]+)'/g))].map((m) => m[1]);

describe('every registry topic is a selectable Grant Builder section', () => {
  test('the component lists its domain tick boxes', () => {
    expect(ALL_DOMAINS.length).toBeGreaterThanOrEqual(13);
  });

  test('every domain of every non-retired registry indicator maps to a tick box (no topic can be filtered out silently)', () => {
    const unmapped = new Map<string, string[]>();
    for (const [id, m] of Object.entries(registryDoc.indicators)) {
      if (m.hidden || m.supersededBy) continue;
      const d = domainOf(m.domain);
      if (!ALL_DOMAINS.includes(d)) unmapped.set(m.domain, [...(unmapped.get(m.domain) ?? []), id]);
    }
    expect(Object.fromEntries([...unmapped].map(([d, ids]) => [d, ids.slice(0, 5)]))).toEqual({});
  });

  test('the shard domains of the state, a county, a city and a ZIP all map to a tick box', () => {
    for (const [level, id] of [['state', '31'], ['county', '31055'], ['place', 'city_omaha'], ['zcta', '68104']] as const) {
      const shard = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', level, `${id}.json`), 'utf8')) as GeoShard;
      const rows = decodeShard(shard) as unknown as ShardRowLike[];
      const all = buildRaceYearMatrix({ rows, domainOf, registry, scope: level === 'state' ? 'statewide' : 'zip' });
      const filtered = buildRaceYearMatrix({ rows, domains: ALL_DOMAINS, domainOf, registry, scope: level === 'state' ? 'statewide' : 'zip' });
      expect(filtered.length).toBe(all.length); // the domain filter of the page removes nothing
      expect(coverageCounts(filtered).cells).toBe(coverageCounts(all).cells);
    }
  });
});

describe('every period the state shard holds, 2010 to the latest, reaches the matrix', () => {
  const shard = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'state', '31.json'), 'utf8')) as GeoShard;
  const rows = decodeShard(shard) as unknown as ShardRowLike[];
  const matrix = buildRaceYearMatrix({ rows, domains: ALL_DOMAINS, domainOf, registry, scope: 'statewide' });

  test('no period of any carried indicator is missing from its matrix entry (back-fill years included)', () => {
    const byKey = new Map(matrix.map((i) => [`${i.indicator_id}\u0000${i.measure}`, new Set(i.periods.map((p) => p.period))]));
    let checked = 0;
    for (const r of shard.rows) {
      const id = shard.ind[r[0]][0];
      const measure = shard.meas[r[5]] ?? '';
      const meta = registry.get(id, measure || undefined);
      if (!meta || meta.hidden || meta.supersededBy) continue;
      const periods = byKey.get(`${id}\u0000${measure}`);
      if (!periods) throw new Error(`${id}/${measure} is missing from the matrix`);
      if (!periods.has(String(r[2]).trim())) throw new Error(`${id}/${measure}: period ${r[2]} is missing`);
      checked++;
    }
    expect(checked).toBeGreaterThan(10000);
  });

  test('a ledger of first year, latest year and flagged cells per domain can be produced from the matrix', () => {
    const byDomain = new Map<string, { inds: number; first: number; last: number; published: number; flagged: number }>();
    for (const i of matrix) {
      const e = byDomain.get(i.domain) ?? { inds: 0, first: 9999, last: 0, published: 0, flagged: 0 };
      e.inds++;
      for (const p of i.periods) { e.first = Math.min(e.first, p.year); e.last = Math.max(e.last, p.year); }
      for (const s of i.races) for (const c of s.cells) (c.status === 'published' ? e.published++ : e.flagged++);
      byDomain.set(i.domain, e);
    }
    expect(byDomain.size).toBeGreaterThanOrEqual(10);
    if (process.env.STAT_GB_LEDGER) {
      const lines = ['domain,indicators,first_year,last_year,published_cells,flagged_cells', ...[...byDomain].map(([d, e]) => `${d},${e.inds},${e.first},${e.last},${e.published},${e.flagged}`)];
      fs.writeFileSync(process.env.STAT_GB_LEDGER, lines.join('\n'));
    }
  });
});
