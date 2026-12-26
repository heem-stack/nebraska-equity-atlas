/**
 * stat-gb-coverage D1, real data: a ranked gap never pairs a value of one period with the reference value of another.
 *
 * Before the fix indexRows() keyed cells by the END year of a period, so a single-year CDC row ("2024") and the pooled row
 * ("2022-2024") fell on one key: the later row in file order won. Evidence (county 31055 / state, ratio of NCHS heart disease mortality):
 * the Black rate of the single year 2024 (373) was divided by the state's 3-year pooled rate (301) and labelled "CDC 2024".
 * Every printed gap must equal a target cell and a reference cell of the SAME period label (or an end-year pair that is unambiguous).
 */
import fs from 'fs';
import path from 'path';
import { buildShardGaps, periodEndYear, periodVintage, type ShardRowLike } from '../lib/grant-builder-gaps';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));
const shard = (level: string, id: string) => JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', level, `${id}.json`), 'utf8')) as GeoShard;

interface Raw { id: string; measure: string; race: string; period: string; value: number | null; suppressed: boolean }
const raw = (s: GeoShard): Raw[] => s.rows.map((r) => ({ id: s.ind[r[0]][0], race: s.race[r[1]][0], period: String(r[2]).trim(), value: r[3], suppressed: r[4] !== 0, measure: s.meas[r[5]] ?? '' }));

const ALL = ['education', 'health', 'economics', 'social_justice', 'civic_engagement', 'workforce_development', 'demographics', 'social_services', 'housing_infrastructure', 'criminal_justice', 'environmental_health', 'health_insurance', 'child_family_welfare'];
const stateShard = shard('state', '31');
const stateRows = decodeShard(stateShard) as unknown as ShardRowLike[];
const stateRaw = raw(stateShard);

const CASES: { name: string; level: string; id: string; scope: 'statewide' | 'county' | 'city' | 'zip' }[] = [
  { name: 'Nebraska', level: 'state', id: '31', scope: 'statewide' },
  { name: 'Douglas County', level: 'county', id: '31055', scope: 'county' },
  { name: 'Lancaster County', level: 'county', id: '31109', scope: 'county' },
  { name: 'Omaha', level: 'place', id: 'city_omaha', scope: 'city' },
];

describe('every ranked gap pairs a target cell and a reference cell of the same period', () => {
  for (const c of CASES) {
    const s = shard(c.level, c.id);
    const rows = decodeShard(s) as unknown as ShardRowLike[];
    const cells = raw(s);
    for (const race of ['black', 'white', 'hispanic', 'asian', 'aian']) {
      test(`${c.name} / ${race}`, () => {
        const gaps = buildShardGaps({ rows, referenceRows: stateRows, domains: ALL, domainOf, primaryRaceKey: race, comparisonRaceKey: 'ne_state_avg', registry, scope: c.scope });
        for (const g of gaps) {
          const scale = registry.get(g.indicator_id)!.unit === 'proportion' ? 100 : 1;
          const targets = cells.filter((x) => x.id === g.indicator_id && x.race === race && !x.suppressed && x.value != null && Math.abs((x.value as number) * scale - g.black) < 1e-6);
          const refs = (c.scope === 'statewide' ? cells : stateRaw).filter((x) => x.id === g.indicator_id && x.race === 'all' && !x.suppressed && x.value != null && Math.abs((x.value as number) * scale - g.white) < 1e-6);
          const sameLabel = targets.some((t) => refs.some((r) => r.measure === t.measure && r.period === t.period));
          // the only other pairing the lib allows: an end-year match where each side holds exactly one period ending that year
          const endYearOnly = targets.some((t) => refs.some((r) => {
            if (r.measure !== t.measure || periodEndYear(r.period) !== periodEndYear(t.period)) return false;
            const sameEnd = (arr: Raw[], x: Raw) => arr.filter((y) => y.id === x.id && y.measure === x.measure && y.race === x.race && periodEndYear(y.period) === periodEndYear(x.period) && y.value != null).length;
            return sameEnd(c.scope === 'statewide' ? cells : stateRaw, { ...r, race: 'all' }) === 1 && sameEnd(cells, { ...t, race }) === 1;
          }));
          // and the vintage printed next to the figure is the label of the period it came from ("CDC 2022–2024", not "CDC 2024", for a pooled row)
          const meta = registry.get(g.indicator_id)!;
          const sameLabelVintages = targets.filter((t) => refs.some((r) => r.measure === t.measure && r.period === t.period)).map((t) => periodVintage(meta, t.period));
          if (sameLabel && !sameLabelVintages.includes(g.vintage as string)) {
            throw new Error(`${c.name}/${race}: ${g.indicator_id} "${g.label}" is labelled ${g.vintage} but comes from period ${targets.map((t) => t.period).join(',')} (${sameLabelVintages.join(' | ')})`);
          }
          if (!(sameLabel || endYearOnly)) {
            throw new Error(`${c.name}/${race}: ${g.indicator_id} "${g.label}" ${g.vintage}: target ${g.black} and reference ${g.white} come from different periods (${targets.map((t) => t.period).join(',')} vs ${refs.map((r) => r.period).join(',')})`);
          }
        }
        expect(gaps.length).toBeGreaterThan(0);
      });
    }
  }
});
