/**
 * @jest-environment node
 *
 * R1 / ADR-001: the incremental, content-addressed shard builder
 * (scripts/data-pull/wiring/build-geo-shards-incremental.mjs + wiring/lib/pieces.mjs).
 *
 * The oracle is the REAL legacy builder: its file is copied (unchanged) into a throw-away project tree under the OS temp
 * dir together with lib/geo-shard.ts and results-path.mjs, and run there against the same small fixture. Nothing under
 * public/data of the project is read or written. Every scenario runs the CLI as a child process, exactly as the wave
 * runner will.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn, spawnSync, ChildProcess } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'build-geo-shards-incremental.mjs');
const LEGACY = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'build-geo-shards.mjs');
const RESULTS_PATH = path.join(ROOT, 'scripts', 'data-pull', 'lib', 'results-path.mjs');
const CODEC = path.join(ROOT, 'lib', 'geo-shard.ts');
const CODEC_V2 = path.join(ROOT, 'lib', 'geo-shard-v2.ts');
// geo-shard.ts imports ./place-alias (twin place ids -> sibling shard), which statically imports ./place-aliases.json: a copied codec needs both beside it
const CODEC_DEPS = ['place-alias.ts', 'place-aliases.json'].map((n) => path.join(ROOT, 'lib', n));

jest.setTimeout(240_000);

// ---------------------------------------------------------------------------------------------- fixture
type Row = Record<string, any>;
const base = (o: Row): Row => ({ indicator_id: 'ind1', indicator: 'Ind One', domain: 'housing', unit: 'percent', race_group: 'black', raceth_label: 'Black', year: 2022, value: 1, ...o });
const st = (o: Row = {}) => base({ geography_level: 'state', geography_id: 'NE', ...o });
const co = (id: string, o: Row = {}) => base({ geography_level: 'county', geography_id: id, ...o });
const pl = (name: string, o: Row = {}) => base({ geography_level: 'place', geography_id: `City:${name}`, geography_name: name, ...o });
const zc = (id: string, o: Row = {}) => base({ geography_level: 'zcta', geography_id: id, ...o });
const tr = (id: string, o: Row = {}) => base({ geography_level: 'tract', geography_id: id, ...o });

function fixtureSources(): Record<string, { rows: any; kind: 'array' | 'rows' | 'data' | 'records' | 'indicators' | 'none'; crlfBom?: boolean }> {
  return {
    'geo_a.json': { kind: 'array', rows: [
      st({ value: 10 }), st({ indicator_id: 'ind2', indicator: 'Ind Two', value: 20.5, race_group: 'white', raceth_label: 'White' }),
      co('31055', { value: 12.5 }), co('31055', { value: '9.25', race_group: 'white', raceth_label: 'White' }),
      co('31055', { value: null, suppressed: true, suppression_reason: 'low_n', race_group: 'aian', raceth_label: 'Native American' }),
      co('31055', { value: null, suppressed: true, race_group: 'nhpi', raceth_label: 'Pacific Islander' }),
      co('31055', { value: '', suppression_reason: 'cell_lt_10', measure: 'count', year: 2021 }),
      co('31153', { value: 3, unit: null }), co('31153', { indicator_id: 'ind2', indicator: 'Ind Two', value: 4 }),
      pl('Omaha', { value: 7 }), pl('Lincoln', { value: 8, measure: 'rate' }), pl('Omaha', { indicator_id: 'ind3', indicator: 'Ind Three', value: 0 }),
    ] },
    'geo_b.json': { kind: 'rows', rows: [
      co('31055', { indicator_id: 'ind2', indicator: 'Ind Two', value: 5 }), co('31055', { value: 6, year: 2023 }),
      zc('68104', { value: 11 }), zc('68105', { value: 12, domain: 'justice' }), zc('68104', { indicator_id: 'ind4', indicator: 'Ind Four', value: 13, period: '2019-2023', quality_flag: 'partial' }),
      tr('31055000100', { value: 14, tract_boundaries: 2020, period: '2019-2023' }), tr('31055000200', { value: 15, quality_flag: 'x' }),
    ] },
    'geo_c.json': { kind: 'data', crlfBom: true, rows: [
      pl('Omaha', { geography_name: 'Omaha Metro', value: 21 }), zc('68104', { value: 22, indicator: 'Ind One (renamed)' }), co('31153', { value: 23, raceth_label: 'Black or African American' }),
      pl('Omaha', { geography_name: 'Omaha Metro', indicator_id: 'ind5', indicator: 'Ind Five', value: 24 }),
    ] },
    'geo_d.json': { kind: 'records', rows: [
      { indicator_id: 'orphan', value: 1 }, { indicator_id: 'orphan', geography_level: 'nope', geography_id: '1', value: 2 }, st({ value: 31, year: 2024 }),
      { indicator_id: 'alt', geo_type: 'county', geo_code_long: '04000US31055', year: 2020, value: 32, race_group: 'all' },
    ] },
    'geo_e.json': { kind: 'indicators', rows: [zc('68104', { value: 41 }), pl('St. Paul', { value: 42 }), zc('68510', { value: 43, suppressed: 1 })] },
    'geo_f.json': { kind: 'none', rows: null },
    'other.json': { kind: 'array', rows: [st({ value: 99 })] }, // never matched by --files ^geo_
  };
}

function writeSource(dir: string, name: string, spec: ReturnType<typeof fixtureSources>[string]) {
  let payload: any;
  switch (spec.kind) {
    case 'array': payload = spec.rows; break;
    case 'none': payload = { meta: 'no rows here' }; break;
    default: payload = { [spec.kind]: spec.rows };
  }
  let text = JSON.stringify(payload, null, spec.crlfBom ? 2 : undefined);
  if (spec.crlfBom) text = '\uFEFF' + text.replace(/\n/g, '\r\n');
  fs.writeFileSync(path.join(dir, name), text, 'utf8');
}

// ---------------------------------------------------------------------------------------------- helpers
const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
let TMP: string;
let seq = 0;
const fresh = (label: string) => { const d = path.join(TMP, `${label}-${++seq}`); fs.mkdirSync(d, { recursive: true }); return d; };

function makeDataDir(label = 'data', mutate?: (s: ReturnType<typeof fixtureSources>) => void) {
  const dir = fresh(label);
  const src = fixtureSources(); mutate?.(src);
  for (const [name, spec] of Object.entries(src)) writeSource(dir, name, spec);
  return dir;
}

// The legacy builder never splits a shard into domain parts, and this suite proves byte identity with it: point the three optional part configs at a file that
// does not exist (config absent = split off), so state/county/place stay whole here. The split itself is covered by fold-shards, race-counts-shard-split and state-parts tests.
const NO_PARTS = ['--state-parts', path.join(os.tmpdir(), 'no-such-state-parts.json'), '--county-parts', path.join(os.tmpdir(), 'no-such-county-parts.json'), '--place-parts', path.join(os.tmpdir(), 'no-such-place-parts.json')];
type Res = { code: number | null; result: any; stdout: string; stderr: string };
function run(args: string[], env: Record<string, string> = {}): Res {
  const r = spawnSync(process.execPath, [CLI, ...args, ...NO_PARTS], { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  return { code: r.status, result: line ? JSON.parse(line.slice(7)) : null, stdout: r.stdout || '', stderr: r.stderr || '' };
}
const common = (data: string, out: string, cache: string, extra: string[] = []) => ['--data-dir', data, '--out', out, '--cache', cache, '--files', '^geo_', '--no-seed', ...extra];

/** Runs the unchanged legacy builder in a throw-away project tree whose public/data is `data` (copied in). */
function runLegacy(data: string): string {
  const root = fresh('legacy-root');
  const put = (rel: string, from: string) => { const to = path.join(root, rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
  put('scripts/data-pull/wiring/build-geo-shards.mjs', LEGACY);
  put('scripts/data-pull/lib/results-path.mjs', RESULTS_PATH);
  put('lib/geo-shard.ts', CODEC);
  put('lib/geo-shard-v2.ts', CODEC_V2); // geo-shard.ts loads the v2 decoder lazily (import('./geo-shard-v2')): a copied codec needs it beside it
  for (const d of CODEC_DEPS) put('lib/' + path.basename(d), d);
  const dd = path.join(root, 'public', 'data'); fs.mkdirSync(dd, { recursive: true });
  for (const f of fs.readdirSync(data)) if (f.endsWith('.json')) fs.copyFileSync(path.join(data, f), path.join(dd, f));
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/data-pull/wiring/build-geo-shards.mjs'), '--files', '^geo_'], {
    encoding: 'utf8', env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`legacy builder failed (${r.status}): ${r.stderr}\n${r.stdout}`);
  return path.join(dd, 'geo_shards');
}

function shardFiles(dir: string): string[] {
  const out: string[] = [];
  for (const l of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!l.isDirectory() || l.name.startsWith('.')) continue;
    for (const f of fs.readdirSync(path.join(dir, l.name))) out.push(`${l.name}/${f}`);
  }
  return out.sort();
}
const hashes = (dir: string) => Object.fromEntries(shardFiles(dir).map((f) => [f, sha(path.join(dir, f))]));
const readIndex = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const ino = (p: string) => fs.statSync(p, { bigint: true }).ino;

/** Whole-directory equality with the legacy output: every shard byte for byte, and the index fields that are data. */
function expectSameAsLegacy(outDir: string, legacyDir: string) {
  expect(shardFiles(outDir)).toEqual(shardFiles(legacyDir));
  expect(hashes(outDir)).toEqual(hashes(legacyDir));
  const a = readIndex(outDir), b = readIndex(legacyDir);
  expect(a.sources).toEqual(b.sources);
  expect(a.sourceHashes).toEqual(b.sourceHashes);
  expect(a.levels).toEqual(b.levels); // rows, sum and supp per shard, exactly
  expect(typeof a.codecHash).toBe('string');
  expect(typeof a.runId).toBe('string');
  expect(typeof a.generatedAt).toBe('string');
  expect(Object.keys(a).slice(0, 4)).toEqual(['generatedAt', 'sources', 'sourceHashes', 'levels']);
}

const children: ChildProcess[] = [];
afterAll(() => { for (const c of children) { try { c.kill(); } catch { /* gone */ } } try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort */ } });
beforeAll(() => { TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nea-geo-inc-')); });

// ---------------------------------------------------------------------------------------------- tests
describe('incremental shard builder: byte identity with the legacy builder', () => {
  test('cold build equals the legacy builder: every shard byte-identical, index counts equal', () => {
    const data = makeDataDir();
    const legacy = runLegacy(data);
    const out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    const r = run(common(data, out, cache));
    expect(r.stderr).toBe('');
    expect(r.code).toBe(0);
    expectSameAsLegacy(out, legacy);
    // legacy accounting: 6 geo_ sources, 2 rows of geo_d have no usable geography
    expect(r.result.rowsSkipped).toBe(2);
    expect(r.result.rowsIn).toBe(r.result.rowsSharded + r.result.rowsSkipped);
    expect(r.result.piecesBuilt).toBe(6); expect(r.result.piecesReused).toBe(0);
    // the things the fixture is meant to exercise are really in the output
    const place = JSON.parse(fs.readFileSync(path.join(out, 'place', 'city_omaha.json'), 'utf8'));
    expect(place.gn).toBe('Omaha Metro');            // last row's geography_name wins (geo_c after geo_a)
    expect(place.src).toEqual(['/data/geo_a.json', '/data/geo_c.json']);
    const tract = JSON.parse(fs.readFileSync(path.join(out, 'tract', '31055000100.json'), 'utf8'));
    expect(tract.rows[0][6]).toEqual({ period: '2019-2023', tract_boundaries: '2020' });
    expect(fs.existsSync(path.join(out, 'state', '31.json'))).toBe(true);
    // the cache manifest never lands in the output folder (it would be deployed)
    expect(fs.readdirSync(out).filter((n) => !['index.json', 'state-parts.json', 'county', 'place', 'state', 'tract', 'zcta'].includes(n))).toEqual([]);
  });

  test('CRLF + BOM source hashes the same as the legacy rule (sourceHashes interchangeable)', () => {
    const data = makeDataDir();
    const legacy = runLegacy(data);
    const out = path.join(fresh('o'), 'geo_shards.next');
    expect(run(common(data, out, fresh('c'))).code).toBe(0);
    expect(readIndex(out).sourceHashes['geo_c.json']).toBe(readIndex(legacy).sourceHashes['geo_c.json']);
    const raw = fs.readFileSync(path.join(data, 'geo_c.json'), 'utf8');
    expect(raw.startsWith('\uFEFF') && raw.includes('\r\n')).toBe(true);
  });
});

describe('incremental shard builder: source hashing follows the legacy text rule exactly', () => {
  test('invalid UTF-8 bytes, a lone CR and a BOM without CRLF hash like the legacy builder (no buffer shortcut may change them)', () => {
    const data = fresh('weird');
    const valid = (label: string) => JSON.stringify([st({ indicator: label })]);
    // invalid UTF-8 inside a string value: the legacy text decode turns it into U+FFFD before hashing
    fs.writeFileSync(path.join(data, 'geo_bad_utf8.json'), Buffer.concat([Buffer.from('[{"indicator_id":"i7","indicator":"Bad '), Buffer.from([0xff, 0xfe]), Buffer.from(' byte","geography_level":"state","geography_id":"NE","race_group":"all","year":2020,"value":1}]')]));
    // lone CR (not CRLF) inside the JSON whitespace must survive normalisation; BOM only
    fs.writeFileSync(path.join(data, 'geo_lone_cr.json'), '[\r' + valid('cr').slice(1));
    fs.writeFileSync(path.join(data, 'geo_bom_only.json'), '\uFEFF' + valid('bom'));
    fs.writeFileSync(path.join(data, 'geo_plain.json'), valid('plain'));
    const legacy = runLegacy(data);
    const out = path.join(fresh('o'), 'geo_shards.next');
    const r = run(common(data, out, fresh('c')));
    expect(r.code).toBe(0);
    expect(readIndex(out).sourceHashes).toEqual(readIndex(legacy).sourceHashes);
    expectSameAsLegacy(out, legacy);
  });
});

describe('incremental shard builder: caching behaviour', () => {
  test('unchanged second run builds 0 pieces, writes 0 shards and leaves index.json alone', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache)).code).toBe(0);
    const before = { h: hashes(out), idx: fs.readFileSync(path.join(out, 'index.json'), 'utf8'), ino: Object.fromEntries(shardFiles(out).map((f) => [f, ino(path.join(out, f))])) };
    const r = run(common(data, out, cache));
    expect(r.code).toBe(0);
    expect(r.result).toMatchObject({ piecesBuilt: 0, piecesReused: 6, shardsWritten: 0, dirtyLevels: [], indexWritten: false });
    expect(hashes(out)).toEqual(before.h);
    expect(fs.readFileSync(path.join(out, 'index.json'), 'utf8')).toBe(before.idx);
    for (const f of shardFiles(out)) expect(ino(path.join(out, f))).toBe(before.ino[f]);
  });

  test('one changed source rebuilds one piece and only its levels; result equals a fresh legacy build', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache)).code).toBe(0);
    const before = hashes(out);
    const beforeIno = Object.fromEntries(shardFiles(out).map((f) => [f, ino(path.join(out, f))]));
    const src = fixtureSources(); src['geo_b.json'].rows[2] = zc('68104', { value: 111 });
    writeSource(data, 'geo_b.json', src['geo_b.json']);
    const r = run(common(data, out, cache));
    expect(r.code).toBe(0);
    expect(r.result.piecesBuilt).toBe(1); expect(r.result.piecesReused).toBe(5);
    // geo_b feeds county, zcta and tract, but only its zcta rows changed: a level is dirty when what a source CONTRIBUTES to it changed
    expect(r.result.dirtyLevels).toEqual(['zcta']);
    expect(r.result.shardsWritten).toBeGreaterThan(0);
    expect(r.result.indexWritten).toBe(true);
    for (const f of shardFiles(out).filter((x) => !x.startsWith('zcta/'))) { expect(sha(path.join(out, f))).toBe(before[f]); expect(ino(path.join(out, f))).toBe(beforeIno[f]); }
    expect(sha(path.join(out, 'zcta', '68104.json'))).not.toBe(before['zcta/68104.json']);
    // unaffected shards of a dirty level are not rewritten either (same bytes as before -> left alone)
    expect(sha(path.join(out, 'zcta', '68510.json'))).toBe(before['zcta/68510.json']);
    expect(ino(path.join(out, 'zcta', '68510.json'))).toBe(beforeIno['zcta/68510.json']);
    expectSameAsLegacy(out, runLegacy(data));
  });

  test('incremental result after two edits equals a cold build of the same data', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache)).code).toBe(0);
    const src = fixtureSources();
    src['geo_a.json'].rows[0] = st({ value: 1000 }); writeSource(data, 'geo_a.json', src['geo_a.json']);
    expect(run(common(data, out, cache)).code).toBe(0);
    src['geo_e.json'].rows.push(zc('68111', { value: 5 })); writeSource(data, 'geo_e.json', src['geo_e.json']);
    expect(run(common(data, out, cache)).code).toBe(0);
    const cold = path.join(fresh('o'), 'geo_shards.next');
    expect(run(common(data, cold, fresh('c'))).code).toBe(0);
    expect(hashes(out)).toEqual(hashes(cold));
    expect(readIndex(out).levels).toEqual(readIndex(cold).levels);
  });

  test('a truncated piece file, an invalid meta file and a same-size corrupted piece are rebuilt, never trusted', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache)).code).toBe(0);
    const expected = hashes(out);
    const keyOf: Record<string, string> = {};
    for (const n of fs.readdirSync(cache).filter((x) => x.endsWith('.meta.json'))) { const m = JSON.parse(fs.readFileSync(path.join(cache, n), 'utf8')); keyOf[m.file] = m.key; }
    expect(Object.keys(keyOf).sort()).toEqual(['geo_a.json', 'geo_b.json', 'geo_c.json', 'geo_d.json', 'geo_e.json', 'geo_f.json']);
    // (1) geo_a: truncate one piece file to half
    const pa = fs.readdirSync(cache).find((f) => f.startsWith(keyOf['geo_a.json'] + '.') && f.endsWith('.piece'))!;
    fs.writeFileSync(path.join(cache, pa), fs.readFileSync(path.join(cache, pa)).subarray(0, Math.floor(fs.statSync(path.join(cache, pa)).size / 2)));
    // (2) geo_b: meta cut to invalid JSON
    const mb = path.join(cache, keyOf['geo_b.json'] + '.meta.json'); fs.writeFileSync(mb, fs.readFileSync(mb, 'utf8').slice(0, 20));
    // (3) geo_c: same size, last 40 bytes overwritten (the piece file ends with the JSON of its last bucket)
    const pc = path.join(cache, fs.readdirSync(cache).find((f) => f.startsWith(keyOf['geo_c.json'] + '.') && f.endsWith('.piece'))!);
    const buf = fs.readFileSync(pc); for (let i = buf.length - 40; i < buf.length; i++) buf[i] = 0x7e; fs.writeFileSync(pc, buf);
    fs.rmSync(out, { recursive: true, force: true });
    const r = run(common(data, out, cache));
    expect(r.code).toBe(0);
    expect(r.result.piecesBuilt).toBe(3);                 // geo_a (size mismatch), geo_b (bad meta), geo_c (caught while merging)
    expect(r.result.piecesRebuiltCorrupt).toBeGreaterThanOrEqual(2);
    expect(hashes(out)).toEqual(expected);
  });

  test('a deleted source and a renamed source drop out of the output and the index', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache)).code).toBe(0);
    expect(fs.existsSync(path.join(out, 'zcta', '68510.json'))).toBe(true);   // only geo_e has 68510
    fs.unlinkSync(path.join(data, 'geo_e.json'));
    let r = run(common(data, out, cache));
    expect(r.code).toBe(0);
    expect(fs.existsSync(path.join(out, 'zcta', '68510.json'))).toBe(false);
    let idx = readIndex(out);
    expect(idx.sources).not.toContain('geo_e.json'); expect(idx.sourceHashes['geo_e.json']).toBeUndefined();
    expect(idx.levels.zcta['68510']).toBeUndefined();
    expect(fs.existsSync(path.join(out, 'place', 'city_st._paul.json'))).toBe(false);  // only geo_e had St. Paul
    // rename geo_b -> geo_z: tract level lives only there; its pieces are re-keyed by file name
    fs.renameSync(path.join(data, 'geo_b.json'), path.join(data, 'geo_z.json'));
    r = run(common(data, out, cache));
    expect(r.code).toBe(0);
    idx = readIndex(out);
    expect(idx.sources).toContain('geo_z.json'); expect(idx.sources).not.toContain('geo_b.json');
    const tract = JSON.parse(fs.readFileSync(path.join(out, 'tract', '31055000100.json'), 'utf8'));
    expect(tract.src).toEqual(['/data/geo_z.json']);
    const cold = path.join(fresh('o'), 'geo_shards.next');
    expect(run(common(data, cold, fresh('c'))).code).toBe(0);
    expect(hashes(out)).toEqual(hashes(cold)); expect(shardFiles(out)).toEqual(shardFiles(cold));
    expect(readIndex(out).levels).toEqual(readIndex(cold).levels);
    // a level that loses its last source disappears entirely (tract: only geo_z) -> delete geo_z
    fs.unlinkSync(path.join(data, 'geo_z.json'));
    expect(run(common(data, out, cache)).code).toBe(0);
    expect(fs.existsSync(path.join(out, 'tract'))).toBe(false);
    expect(readIndex(out).levels.tract).toBeUndefined();
  });

  test('a changed codec invalidates every piece (codec file hash is part of the key)', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache)).code).toBe(0);
    const expected = hashes(out); const oldCodecHash = readIndex(out).codecHash;
    const codec2 = path.join(fresh('codec'), 'geo-shard.ts');
    fs.writeFileSync(codec2, fs.readFileSync(CODEC, 'utf8') + '\n// codec edited: behaviour identical, text differs\n');
    fs.copyFileSync(CODEC_V2, path.join(path.dirname(codec2), 'geo-shard-v2.ts'));
    for (const d of CODEC_DEPS) fs.copyFileSync(d, path.join(path.dirname(codec2), path.basename(d)));
    const r = run(common(data, out, cache, ['--codec', codec2]));
    expect(r.code).toBe(0);
    expect(r.result.piecesBuilt).toBe(6); expect(r.result.piecesReused).toBe(0);
    expect(hashes(out)).toEqual(expected);
    expect(readIndex(out).codecHash).not.toBe(oldCodecHash);
    // and switching back reuses the ORIGINAL pieces (content-addressed, nothing was overwritten)
    const back = run(common(data, out, cache));
    expect(back.result.piecesBuilt).toBe(0); expect(back.result.piecesReused).toBe(6);
  });

  test('--trust-stat reuses the stored hash only while size and mtime are unchanged', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = fresh('c');
    expect(run(common(data, out, cache, ['--trust-stat'])).result.statReused).toBe(0);
    let r = run(common(data, out, cache, ['--trust-stat']));
    expect(r.result.statReused).toBe(6); expect(r.result.piecesBuilt).toBe(0);
    const src = fixtureSources(); src['geo_e.json'].rows.push(zc('68111', { value: 5 })); writeSource(data, 'geo_e.json', src['geo_e.json']);
    r = run(common(data, out, cache, ['--trust-stat']));
    expect(r.result.piecesBuilt).toBe(1); expect(r.result.statReused).toBe(5);
    expect(fs.existsSync(path.join(out, 'zcta', '68111.json'))).toBe(true);
  });
});

describe('incremental shard builder: guards and exit codes', () => {
  test('invalid JSON in a source is rejected (exit 10) and nothing is published', () => {
    const data = makeDataDir(); fs.writeFileSync(path.join(data, 'geo_bad.json'), '{"rows": [ {"geography_level":');
    const out = path.join(fresh('o'), 'geo_shards.next');
    const r = run(common(data, out, fresh('c')));
    expect(r.code).toBe(10);
    expect(r.stderr).toMatch(/geo_bad\.json/);
    expect(fs.existsSync(path.join(out, 'index.json'))).toBe(false);
  });

  test('shard id collision (two geography ids -> one shard id) is rejected (exit 10), within a source and across sources', () => {
    let data = makeDataDir('d1', (s) => { s['geo_a.json'].rows.push(pl('Omaha', { geography_id: 'city omaha' })); });
    let r = run(common(data, path.join(fresh('o'), 'geo_shards.next'), fresh('c')));
    expect(r.code).toBe(10); expect(r.stderr).toMatch(/collision/);
    data = makeDataDir('d2', (s) => { s['geo_e.json'].rows.push(pl('Omaha', { geography_id: 'city:omaha' })); });
    r = run(common(data, path.join(fresh('o'), 'geo_shards.next'), fresh('c')));
    expect(r.code).toBe(10); expect(r.stderr).toMatch(/collision/);
  });

  test('a registered source that is missing from the data folder is reported as stale inputs (exit 20)', () => {
    const data = makeDataDir();
    const reg = path.join(fresh('reg'), 'data-registry.ts');
    fs.writeFileSync(reg, [
      "// url: '/data/commented_out.json', shard: true", "  { url: '/data/geo_a.json', shard: true },", "  { url: '/data/geo_gone.json', shard: true },", "  { url: '/data/other.json' },",
    ].join('\n'));
    const r = run(['--data-dir', data, '--out', path.join(fresh('o'), 'geo_shards.next'), '--cache', fresh('c'), '--registry', reg, '--no-seed']);
    expect(r.code).toBe(20); expect(r.stderr).toMatch(/geo_gone\.json/);
    // the registry rule selects exactly the shard:true lines, sorted, comments skipped
    const ok = run(['--data-dir', data, '--registry', reg, '--dry-run']);
    expect(ok.result.sources).toEqual(['geo_a.json', 'geo_gone.json']);
  });

  test('--dry-run writes nothing at all (no out, no cache)', () => {
    const data = makeDataDir(), out = path.join(fresh('o'), 'geo_shards.next'), cache = path.join(fresh('c'), 'not-created');
    const r = run(common(data, out, cache, ['--dry-run']));
    expect(r.code).toBe(0);
    expect(r.result.sources).toHaveLength(6); expect(r.result.piecesToBuild).toBe(6);
    expect(fs.existsSync(out)).toBe(false); expect(fs.existsSync(cache)).toBe(false);
  });

  test('an --out that is the live folder is refused unless explicitly allowed', () => {
    const data = makeDataDir(); const live = path.join(data, 'geo_shards');
    const r = run(['--data-dir', data, '--out', live, '--cache', fresh('c'), '--files', '^geo_', '--no-seed']);
    expect(r.code).toBe(30); expect(r.stderr).toMatch(/live/i);
    expect(fs.existsSync(live)).toBe(false);
  });

  test('the default --out is geo_shards.next beside the live folder, never the live folder', () => {
    const data = makeDataDir();
    const r = run(['--data-dir', data, '--cache', fresh('c'), '--files', '^geo_', '--no-seed']);
    expect(r.code).toBe(0);
    expect(fs.existsSync(path.join(data, 'geo_shards.next', 'index.json'))).toBe(true);
    expect(fs.existsSync(path.join(data, 'geo_shards'))).toBe(false);
  });
});

describe('incremental shard builder: hard-link seeding never writes through to the live folder', () => {
  test('seeded from a live folder: live files are never modified; changed shards get new inodes; unchanged ones stay linked', () => {
    const data = makeDataDir(), cache = fresh('c');
    const live = runLegacy(data);                                   // legacy output = live folder (no runId, no manifest)
    const liveDst = path.join(data, 'geo_shards'); fs.cpSync(live, liveDst, { recursive: true });
    const liveBefore = hashes(liveDst);
    const liveIno = Object.fromEntries(shardFiles(liveDst).map((f) => [f, ino(path.join(liveDst, f))]));
    const idxBefore = fs.readFileSync(path.join(liveDst, 'index.json'), 'utf8');
    const out = path.join(data, 'geo_shards.next');
    const r1 = run(['--data-dir', data, '--cache', cache, '--files', '^geo_']);   // default out + default seed
    expect(r1.code).toBe(0);
    expect(r1.result.seeded).toBe(true);
    expect(hashes(liveDst)).toEqual(liveBefore);                    // live untouched, byte for byte
    expect(fs.readFileSync(path.join(liveDst, 'index.json'), 'utf8')).toBe(idxBefore);
    for (const f of shardFiles(liveDst)) expect(ino(path.join(liveDst, f))).toBe(liveIno[f]);
    expectSameAsLegacy(out, liveDst);
    // legacy live == what we would write, so nothing is rewritten: every shard is still the very same file as in live
    expect(r1.result.shardsWritten).toBe(0); expect(r1.result.shardsUnchanged).toBe(shardFiles(out).length);
    for (const f of shardFiles(liveDst)) expect(ino(path.join(out, f))).toBe(liveIno[f]);
    // publish it (swap) -> new live carries a runId + manifest; then edit one source and rebuild seeded from the new live
    const pub = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', path.join(data, 'no.lock')]);
    expect(pub.code).toBe(0); expect(pub.result.published).toBe(true);
    const liveDir = path.join(data, 'geo_shards');
    const liveH2 = hashes(liveDir); const liveIno2 = Object.fromEntries(shardFiles(liveDir).map((f) => [f, ino(path.join(liveDir, f))]));
    const src = fixtureSources(); src['geo_e.json'].rows.push(zc('68111', { value: 5 }), zc('68104', { value: 77, indicator_id: 'ind9', indicator: 'Nine' }));
    writeSource(data, 'geo_e.json', src['geo_e.json']);
    const r2 = run(['--data-dir', data, '--cache', cache, '--files', '^geo_']);
    expect(r2.code).toBe(0); expect(r2.result.seeded).toBe(true);
    expect(r2.result.dirtyLevels).toEqual(['zcta']);
    expect(hashes(liveDir)).toEqual(liveH2);                         // live still untouched
    for (const f of shardFiles(liveDir)) expect(ino(path.join(liveDir, f))).toBe(liveIno2[f]);
    // untouched levels in the new folder are still the very same files as in live (hard links, nothing rewritten)
    for (const f of shardFiles(liveDir).filter((x) => !x.startsWith('zcta/'))) expect(ino(path.join(out, f))).toBe(liveIno2[f]);
    // the changed zcta shard is a new file; live's version is intact
    expect(ino(path.join(out, 'zcta', '68104.json'))).not.toBe(liveIno2['zcta/68104.json']);
    expect(sha(path.join(out, 'zcta', '68104.json'))).not.toBe(liveH2['zcta/68104.json']);
    expect(r2.result.shardsWritten).toBeLessThan(shardFiles(out).length);
  });
});

describe('incremental shard builder: atomic publish', () => {
  function sleeper(): ChildProcess { const c = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 120000)'], { stdio: 'ignore' }); children.push(c); return c; }
  const lockFile = (dir: string, pid: number) => { const p = path.join(dir, '.wave.lock'); fs.writeFileSync(p, JSON.stringify({ pid, wave: 'test-wave', since: new Date().toISOString() })); return p; };

  test('publish refuses while a wave lock is held by a live pid; live stays untouched; a stale or owned lock does not block', async () => {
    const data = makeDataDir(), cache = fresh('c');
    const first = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', path.join(data, 'none.lock')]);
    expect(first.code).toBe(0); expect(first.result.published).toBe(true);
    const live = path.join(data, 'geo_shards');
    expect(fs.existsSync(path.join(data, 'geo_shards.next'))).toBe(false); expect(fs.existsSync(path.join(data, 'geo_shards.prev'))).toBe(false);
    const liveBefore = hashes(live);
    const src = fixtureSources(); src['geo_a.json'].rows[0] = st({ value: 4242 }); writeSource(data, 'geo_a.json', src['geo_a.json']);
    const holder = sleeper();
    const lock = lockFile(data, holder.pid!);
    const refused = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', lock]);
    expect(refused.code).toBe(20); expect(refused.stderr).toMatch(/wave lock/i); expect(refused.result.published).toBe(false);
    expect(hashes(live)).toEqual(liveBefore);
    // the owner itself (the wave runner passes its pid) may publish
    const owned = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', lock, '--wave-pid', String(holder.pid)]);
    expect(owned.code).toBe(0); expect(owned.result.published).toBe(true);
    expect(hashes(live)).not.toEqual(liveBefore);
    expect(fs.existsSync(path.join(data, 'geo_shards.next'))).toBe(false); expect(fs.existsSync(path.join(data, 'geo_shards.prev'))).toBe(false);
    expect(readIndex(live).runId).toBe(owned.result.runId);
    // a lock whose pid is dead is stale: not "held"
    holder.kill(); await new Promise((res) => holder.once('exit', res));
    src['geo_a.json'].rows[0] = st({ value: 1 }); writeSource(data, 'geo_a.json', src['geo_a.json']);
    const stale = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', lock]);
    expect(stale.code).toBe(0); expect(stale.result.published).toBe(true);
  });

  test('publish is refused (exit 20) when a source changed after it was read; live stays untouched', () => {
    const data = makeDataDir(), cache = fresh('c');
    expect(run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', path.join(data, 'none.lock')]).code).toBe(0);
    const live = path.join(data, 'geo_shards'); const liveBefore = hashes(live);
    const src = fixtureSources(); src['geo_a.json'].rows[0] = st({ value: 5 }); writeSource(data, 'geo_a.json', src['geo_a.json']);
    // test hook: the tool rewrites a source between "read" and "swap" (a concurrent writer)
    const r = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', path.join(data, 'none.lock')], { NEA_SHARD_TEST_TOUCH_SOURCE_BEFORE_PUBLISH: path.join(data, 'geo_d.json') });
    expect(r.code).toBe(20); expect(r.stderr).toMatch(/changed/i);
    expect(hashes(live)).toEqual(liveBefore);
  });

  test('publish verification fails closed when an output shard was altered (exit 10, live untouched)', () => {
    const data = makeDataDir(), cache = fresh('c');
    expect(run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', path.join(data, 'none.lock')]).code).toBe(0);
    const live = path.join(data, 'geo_shards'); const liveBefore = hashes(live);
    const src = fixtureSources(); src['geo_a.json'].rows[0] = st({ value: 6 }); writeSource(data, 'geo_a.json', src['geo_a.json']);
    const r = run(['--data-dir', data, '--cache', cache, '--files', '^geo_', '--publish', '--lock', path.join(data, 'none.lock')], { NEA_SHARD_TEST_CORRUPT_OUT_BEFORE_VERIFY: 'state/31.json' });
    expect(r.code).toBe(10); expect(r.stderr).toMatch(/verify/i);
    expect(hashes(live)).toEqual(liveBefore);
    expect(fs.existsSync(path.join(data, 'geo_shards.prev'))).toBe(false);
  });
});
