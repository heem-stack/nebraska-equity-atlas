/**
 * @jest-environment node
 *
 * R3 / ADR-006 + ADR-007: shard format v2 (lib/geo-shard-v2.ts), the v2 loader (lib/shard-v2-loader.ts) and the v2 builder
 * (scripts/data-pull/wiring/build-geo-shards-v2.mjs + lib/pieces-v2.mjs + lib/legacy-rules.mjs).
 * Everything runs on small fixtures under the OS temp dir; nothing under public/data is read or written. The builder runs as a child
 * process, exactly as a wave runner would call it.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';
import { encodeShard, decodeShard } from '@/lib/geo-shard';
import {
  encodeShardV2, decodeShardAny, newAccV2, mergeMiniV2, finishShardV2, hashedShardUrl, shardMapUrl, shardKeyOf, reliabilityOf,
} from '@/lib/geo-shard-v2';
import { loadShardV2Rows, SHARD_V2_ENABLED } from '@/lib/shard-v2-loader';
import { resolveGeo, classifyGeoLevel } from '@/lib/canonical/geography';

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'build-geo-shards-v2.mjs');
jest.setTimeout(240_000);

type Row = Record<string, any>;
const key = (level: string, id: string, gid = id) => ({ level, id, gid });
const base = (o: Row = {}): Row => ({ indicator_id: 'ind1', indicator: 'Ind One', domain: 'housing', unit: 'percent', race_group: 'black', raceth_label: 'Black', year: 2022, value: 1, source_file: '/data/x.json', ...o });

// ---------------------------------------------------------------------------------------------- A. codec
describe('format v2 codec', () => {
  const rows: Row[] = [
    base({ value: 10, moe: 2.5 }),
    base({ value: 0, moe: 0, race_group: 'white', raceth_label: 'White' }),                      // moe 0 must survive
    base({ value: null, suppressed: true, suppression_reason: 'low_n', moe: 7 }),                // suppressed with reason and moe
    base({ value: null, suppressed: true, year: 2021 }),                                          // suppressed, no reason, no moe
    base({ value: 4.5, year: 2020 }),                                                             // moe-less
    base({ value: 3, reliability: 'low', year: 2019 }),
    base({ value: 3, low_reliability: true, moe: 1.25, year: 2018 }),
    base({ value: 3, reliability: 'medium', low_reliability: true, year: 2017 }),
    base({ value: '12.5', year: 2016, period: '2012-2016', quality_flag: 'q', tract_boundaries: '2010', measure: 'pct' }),
    base({ value: 'n/a', year: 2015 }),                                                           // NaN string -> null
    base({ value: 5, moe: Number.NaN, year: 2014 }),                                              // non-finite moe is not carried
    base({ indicator_id: 'ind2', indicator: null, indicator_label: 'Two', domain: 'justice', value: 9, numerator: 3, denominator: 33, year: 2013 }),
  ];
  const k = key('zcta', '68104');

  it('round trip: every carried field survives decode(encode(rows)), nulls and suppressed rows included', () => {
    const dec = decodeShardAny(encodeShardV2(k, rows)) as Row[];
    expect(dec).toHaveLength(rows.length);
    expect(dec.map((d) => d.moe)).toEqual([2.5, 0, 7, undefined, undefined, undefined, 1.25, undefined, undefined, undefined, undefined, undefined]);
    expect(dec.map((d) => d.value)).toEqual([10, 0, null, null, 4.5, 3, 3, 3, 12.5, null, 5, 9]);
    expect(dec.map((d) => !!d.suppressed)).toEqual([false, false, true, true, false, false, false, false, false, false, false, false]);
    expect(dec[2].suppression_reason).toBe('low_n');
    expect(dec[3].suppression_reason).toBeUndefined();
    expect(dec[5].reliability).toBe('low'); expect(dec[5].low_reliability).toBeUndefined();
    expect(dec[6].low_reliability).toBe(true); expect(dec[6].reliability).toBeUndefined();
    expect(dec[7].reliability).toBe('medium'); expect(dec[7].low_reliability).toBe(true);
    expect(dec[8]).toMatchObject({ period: '2012-2016', quality_flag: 'q', tract_boundaries: '2010', measure: 'pct', value: 12.5 });
    expect(dec[0]).toMatchObject({ indicator_id: 'ind1', indicator: 'Ind One', domain: 'housing', unit: 'percent', race_group: 'black', raceth_label: 'Black', geography_id: '68104', geography_level: 'zcta', year: 2022, source_file: '/data/x.json' });
    expect(dec[11]).toMatchObject({ indicator_id: 'ind2', indicator: 'Two', domain: 'criminal_justice' }); // canonicalDomain, as v1
    expect(dec[11].numerator).toBeUndefined();                                                          // not carried by default
  });

  it('v2 rows minus the new fields equal v1 rows (ADR-007 rollback gate)', () => {
    const v1 = decodeShard(encodeShard(k, rows)) as Row[];
    const v2 = decodeShardAny(encodeShardV2(k, rows)) as Row[];
    const strip = (r: Row) => { const { moe, reliability, low_reliability, numerator, denominator, ...rest } = r; return rest; };
    expect(v2.map(strip)).toEqual(v1.map(strip));
    expect(v2.map((r) => r.moe)).toEqual(v1.map((r) => r.moe)); // the live v1 codec carries moe too: same values
  });

  it('reads v1 shards unchanged and rejects unknown versions', () => {
    const v1 = encodeShard(k, rows);
    expect(decodeShardAny(v1)).toEqual(decodeShard(v1));
    expect(() => decodeShardAny({ ...(v1 as any), v: 3 })).toThrow(/unsupported shard version/);
    expect(() => decodeShardAny({} as any)).toThrow(/unsupported shard version/);
  });

  it('omits the columns when no row has the value (a moe-less shard is a v1 shard plus v: 2)', () => {
    const s = encodeShardV2(k, [base({ value: 1 }), base({ value: 2, year: 2021 })]);
    expect(s.v).toBe(2); expect('moe' in s).toBe(false); expect('rel' in s).toBe(false); expect('reld' in s).toBe(false); expect('num' in s).toBe(false);
    const v1 = encodeShard(k, [base({ value: 1 }), base({ value: 2, year: 2021 })]);
    expect({ ...s, v: 1 }).toEqual(v1);
  });

  it('numerator/denominator are carried only on request, with nulls preserved', () => {
    const rr = [base({ numerator: 3, denominator: 30 }), base({ year: 2021 }), base({ year: 2020, denominator: 7 })];
    const off = decodeShardAny(encodeShardV2(k, rr)) as Row[];
    expect(off.every((d) => d.numerator === undefined && d.denominator === undefined)).toBe(true);
    const on = decodeShardAny(encodeShardV2(k, rr, { carryNumDen: true })) as Row[];
    expect(on.map((d) => d.numerator)).toEqual([3, undefined, undefined]);
    expect(on.map((d) => d.denominator)).toEqual([30, undefined, 7]);
  });

  it('faithful mode keeps the page domain (civic_engagement); the default canonicalises it (civic) like v1', () => {
    const r = [base({ domain: 'civic_engagement' })];
    expect((decodeShardAny(encodeShardV2(k, r, { faithful: true })) as Row[])[0].domain).toBe('civic_engagement');
    expect((decodeShardAny(encodeShardV2(k, r)) as Row[])[0].domain).toBe('civic');
  });

  it('faithful mode hands mapRaw the same race, value and geography inputs the legacy file did', () => {
    const rr: Row[] = [
      base({ race_group: undefined, raceth_label: undefined, raceth: '00', value: 41.23 }),               // numeric raceth code only: mapRaw takes its RACETH_CODE_MAP branch
      base({ race_group: undefined, raceth_label: '07', raceth: '3', race_code: 'x', year: 2021 }),
      base({ value: '', year: 2020 }),                                                                     // '' = "no number, not suppressed" for mapRaw
      base({ value: 'n/a', year: 2019 }), base({ value: '4.5', year: 2018 }), base({ value: '12%', year: 2017 }), base({ value: null, year: 2016 }),
      base({ year: 2015, __ov: true, __g: 'NE', __gl: '' }),                                                // raw tokens of a row with no geo_type: the page's own resolveGeo must give 'NE' again
      base({ year: 2014, __ov: false, __g: '31', __gl: 'state' }),                                          // page result equals the shard default: nothing stored
    ];
    const d = decodeShardAny(encodeShardV2(key('state', '31'), rr, { faithful: true })) as Row[];
    expect(d[0]).toMatchObject({ race_group: '', raceth: '00' }); expect(d[0].raceth_label).toBeUndefined();
    expect(d[1]).toMatchObject({ race_group: '', raceth: '3', race_code: 'x', raceth_label: '07' });
    expect(d.slice(2, 7).map((x) => x.value)).toEqual(['', 'n/a', 4.5, '12%', null]);
    expect(d[7]).toMatchObject({ geography_id: 'NE', geography_level: '' });
    expect(d[8]).toMatchObject({ geography_id: '31', geography_level: 'state' });
    expect(JSON.stringify(encodeShardV2(key('state', '31'), [rr[8]], { faithful: true }).rows[0])).not.toMatch(/"g"/);
    // the default mode is still exactly v1: raceth folds into race_group, '' and strings become null
    const v = decodeShardAny(encodeShardV2(key('state', '31'), rr.slice(0, 3))) as Row[];
    expect(v[0].race_group).toBe('00'); expect(v[2].value).toBeNull();
  });

  it('merging one mini shard per source equals one encode over all rows (what the incremental build relies on)', () => {
    const a = rows.slice(0, 5); const b = rows.slice(5, 9).map((r) => ({ ...r, source_file: '/data/y.json' })); const c = rows.slice(9);
    const all = [...a, ...b, ...c];
    const acc = newAccV2();
    for (const part of [a, b, c]) mergeMiniV2(acc, encodeShardV2(k, part));
    expect(JSON.stringify(finishShardV2(acc))).toBe(JSON.stringify(encodeShardV2(k, all)));
  });

  it('merge keeps columns aligned when only some sources have moe / reliability', () => {
    const acc = newAccV2();
    mergeMiniV2(acc, encodeShardV2(k, [base({ value: 1 })]));
    mergeMiniV2(acc, encodeShardV2(k, [base({ value: 2, moe: 0.5, reliability: 'low', year: 2021 })]));
    mergeMiniV2(acc, encodeShardV2(k, [base({ value: 3, year: 2020 })]));
    const d = decodeShardAny(finishShardV2(acc)) as Row[];
    expect(d.map((x) => x.moe)).toEqual([undefined, 0.5, undefined]);
    expect(d.map((x) => x.reliability)).toEqual([undefined, 'low', undefined]);
  });

  it('merge refuses two different gids under one shard id', () => {
    const acc = newAccV2();
    mergeMiniV2(acc, encodeShardV2({ level: 'place', id: 'city_omaha', gid: 'City:Omaha' }, [base()]));
    expect(() => mergeMiniV2(acc, encodeShardV2({ level: 'place', id: 'city_omaha', gid: 'city_omaha' }, [base()]))).toThrow(/collision/);
  });

  it('reliabilityOf and URL helpers', () => {
    expect(reliabilityOf({})).toBeNull(); expect(reliabilityOf({ reliability: '' })).toBeNull(); expect(reliabilityOf({ low_reliability: false })).toBeNull();
    expect(reliabilityOf({ low_reliability: 1 })).toEqual({ low_reliability: true });
    expect(hashedShardUrl('zcta', '68104', 'ab12cd34')).toBe('/data/geo_shards_v2/s/zcta/68104.ab12cd34.json');
    expect(hashedShardUrl('place', 'city_st._paul', 'ab12cd34')).toBe('/data/geo_shards_v2/s/place/city_st._paul.ab12cd34.json');
    expect(shardMapUrl('county')).toBe('/data/geo_shards_v2/map.county.json');
    expect(shardKeyOf({ geography_level: 'zcta', geography_id: '68104' })).toEqual({ level: 'zcta', id: '68104', gid: '68104' });
  });
});

// ---------------------------------------------------------------------------------------------- B. loader
describe('v2 loader', () => {
  const shard = encodeShardV2(key('zcta', '68104'), [base({ value: 7, moe: 1 })]);
  const resp = (body: any, ok = true) => ({ ok, json: async () => body }) as any;
  const mkFetch = (routes: Record<string, any>, log: string[] = []) => async (url: string) => { log.push(url); const r = routes[url]; return r === undefined ? resp(null, false) : resp(r); };

  it('is OFF unless NEXT_PUBLIC_SHARD_V2=1 is set at build time', () => { expect(SHARD_V2_ENABLED).toBe(process.env.NEXT_PUBLIC_SHARD_V2 === '1'); expect(SHARD_V2_ENABLED).toBe(false); });

  it('fetches the level map, then the hashed shard, and decodes it', async () => {
    const log: string[] = [];
    const f = mkFetch({ [shardMapUrl('zcta')]: { v: 2, level: 'zcta', generation: 'g', shards: { '68104': 'abcd1234' } }, [hashedShardUrl('zcta', '68104', 'abcd1234')]: shard }, log);
    const res = await loadShardV2Rows(f, [{ level: 'zcta', id: '68104' }]);
    expect(res?.rows).toHaveLength(1); expect(res?.rows[0]).toMatchObject({ value: 7, moe: 1, geography_id: '68104' });
    expect(log).toEqual([shardMapUrl('zcta'), hashedShardUrl('zcta', '68104', 'abcd1234')]);
  });

  it('takes the first candidate the map lists, and returns null when none is listed or anything fails', async () => {
    const f = mkFetch({ [shardMapUrl('county')]: { v: 2, level: 'county', generation: 'g', shards: {} }, [shardMapUrl('zcta')]: { v: 2, level: 'zcta', generation: 'g', shards: { '68104': 'abcd1234' } }, [hashedShardUrl('zcta', '68104', 'abcd1234')]: shard });
    expect((await loadShardV2Rows(f, [{ level: 'county', id: '68104' }, { level: 'zcta', id: '68104' }]))?.level).toBe('zcta');
    expect(await loadShardV2Rows(mkFetch({}), [{ level: 'zcta', id: '68104' }])).toBeNull();
    expect(await loadShardV2Rows(async () => { throw new Error('offline'); }, [{ level: 'zcta', id: '68104' }])).toBeNull();
    const bad = mkFetch({ [shardMapUrl('zcta')]: { v: 2, level: 'zcta', generation: 'g', shards: { '68104': 'abcd1234' } }, [hashedShardUrl('zcta', '68104', 'abcd1234')]: { v: 9 } });
    expect(await loadShardV2Rows(bad, [{ level: 'zcta', id: '68104' }])).toBeNull(); // unknown version -> caller falls back to today's path
  });

  it('retries a stale cached map once with a cache-busting query when its shard is gone', async () => {
    const log: string[] = [];
    let mapCalls = 0;
    const f = async (url: string) => {
      log.push(url);
      if (url.startsWith(shardMapUrl('zcta'))) { mapCalls++; return resp({ v: 2, level: 'zcta', generation: 'g', shards: { '68104': mapCalls === 1 ? 'old00000' : 'new11111' } }); }
      if (url === hashedShardUrl('zcta', '68104', 'new11111')) return resp(shard);
      return resp(null, false);
    };
    const res = await loadShardV2Rows(f, [{ level: 'zcta', id: '68104' }]);
    expect(res?.hash).toBe('new11111');
    expect(log[2]).toMatch(/map\.zcta\.json\?r=\d+/);
    // and gives up (null) when even the fresh map is stale
    expect(await loadShardV2Rows(async (u: string) => (u.startsWith(shardMapUrl('zcta')) ? resp({ v: 2, level: 'zcta', generation: 'g', shards: { '68104': 'old00000' } }) : resp(null, false)), [{ level: 'zcta', id: '68104' }])).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------- C. builder CLI on a fixture
const PAGE_HELPERS = `
function normalizeDomainSlug(raw: string | undefined | null): string {
  const d = (raw || '').toLowerCase().trim();
  if (!d) return 'other';
  if (d === 'qwi' || d === 'employment' || d === 'labor') return 'economics';
  return d;
}
function inferLevelFromId(id: string | undefined): string {
  const v = String(id ?? '');
  if (/^(NE|31)$/i.test(v)) return 'state';
  if (/^31\\d{3}$/.test(v)) return 'county';
  if (/^(68|69)\\d{3}$/.test(v)) return 'zcta';
  return '';
}
`;
const RESULTS_TSX = `${PAGE_HELPERS}
type RawRow = Record<string, any>;
const ALL_DATA_FILES: FileEntry[] = [
  // a comment line that is not an entry
  { url: '/data/leg_a.json', domain: 'health' },
  { url: '/data/leg_b.json', domain: 'civic_engagement',
    excludeIndicatorIds: new Set(['drop_me']),
    excludeRow: (r: RawRow) => r.indicator_id === 'partial' && r.pov_escat01 !== '0',
    domainFn: (r: RawRow) => normalizeDomainSlug(r.domain) },
];
`;

const lg = (o: Row) => ({ indicator_id: 'LA1', indicator: 'Legacy A', year: 2021, value: 5, geo_type: 'ZCTA', geo_code_long: '68104', GEO_NAME: 'ZCTA 68104', raceth: '2', raceth_label: 'Black', suppressed: false, ...o });
const FIXTURE: Record<string, Row[]> = {
  'geo_new_a.json': [
    base({ geography_level: 'state', geography_id: 'NE', value: 50, moe: 3 }),
    base({ geography_level: 'county', geography_id: '31055', value: 11, moe: 1.5, denominator: 100 }),
    base({ geography_level: 'zcta', geography_id: '68104', value: 12, reliability: 'low', moe: 4 }),
    base({ geography_level: 'zcta', geography_id: '68104', value: null, suppressed: true, suppression_reason: 'n<30', year: 2021 }),
    base({ geography_level: 'zcta', geography_id: '68104', value: 3, year: 2020 }),
    base({ value: 1 }), // no geography at all -> skipped (counted)
  ],
  'geo_new_b.json': [
    base({ indicator_id: 'ind9', geography_level: 'zcta', geography_id: '68104', value: 20, low_reliability: true }),
    base({ indicator_id: 'ind9', geography_level: 'place', geography_id: 'City:Omaha', geography_name: 'Omaha', value: 21 }),
  ],
  'leg_a.json': [
    lg({ value: 9 }),
    lg({ year: 2020, value: '4.5', value_unit: 'percent' }),
    lg({ geo_type: '04', geo_code_long: '04000000000031055', value: 6 }),                                  // composite county id
    lg({ value: 8, suppressed: false, suppression_reason: 'ignored by the page', year: 2019 }),            // reason without flag: the page reads no suppression
    lg({ value: null, suppressed: 1, suppression_reason: 'small', year: 2018 }),
    lg({ raceth_label: '', race_label: 'White', value: 7, year: 2017 }),                                    // race_label wins (mapRaw reads it first)
    lg({ geo_type: 'cbsa', geo_code_long: '0300000000036540', value: 3 }),                                 // not addressable by a place page: skipped
  ],
  'leg_b.json': [
    lg({ indicator_id: 'drop_me', value: 1 }),
    lg({ indicator_id: 'partial', pov_escat01: '1', value: 2 }),
    lg({ indicator_id: 'partial', pov_escat01: '0', value: 3 }),
    lg({ indicator_id: 'LB1', domain: 'employment', value: 10 }),
    lg({ indicator_id: 'LB1', domain: '', value: 11, year: 2022 }),
  ],
};

type Run = { exit: number; result: any; stdout: string; stderr: string };
function runBuilder(dataDir: string, out: string, cache: string, extra: string[] = [], results?: string): Run {
  const args = ['--max-old-space-size=2000', CLI, '--data-dir', dataDir, '--out', out, '--cache', cache, '--results', results!, '--shard-files', '^geo_new_', '--lock', path.join(path.dirname(out), 'no.lock'), ...extra];
  const p = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const line = (p.stdout ?? '').split('\n').reverse().find((l) => l.startsWith('RESULT '));
  return { exit: p.status ?? -1, result: line ? JSON.parse(line.slice(7)) : null, stdout: p.stdout ?? '', stderr: p.stderr ?? '' };
}
const listFiles = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) as string[] : []).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => f.replace(/\\/g, '/')).sort();
const verifyTree = (out: string): string[] => { const p = spawnSync(process.execPath, [CLI, '--verify-only', '--out', out], { encoding: 'utf8' }); const line = (p.stdout ?? '').split('\n').reverse().find((l) => l.startsWith('RESULT ')); const r = line ? JSON.parse(line.slice(7)) : null; return r?.problems ?? [`verify crashed: ${p.stderr}`]; };

describe('v2 builder', () => {
  let tmp: string, dataDir: string, out: string, cache: string, results: string;
  const writeSource = (name: string, rows: Row[]) => fs.writeFileSync(path.join(dataDir, name), JSON.stringify(rows));
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nea-r3-test-'));
    dataDir = path.join(tmp, 'data'); out = path.join(tmp, 'geo_shards_v2'); cache = path.join(tmp, 'cache'); results = path.join(tmp, 'results-client.tsx');
    fs.mkdirSync(dataDir); fs.writeFileSync(results, RESULTS_TSX);
    for (const [n, rows] of Object.entries(FIXTURE)) writeSource(n, rows);
  });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  const readShard = (level: string, id: string) => {
    const map = JSON.parse(fs.readFileSync(path.join(out, `map.${level}.json`), 'utf8'));
    const h = map.shards[id]; expect(h).toMatch(/^[0-9a-f]{8}$/);
    const buf = fs.readFileSync(path.join(out, 's', level, `${id}.${h}.json`));
    expect(crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8)).toBe(h); // the name IS the content hash
    return { shard: JSON.parse(buf.toString('utf8')), rows: decodeShardAny(JSON.parse(buf.toString('utf8'))) as Row[] };
  };

  it('shards legacy + sharded sources into the same geography shards, applies the page rules, accounts for every row', async () => {
    const r = runBuilder(dataDir, out, cache, [], results);
    expect(r.stderr).toBe(''); expect(r.exit).toBe(0);
    const R = r.result;
    expect(R.sources).toEqual({ shard: 2, legacy: 2 });
    // rows in = 6 + 2 + 7 + 5; excluded by page rules = 2 (drop_me by id, partial/1 by row); skipped = 1 no-geography + 1 cbsa
    expect(R.rowsIn).toBe(20); expect(R.rowsExcluded).toBe(2); expect(R.excludedById).toBe(1); expect(R.excludedByRow).toBe(1); expect(R.rowsSkipped).toBe(2);
    expect(R.rowsSharded).toBe(16); expect(R.rowsSharded + R.rowsSkipped + R.rowsExcluded).toBe(R.rowsIn);
    expect(verifyTree(out)).toEqual([]);

    const z = readShard('zcta', '68104').rows;
    const legacyRows = z.filter((x) => x.source_file === '/data/leg_a.json' || x.source_file === '/data/leg_b.json');
    const shardRows = z.filter((x) => x.source_file?.startsWith('/data/geo_new_'));
    expect(z.indexOf(legacyRows[0])).toBeLessThan(z.indexOf(shardRows[0]));                                  // page order: legacy files first, then shard rows
    // legacy domain is the page's mapRaw argument, stored verbatim; shard rows keep the v1 canonical domain
    expect(new Set(legacyRows.filter((x) => x.source_file === '/data/leg_a.json').map((x) => x.domain))).toEqual(new Set(['health']));
    const lb = legacyRows.filter((x) => x.source_file === '/data/leg_b.json');
    expect(lb.map((x) => x.indicator_id)).toEqual(['partial', 'LB1', 'LB1']);                                  // drop_me and partial/pov 1 are gone
    expect(lb.map((x) => x.domain)).toEqual(['other', 'economics', 'other']);                                  // domainFn = normalizeDomainSlug(r.domain): no domain -> 'other', employment -> economics; the entry domain only applies without a domainFn
    // unit falls back to value_unit, race_label wins over raceth_label, a reason without the flag is not a suppression
    expect(legacyRows.find((x) => x.value === 4.5)?.unit).toBe('percent');
    expect(legacyRows.find((x) => x.value === 7)?.raceth_label).toBe('White');
    const noFlag = legacyRows.find((x) => x.value === 8)!; expect(noFlag.suppressed).toBeUndefined(); expect(noFlag.suppression_reason).toBeUndefined();
    expect(legacyRows.find((x) => x.year === 2018)).toMatchObject({ value: null, suppressed: true, suppression_reason: 'small' });
    // carried uncertainty from the sharded sources
    expect(shardRows.find((x) => x.value === 12)).toMatchObject({ moe: 4, reliability: 'low' });
    expect(shardRows.find((x) => x.year === 2021)).toMatchObject({ value: null, suppressed: true, suppression_reason: 'n<30' });
    expect(shardRows.find((x) => x.indicator_id === 'ind9')).toMatchObject({ low_reliability: true });
    expect(shardRows.find((x) => x.value === 3)!.moe).toBeUndefined();                                         // moe-less row stays moe-less
    // composite county id resolved with the page's own resolveGeo
    const c = readShard('county', '31055').rows;
    expect(c.map((x) => x.value).sort()).toEqual([6, 11].sort());
    expect(c.find((x) => x.value === 11)).toMatchObject({ moe: 1.5 });
    expect(c.find((x) => x.value === 11)!.denominator).toBeUndefined();                                       // numerator/denominator NOT carried by default
    expect(readShard('place', 'city_omaha').rows[0]).toMatchObject({ geography_id: 'City:Omaha', geography_name: 'Omaha' });
    expect(readShard('state', '31').rows[0]).toMatchObject({ moe: 3, geography_id: '31' });
    // layout: separate v2 root, v1 tree never created
    expect(fs.existsSync(path.join(tmp, 'geo_shards'))).toBe(false);
    expect(listFiles(out).filter((f) => f.startsWith('s/')).every((f) => /^s\/[a-z]+\/[^/]+\.[0-9a-f]{8}\.json$/.test(f))).toBe(true);
  });

  it('page-equivalence on the fixture: the shard rows are the rows the legacy path would load for a ZIP, county and the state', async () => {
    runBuilder(dataDir, out, cache, [], results);
    const rules: Record<string, (r: Row) => Row | null> = {
      'leg_a.json': (r) => ({ ...r, __domain: 'health' }),
      'leg_b.json': (r) => (r.indicator_id === 'drop_me' || (r.indicator_id === 'partial' && r.pov_escat01 !== '0') ? null : { ...r, __domain: ({ qwi: 'economics', employment: 'economics', labor: 'economics' } as Row)[(r.domain || '').toLowerCase().trim()] ?? ((r.domain || '').toLowerCase().trim() || 'other') }),
    };
    const pageRows = (level: string, id: string) => {
      const o: Row[] = [];
      for (const f of ['leg_a.json', 'leg_b.json']) for (const raw of FIXTURE[f]) {
        const kept = rules[f](raw); if (!kept) continue;
        const g = resolveGeo(kept);
        if (g.level === level && g.id === id) o.push({ id: kept.indicator_id, year: kept.year, value: typeof kept.value === 'string' ? parseFloat(kept.value) : kept.value, domain: kept.__domain, race: (kept.race_label || kept.raceth_label) || null, supp: kept.suppressed === true || kept.suppressed === 1 });
      }
      return o;
    };
    const shardLegacy = (level: string, id: string) => readShard(level, id).rows.filter((x) => x.source_file === '/data/leg_a.json' || x.source_file === '/data/leg_b.json')
      .map((x) => ({ id: x.indicator_id, year: x.year, value: x.value, domain: x.domain ?? 'other', race: x.raceth_label ?? null, supp: !!x.suppressed }));
    const norm = (a: Row[]) => a.map((x) => JSON.stringify(x)).sort();
    for (const [level, id] of [['zcta', '68104'], ['county', '31055']] as const) expect(norm(shardLegacy(level, id))).toEqual(norm(pageRows(level, id)));
    expect(classifyGeoLevel('04')).toBe('county');
  });

  it('a second run changes nothing: same generation, no file written, every piece reused', () => {
    const a = runBuilder(dataDir, out, cache, [], results).result;
    const before = listFiles(out); const mt = fs.statSync(path.join(out, 'index.json')).mtimeMs;
    const b = runBuilder(dataDir, out, cache, [], results).result;
    expect(b.generation).toBe(a.generation); expect(b.noop).toBe(true); expect(b.piecesBuilt).toBe(0); expect(b.piecesReused).toBe(4); expect(b.filesWritten).toBe(0);
    expect(listFiles(out)).toEqual(before); expect(fs.statSync(path.join(out, 'index.json')).mtimeMs).toBe(mt);
  });

  it('a changed source writes only the changed shards; the previous generation is retained for one generation, then removed; a stale map never names a missing file', async () => {
    const a = runBuilder(dataDir, out, cache, [], results).result;
    const mapA = JSON.parse(fs.readFileSync(path.join(out, 'map.zcta.json'), 'utf8'));
    const countyBefore = fs.readFileSync(path.join(out, 'map.county.json'), 'utf8');
    // change one ZCTA value in a sharded source
    const rows = JSON.parse(JSON.stringify(FIXTURE['geo_new_a.json'])); rows[2].value = 13; writeSource('geo_new_a.json', rows);
    const b = runBuilder(dataDir, out, cache, [], results);
    expect(b.exit).toBe(0); expect(b.result.generation).not.toBe(a.generation); expect(b.result.filesWritten).toBe(1); expect(b.result.piecesBuilt).toBe(1);
    expect(fs.readFileSync(path.join(out, 'map.county.json'), 'utf8').replace(/"generation":"[0-9a-f]+"/, '')).toBe(countyBefore.replace(/"generation":"[0-9a-f]+"/, '')); // unchanged geographies keep their hash
    expect(verifyTree(out)).toEqual([]);
    // the OLD map (as a CDN edge may still serve it) still resolves: its file is retained
    const oldZ = `s/zcta/68104.${mapA.shards['68104']}.json`;
    expect(fs.existsSync(path.join(out, oldZ))).toBe(true);
    const idxB = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')); expect(idxB.retained).toEqual([oldZ]);
    // second change: the generation-A file is now two generations old and goes; generation B's replaced file is retained
    const rows2 = JSON.parse(JSON.stringify(rows)); rows2[2].value = 14; writeSource('geo_new_a.json', rows2);
    const c = runBuilder(dataDir, out, cache, [], results);
    expect(c.exit).toBe(0); expect(fs.existsSync(path.join(out, oldZ))).toBe(false);
    expect(verifyTree(out)).toEqual([]);
    const idxC = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')); expect(idxC.retained).toHaveLength(1); expect(idxC.retained[0]).not.toBe(oldZ);
    // file count is bounded: current + one retained generation
    expect(listFiles(out).filter((f) => f.startsWith('s/')).length).toBe(idxC.currentFiles.length + 1);
  });

  it('--no-legacy builds the 360-style sources only; --no-retain keeps nothing; --dry-run writes nothing', () => {
    const r = runBuilder(dataDir, out, cache, ['--no-legacy'], results);
    expect(r.exit).toBe(0); expect(r.result.sources).toEqual({ shard: 2, legacy: 0 }); expect(r.result.rowsSharded).toBe(7);
    fs.rmSync(out, { recursive: true, force: true });
    const d = runBuilder(dataDir, out, path.join(tmp, 'cache2'), ['--dry-run'], results);
    expect(d.exit).toBe(0); expect(d.result.dryRun).toBe(true); expect(d.result.piecesToBuild).toBe(4); expect(fs.existsSync(out)).toBe(false); expect(fs.existsSync(path.join(tmp, 'cache2'))).toBe(false);
  });

  it('carry-numden adds the columns and the in = out check covers them', async () => {
    const r = runBuilder(dataDir, out, cache, ['--carry-numden'], results);
    expect(r.exit).toBe(0);
    expect(readShard('county', '31055').rows.find((x) => x.value === 11)).toMatchObject({ denominator: 100 });
  });

  it('exit 20 while a foreign wave holds the lock; exit 10 for a rule that cannot be evaluated; exit 30 for a bad option', () => {
    const lock = path.join(tmp, 'wave.lock'); fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, wave: 'someone-else', since: new Date().toISOString() }));
    const args = ['--max-old-space-size=2000', CLI, '--data-dir', dataDir, '--out', out, '--cache', cache, '--results', results, '--shard-files', '^geo_new_', '--lock', lock];
    const locked = spawnSync(process.execPath, args, { encoding: 'utf8' });
    expect(locked.status).toBe(20); expect(fs.existsSync(path.join(out, 'index.json'))).toBe(false);          // shards may be on disk, but the index (the pointer) is not
    fs.writeFileSync(results, RESULTS_TSX.replace("domainFn: (r: RawRow) => normalizeDomainSlug(r.domain)", "domainFn: (r: RawRow) => undefinedHelper(r.domain)"));
    const bad = runBuilder(dataDir, out, path.join(tmp, 'cache3'), [], results);
    expect(bad.exit).toBe(10); expect(bad.result.error).toMatch(/leg_b\.json/);
    expect(spawnSync(process.execPath, [CLI, '--nope'], { encoding: 'utf8' }).status).toBe(30);
    expect(spawnSync(process.execPath, [CLI, '--out', path.join(tmp, 'geo_shards')], { encoding: 'utf8' }).status).toBe(30); // v1 tree is off limits
  });
});

// ---------------------------------------------------------------------------------------------- D. flag-off equivalence (structure)
describe('results-client.tsx wiring is flag-gated', () => {
  const src = fs.readFileSync(path.join(ROOT, 'components', 'results-client.tsx'), 'utf8');
  it('every v2 branch sits behind SHARD_V2_ENABLED and today\'s v1 shard path stays intact', () => {
    expect(src).toMatch(/import \{ SHARD_V2_ENABLED, loadShardV2Rows \} from '@\/lib\/shard-v2-loader';/);
    expect(src.match(/SHARD_V2_ENABLED/g)!.length).toBeGreaterThanOrEqual(3);
    expect(src).toMatch(/const v2Promise: Promise<ExtIndicatorRow\[\] \| null> =\s*\n?\s*SHARD_V2_ENABLED && !geoSet/);
    expect(src).toMatch(/const shardPromise = SHARD_V2_ENABLED \? undefined : loadShardV1\(\);/);   // flag off: the v1 shard fetch starts eagerly, as before
    expect(src).toMatch(/const filesForGeo = v2Rows \? \[\] : selectFiles\(regForFiles\)\.filter\(/);   // selectFiles = domain filter + registry `files` matches
    expect(src).toMatch(/v2Rows \?\? shardPromise \?\? loadShardV1\(\)/);
    expect(src).toMatch(/fetchData\('\/data\/geo_shards\/index\.json'\)/);                          // the v1 code is still there, untouched
  });
});
