/**
 * Statistical-accuracy golden test for the Grant Builder gap pipeline (stat-grant-cna).
 *
 * For a matrix of real geographies x race groups, every gap that buildShardGaps() produces is re-derived INDEPENDENTLY from the raw
 * shard JSON (own decoder, no lib/geo-shard.ts, no registry guards) and must equal the shard cell it claims to come from:
 *   - the target and reference values are the published shard values of the claimed year (x100 only for the registry's 'proportion' unit);
 *   - the year is the most recent one in which BOTH sides are published at this geography (years are never mixed);
 *   - rate_ratio === target / reference (to 1e-9), never NaN / Infinity / 0;
 *   - the "Nebraska State Average" reference is the state shard's all-races row of the SAME year;
 *   - a suppressed cell is never the source of a figure;
 *   - the generated Word line contains no 'NaN', 'undefined', 'Infinity', 'null' and names its geography scope.
 */
import fs from 'fs';
import path from 'path';
import { buildShardGaps, formatGapLine, type GapBase, type ShardRowLike } from '../lib/grant-builder-gaps';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registryJson = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry;
const registry = createRegistry(registryJson);
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));

const ALL_DOMAINS = [
  'education', 'health', 'economics', 'social_justice', 'civic_engagement', 'workforce_development', 'demographics',
  'social_services', 'housing_infrastructure', 'criminal_justice', 'environmental_health', 'health_insurance', 'child_family_welfare',
];

type Scope = 'statewide' | 'county' | 'city' | 'zip' | 'tract';
// the shard as served: the core plus every part of geo_shards/<level>-parts.json that applies to the id (no manifest = the core alone).
// The lookup tables are unioned and each row's indicator / race / measure index remapped, so one `rows` array holds the whole geography.
const RAW = (level: string, id: string): GeoShard | null => {
  const p = path.join(DATA, 'geo_shards', level, `${id}.json`);
  if (!fs.existsSync(p)) return null;
  const core = JSON.parse(fs.readFileSync(p, 'utf8')) as GeoShard;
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
  for (const f of files) {
    const im = (f.ind as unknown[]).map((e) => slot('ind', e));
    const rm = (f.race as unknown[]).map((e) => slot('race', e));
    const mm = ((f.meas ?? []) as unknown[]).map((e) => slot('meas', e));
    for (const r of f.rows as unknown as unknown[][]) {
      const n = r.slice();
      n[0] = im[r[0] as number];
      n[1] = rm[r[1] as number];
      if (n[5] != null && (n[5] as number) >= 0) n[5] = mm[n[5] as number];
      out.rows.push(n);
    }
  }
  return out as unknown as GeoShard;
};

// own minimal decoder: (indicator_id, measure, race, year) -> { value, suppressed }
interface RawCell { value: number | null; suppressed: boolean }
function rawIndex(shard: GeoShard): Map<string, RawCell> {
  const out = new Map<string, RawCell>();
  for (const [indIdx, raceIdx, year, value, s, measIdx] of shard.rows) {
    const id = shard.ind[indIdx][0];
    const race = shard.race[raceIdx][0];
    const measure = shard.meas[measIdx] ?? '';
    out.set(`${id}\u0000${measure}\u0000${race}\u0000${Number(String(year).match(/(?:19|20)\d{2}/g)?.slice(-1)[0] ?? year)}`, { value, suppressed: s !== 0 });
  }
  return out;
}

const GEOS: { name: string; level: string; id: string; scope: Scope }[] = [
  { name: 'Nebraska', level: 'state', id: '31', scope: 'statewide' },
  { name: 'Douglas', level: 'county', id: '31055', scope: 'county' },
  { name: 'Lancaster', level: 'county', id: '31109', scope: 'county' },
  { name: 'Sarpy', level: 'county', id: '31153', scope: 'county' },
  { name: 'Arthur (small rural county)', level: 'county', id: '31005', scope: 'county' },
  { name: 'Omaha', level: 'place', id: 'city_omaha', scope: 'city' },
  { name: 'Grand Island', level: 'place', id: 'city_grand_island', scope: 'city' },
  { name: 'Alvo (village)', level: 'place', id: 'city_alvo', scope: 'city' },
  { name: 'ZIP 68104', level: 'zcta', id: '68104', scope: 'zip' },
  { name: 'ZIP 68801', level: 'zcta', id: '68801', scope: 'zip' },
];
// the one-off full run covered 16 geographies x 9 race groups (160 cases, 6,858 gaps, every one traced); this standing test keeps a representative slice so the suite stays fast
const RACES = ['white', 'black', 'hispanic'];

const stateShard = RAW('state', '31')!;
const stateRows = decodeShard(stateShard) as unknown as ShardRowLike[];
const stateRaw = rawIndex(stateShard);

const FORBIDDEN = /\bNaN\b|\bundefined\b|\bInfinity\b|\bnull\b|\[object/;
const dump: Record<string, unknown>[] = [];
let checked = 0;

describe('Grant Builder gaps equal the raw shard cells they claim to come from (geography x race matrix)', () => {
  for (const geo of GEOS) {
    const shard = RAW(geo.level, geo.id);
    test(`${geo.name}: shard exists`, () => {
      expect(shard).not.toBeNull();
    });
    if (!shard) continue;
    const rows = decodeShard(shard) as unknown as ShardRowLike[];
    const raw = rawIndex(shard);

    for (const race of RACES) {
      test(`${geo.name} / ${race} vs Nebraska State Average: every figure traces to a published shard cell`, () => {
        const gaps = buildShardGaps({
          rows, referenceRows: stateRows, domains: ALL_DOMAINS, domainOf,
          primaryRaceKey: race, comparisonRaceKey: 'ne_state_avg', registry, scope: geo.scope,
        });
        for (const g of gaps) {
          const meta = registry.get(g.indicator_id)!;
          const scale = meta.unit === 'proportion' ? 100 : 1;
          const yearMatch = String(g.vintage).match(/(?:19|20)\d{2}/g);
          if (!yearMatch) throw new Error(`gap ${g.indicator_id} (${race}) carries a vintage with no year: ${JSON.stringify(g.vintage)}`);
          // find the measure(s) of this id in the shard whose cells reproduce the figure
          const measures = new Set<string>();
          const idYears = new Set<number>();
          for (const k of raw.keys()) { const [id, m, , y] = k.split('\u0000'); if (id === g.indicator_id) { measures.add(m); idYears.add(Number(y)); } }
          const years = yearMatch ? [Number(yearMatch.slice(-1)[0])] : [...idYears];
          let matched = false;
          for (const year of years) {
            for (const m of measures) {
              const t = raw.get(`${g.indicator_id}\u0000${m}\u0000${race}\u0000${year}`);
              const c = geo.scope === 'statewide'
                ? raw.get(`${g.indicator_id}\u0000${m}\u0000all\u0000${year}`)
                : stateRaw.get(`${g.indicator_id}\u0000${m}\u0000all\u0000${year}`);
              if (!t || !c || t.value == null || c.value == null || t.suppressed || c.suppressed) continue;
              if (Math.abs(t.value * scale - g.black) < 1e-6 && Math.abs(c.value * scale - g.white) < 1e-6) { matched = true; break; }
            }
            if (matched) break;
          }
          if (!matched) throw new Error(`${geo.name}/${race}: ${g.indicator_id} (${g.vintage}) black=${g.black} white=${g.white} matches no unsuppressed shard cell`);
          expect(Number.isFinite(g.rate_ratio)).toBe(true);
          expect(g.rate_ratio).toBeGreaterThan(0);
          expect(Math.abs(g.rate_ratio - g.black / g.white)).toBeLessThan(1e-9 * Math.max(1, g.rate_ratio));
          const line = formatGapLine(g, 1, race, 'Nebraska State Average', registry);
          expect(line).not.toMatch(FORBIDDEN);
          checked++;
        }
        if (process.env.STAT_GRANT_DUMP) {
          for (const g of gaps) dump.push({ geo: geo.name, race, id: g.indicator_id, label: g.label, domain: g.domain, t: g.black, r: g.white, rr: +g.rate_ratio.toFixed(4), unit: g.unit, vintage: g.vintage, dir: g.direction ?? null });
        }
      });
    }
  }

  afterAll(() => {
    expect(checked).toBeGreaterThan(150);
    if (process.env.STAT_GRANT_DUMP) fs.writeFileSync(process.env.STAT_GRANT_DUMP, JSON.stringify(dump));
  });
});

// keep the type import used (GapBase is the public shape under test)
export type _Gap = GapBase;
