/**
 * R-2 release gate, finding 2: the OLDER County Health Rankings flag. scripts/data-pull/vital_deaths/pull_chr_history.py writes
 * quality_flag "unreliable" when CHR flags a Premature Death cell 1 = Unreliable (value kept); the 2025 series writes "chr_unreliable_flag" for the
 * same CHR flag. Both mean the SOURCE itself calls the value unreliable, so both must reach a reader the same way: a badge, never ranked, never
 * in a gap, and no number from the shared guard (Compare, grant gaps, budget and CNA all use publishedValue).
 * The real-shard tests read the served county and state shards through the real loader, so they fail if the data and the display drift apart.
 */
import fs from 'fs';
import path from 'path';
import { loadGeoRows, type DecodedRow, type ShardFetcher } from '@/lib/geo-shard';
import { decodedToCompareRows } from '@/lib/compare-data';
import { publishedValue } from '@/lib/data-guards';
import { classifyReliability, usagePolicy, inferSourceFamily, SOURCE_UNRELIABLE_FLAGS, type ReliabilityInput } from '@/lib/reliability';
import { cellReliabilityMarked } from '@/lib/cell-precision';

const DATA = path.join(__dirname, '..', 'public', 'data');
const fsFetcher: ShardFetcher = async (url) => {
  const file = path.join(DATA, url.replace(/^\/?data\//, '').replace(/^\//, ''));
  if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

const asInput = (r: DecodedRow, level: string): ReliabilityInput => ({
  value: r.value, unit: r.unit ?? null, moe: r.moe ?? null, suppressed: r.suppressed ?? null, suppression_reason: r.suppression_reason ?? null,
  quality_flag: r.quality_flag ?? null, source_family: inferSourceFamily(r.indicator ?? ''), geography_level: level, race: r.race_group, year: r.year,
  n_numerator: r.numerator ?? null, n_denominator: r.denominator ?? null,
});

describe('the legacy source flag (quality_flag "unreliable") is handled like chr_unreliable_flag', () => {
  const base: ReliabilityInput = { value: 5791.58, unit: 'rate_per_100k', geography_level: 'county', race: 'white', year: 2022 };

  test('both tokens are the registered source flags', () => {
    expect(SOURCE_UNRELIABLE_FLAGS).toEqual(expect.arrayContaining(['unreliable', 'chr_unreliable_flag']));
  });

  test('classifyReliability: unreliable with a source reason, not "reliability not reported"', () => {
    const r = classifyReliability({ ...base, quality_flag: 'unreliable' });
    expect(r.status).toBe('unreliable');
    expect(r.reason_code).toBe('source_flag_unreliable');
    expect(classifyReliability(base).status).toBe('unknown'); // the same cell without the flag keeps its old class (no precision on the row)
  });

  test('a flagged cell is warning style only, never ranked, never in a gap, with a visible badge', () => {
    const p = usagePolicy(classifyReliability({ ...base, quality_flag: 'unreliable' }), { level: 'county', unit: 'rate_per_100k', race: 'white' });
    expect(p.bareNumber).toBe(false); expect(p.rank).toBe(false); expect(p.derived).toBe(false);
    const c = cellReliabilityMarked({ ...base, quality_flag: 'unreliable' }, '5,792');
    expect(c.status).toBe('unreliable');
    expect(c.badge).toBeTruthy();
  });

  test('the shared data guard returns no number for it', () => {
    expect(publishedValue({ value: 5791.58, unit: 'rate_per_100k', quality_flag: 'unreliable' })).toBeNull();
    expect(publishedValue({ value: 5791.58, unit: 'rate_per_100k' })).toBe(5791.58);
    expect(publishedValue({ value: 5791.58, unit: 'rate_per_100k', quality_flag: 'chr_unreliable_flag' })).toBeNull();
  });
});

describe('served shards: every legacy "unreliable" row (county and state)', () => {
  const rows: { level: string; r: DecodedRow }[] = [];
  const tokens = new Map<string, number>();
  beforeAll(async () => {
    const ids = fs.readdirSync(path.join(DATA, 'geo_shards', 'county')).map((f) => f.split('.')[0]).filter((v, i, a) => /^31\d{3}$/.test(v) && a.indexOf(v) === i);
    expect(ids.length).toBe(93);
    const load = async (level: string, id: string) => {
      for (const r of await loadGeoRows(fsFetcher, level, id)) {
        rows.push({ level, r });
      }
    };
    for (const id of ids) await load('county', id);
    await load('state', '31');
    for (const { r } of rows) if (r.quality_flag) tokens.set(r.quality_flag, (tokens.get(r.quality_flag) ?? 0) + 1);
  }, 240_000);

  test('the published data carries 208 legacy rows (206 county in 49 counties + 2 state) in one series, none with a precision', () => {
    const legacy = rows.filter(({ r }) => r.quality_flag === 'unreliable');
    expect(legacy.length).toBeGreaterThanOrEqual(208);
    expect(new Set(legacy.map(({ r }) => r.indicator_id))).toEqual(new Set(['nea_vital_chr_premature_death_trend']));
    expect(new Set(legacy.filter(({ level }) => level === 'county').map(({ r }) => r.geography_id)).size).toBeGreaterThanOrEqual(49);
    expect(legacy.filter(({ level }) => level === 'state').length).toBeGreaterThanOrEqual(2);
  });

  test('all of them classify unreliable and the data guard withholds every one', () => {
    const legacy = rows.filter(({ r }) => r.quality_flag === 'unreliable');
    for (const { level, r } of legacy) {
      expect(classifyReliability(asInput(r, level)).status).toBe('unreliable');
      expect(publishedValue(r as never, r.unit)).toBeNull();
    }
  });

  test('Compare withholds them (value null, flagged suppressed)', () => {
    const legacy = rows.filter(({ r }) => r.quality_flag === 'unreliable');
    const byGeo = new Map<string, DecodedRow[]>();
    for (const { r } of legacy) byGeo.set(r.geography_id, [...(byGeo.get(r.geography_id) ?? []), r]);
    let checked = 0;
    for (const [id, rs] of Array.from(byGeo)) for (const c of decodedToCompareRows(rs, id)) { expect(c.value).toBeNull(); expect(c.suppressed).toBe(true); checked++; }
    expect(checked).toBeGreaterThanOrEqual(208);
  });

  test('the same series, unflagged cells, still publish (the flag is not applied to the whole series)', () => {
    const ok = rows.filter(({ r }) => r.indicator_id === 'nea_vital_chr_premature_death_trend' && !r.quality_flag && !r.suppressed && r.value != null);
    expect(ok.length).toBeGreaterThan(500);
    for (const { level, r } of ok.slice(0, 200)) expect(classifyReliability(asInput(r, level)).reason_code).not.toBe('source_flag_unreliable');
    expect(publishedValue(ok[0].r as never, ok[0].r.unit)).not.toBeNull();
  });

  test('no other "unreliable" spelling exists in the county or state shards that the classifier ignores', () => {
    const unreliableWords = Array.from(tokens.keys()).filter((t) => /unreliab/i.test(t));
    expect(unreliableWords.sort()).toEqual(['chr_unreliable_flag', 'unreliable']);
    for (const t of unreliableWords) expect(SOURCE_UNRELIABLE_FLAGS).toContain(t);
  });
});
