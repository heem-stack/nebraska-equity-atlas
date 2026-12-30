/**
 * R-2 data change check (S2): (1) 3,643 SS003 and overcrowding cells are now `suppressed` by the small-cell policy (value kept in the row,
 * hidden on the site); (2) 1,510 County Health Rankings county cells are served, 39 of them (all nea_health_chr_ypll_rate) carrying
 * quality_flag "chr_unreliable_flag" (the SOURCE marks them Unreliable; value kept). Neither may reach a reader as a plain number.
 * The tests read the real served shards through the real loader, so they fail if the data and the display drift apart.
 */
import fs from 'fs';
import path from 'path';
import { loadGeoRows, type DecodedRow, type ShardFetcher } from '@/lib/geo-shard';
import { decodedToCompareRows } from '@/lib/compare-data';
import { publishedValue } from '@/lib/data-guards';
import { classifyReliability, usagePolicy, inferSourceFamily, type ReliabilityInput } from '@/lib/reliability';
import { cellReliabilityMarked } from '@/lib/cell-precision';

const DATA = path.join(__dirname, '..', 'public', 'data');
const fsFetcher: ShardFetcher = async (url) => {
  const file = path.join(DATA, url.replace(/^\/?data\//, '').replace(/^\//, ''));
  if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

const asInput = (r: DecodedRow): ReliabilityInput => ({
  value: r.value, unit: r.unit ?? null, moe: r.moe ?? null, suppressed: r.suppressed ?? null, suppression_reason: r.suppression_reason ?? null,
  quality_flag: r.quality_flag ?? null, source_family: inferSourceFamily(r.indicator ?? ''), geography_level: 'county', race: r.race_group, year: r.year,
  n_numerator: r.numerator ?? null, n_denominator: r.denominator ?? null,
});

describe('a source-flagged unreliable cell (quality_flag chr_unreliable_flag) is never a bare number', () => {
  const base: ReliabilityInput = { value: 6711.77, unit: 'rate_per_100k', moe: 2977.7, geography_level: 'county', race: 'white', year: 2025 };

  test('classifyReliability reads the source flag: unreliable, with the source named in the reason', () => {
    const flagged = classifyReliability({ ...base, quality_flag: 'chr_unreliable_flag' });
    expect(flagged.status).toBe('unreliable');
    expect(flagged.reason_code).toBe('source_flag_unreliable');
    expect(flagged.reason).toMatch(/County Health Rankings/);
    expect(classifyReliability(base).status).not.toBe('unreliable');
  });

  test('an unreliable cell is shown in warning style only, never ranked, never in a gap', () => {
    const p = usagePolicy(classifyReliability({ ...base, quality_flag: 'chr_unreliable_flag' }), { level: 'county', unit: 'rate_per_100k', race: 'white' });
    expect(p.bareNumber).toBe(false);
    expect(p.rank).toBe(false);
    expect(p.derived).toBe(false);
  });

  test('the table cell carries a visible badge', () => {
    const c = cellReliabilityMarked({ ...base, quality_flag: 'chr_unreliable_flag' }, '6,712');
    expect(c.status).toBe('unreliable');
    expect(c.badge).toBeTruthy();
  });

  test('the shared data guard returns no number for it (Compare, grant gaps, budget and the topic panel use it)', () => {
    expect(publishedValue({ value: 6711.77, moe: 2977.7, unit: 'rate_per_100k', quality_flag: 'chr_unreliable_flag' })).toBeNull();
    expect(publishedValue({ value: 6711.77, moe: 2977.7, unit: 'rate_per_100k' })).toBe(6711.77);
  });
});

describe('served county shards: the real flagged and suppressed cells', () => {
  let rows: DecodedRow[] = [];
  beforeAll(async () => {
    const ids = fs.readdirSync(path.join(DATA, 'geo_shards', 'county')).map((f) => f.split('.')[0]).filter((v, i, a) => /^31\d{3}$/.test(v) && a.indexOf(v) === i);
    expect(ids.length).toBe(93);
    for (const id of ids) rows.push(...(await loadGeoRows(fsFetcher, 'county', id)));
  }, 120_000);

  test('every chr_unreliable_flag cell (39 published) classifies unreliable and is withheld by the data guard and by Compare', () => {
    const flagged = rows.filter((r) => r.quality_flag === 'chr_unreliable_flag');
    expect(flagged.length).toBeGreaterThanOrEqual(39);
    expect(new Set(flagged.map((r) => r.indicator_id))).toEqual(new Set(['nea_health_chr_ypll_rate']));
    for (const r of flagged) {
      expect(classifyReliability(asInput(r)).status).toBe('unreliable');
      expect(publishedValue(r as never, r.unit)).toBeNull();
    }
    const byCounty = new Map<string, DecodedRow[]>();
    for (const r of flagged) byCounty.set(r.geography_id, [...(byCounty.get(r.geography_id) ?? []), r]);
    for (const [id, rs] of Array.from(byCounty)) {
      for (const c of decodedToCompareRows(rs, id)) { expect(c.value).toBeNull(); expect(c.suppressed).toBe(true); }
    }
  });

  test('the CHR cells with no flag are not touched (the White county rate still publishes)', () => {
    const ok = rows.filter((r) => r.indicator_id === 'nea_health_chr_ypll_rate' && !r.quality_flag && !r.suppressed && r.value != null);
    expect(ok.length).toBeGreaterThan(20);
    for (const r of ok.slice(0, 50)) expect(classifyReliability(asInput(r)).reason_code).not.toBe('source_flag_unreliable');
    expect(publishedValue(ok[0] as never, ok[0].unit)).not.toBeNull();
  });

  test('SS003 and overcrowding cells flagged suppressed (value kept) are hidden: no number from the guard, Compare or the classifier', () => {
    const sup = rows.filter((r) => r.suppressed && (r.indicator_id === 'SS003' || /overcrowded/.test(r.indicator_id)));
    expect(sup.length).toBeGreaterThan(200);
    const kept = sup.filter((r) => typeof r.value === 'number');
    expect(kept.length).toBeGreaterThan(0); // the policy keeps the value in the row; the site hides it
    for (const r of sup) {
      expect(publishedValue(r as never, r.unit)).toBeNull();
      expect(classifyReliability(asInput(r)).status).toBe('suppressed');
      expect(usagePolicy(classifyReliability(asInput(r)), { level: 'county', unit: r.unit ?? null, race: r.race_group }).display).toBe('hide');
    }
    const byCounty = new Map<string, DecodedRow[]>();
    for (const r of sup) byCounty.set(r.geography_id, [...(byCounty.get(r.geography_id) ?? []), r]);
    for (const [id, rs] of Array.from(byCounty)) for (const c of decodedToCompareRows(rs, id)) expect(c.value).toBeNull();
  });
});
