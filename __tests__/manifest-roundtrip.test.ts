/**
 * @jest-environment node
 *
 * R2 / ADR-002 + ADR-004: manifest round trip, generator, and the v2 wave runner.
 *
 *  A. Round trip on TODAY's files: lib/data-registry.ts and the ALL_DATA_FILES block of components/results-client.tsx
 *     are COPIED to a temp dir (read-only access to the project), parsed into a manifest, regenerated, and compared byte for byte.
 *  B. Parser / generator unit behaviour on tiny synthetic text (mixed CRLF/LF, non-canonical entries, appended sources).
 *  C. run-wave-v2.mjs end to end on a TINY fixture project (--root <tmp>): lock exclusivity, stale lock, register-after-verify,
 *     rollback on a failing stage, dry-run isolation, rejection handling, exit-code classes. The shard builder, linter,
 *     validator, index and dups tools are small fake scripts; the real corpus is never read.
 * Every scenario runs the CLIs as child processes, exactly as an operator would.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn, spawnSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const WIRING = path.join(ROOT, 'scripts', 'data-pull', 'wiring');
const GEN = path.join(WIRING, 'gen-registry.mjs');
const RUNNER = path.join(WIRING, 'run-wave-v2.mjs');
const MANIFEST_LIB = path.join(WIRING, 'lib', 'manifest.mjs');
const LIVE_REGISTRY = path.join(ROOT, 'lib', 'data-registry.ts');
const LIVE_RESULTS = path.join(ROOT, 'components', 'results-client.tsx');

jest.setTimeout(240_000);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nea-r2-test-'));
afterAll(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const node = (args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) =>
  spawnSync(process.execPath, args, { encoding: 'utf8', cwd: opts.cwd ?? ROOT, env: { ...process.env, ...opts.env }, maxBuffer: 1 << 26 });
/** Evaluate an ESM snippet that imports manifest.mjs as `M` and prints one JSON value. */
const esm = (body: string) => {
  const url = 'file:///' + MANIFEST_LIB.replace(/\\/g, '/');
  const r = node(['--input-type=module', '-e', `import * as M from '${url}'; const out = await (async () => { ${body} })(); console.log(JSON.stringify(out));`]);
  if (r.status !== 0) throw new Error(`snippet failed: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop()!);
};

// ===================================================================================================== A. round trip on today's files
describe('A. manifest round trip on the current registry and ALL_DATA_FILES', () => {
  const dir = path.join(TMP, 'rt');
  const regCopy = path.join(dir, 'registry.ts');
  const resCopy = path.join(dir, 'results.tsx');
  let seedOut: string;
  beforeAll(() => {
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(LIVE_REGISTRY, regCopy); // snapshot: other sessions may append to the live file while this test runs
    fs.copyFileSync(LIVE_RESULTS, resCopy);
    const r = node([GEN, '--seed', '--registry', regCopy, '--results', resCopy, '--out-dir', path.join(dir, 'seed')]);
    expect(r.status).toBe(0);
    seedOut = r.stdout;
    const g = node([GEN, '--manifest', path.join(dir, 'seed', 'sources.json'), '--out-dir', path.join(dir, 'gen')]);
    expect(g.status).toBe(0);
  });

  it('seeds one manifest entry per url in the registry and per url in ALL_DATA_FILES', () => {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'seed', 'sources.json'), 'utf8'));
    const regUrls = [...fs.readFileSync(regCopy, 'utf8').matchAll(/^\s*\{ url:\s*'\/data\/([^']+)'/gm)].map((x) => x[1]);
    expect(m.sources.filter((s: any) => s.wiring === 'registry').map((s: any) => s.file)).toEqual(regUrls);
    const txt = fs.readFileSync(resCopy, 'utf8');
    const block = txt.slice(txt.indexOf('const ALL_DATA_FILES: FileEntry[] = ['));
    const legUrls = [...block.slice(0, block.indexOf('\n];')).matchAll(/url:\s*'\/data\/([^']+)'/g)].map((x) => x[1]);
    expect(m.sources.filter((s: any) => s.wiring === 'legacy').map((s: any) => s.file)).toEqual(legUrls);
    expect(seedOut).toMatch(/seeded \d+ sources/);
  });

  it('regenerates lib/data-registry.ts BYTE-IDENTICAL (including its mixed CRLF/LF line endings)', () => {
    const cur = fs.readFileSync(regCopy);
    const gen = fs.readFileSync(path.join(dir, 'gen', 'data-registry.ts'));
    expect(gen.length).toBe(cur.length);
    expect(sha(gen)).toBe(sha(cur));
    expect(cur.includes(Buffer.from('\r\n'))).toBe(true); // the file really is mixed; the proof is not vacuous
    expect(cur.includes(Buffer.from('];\n')) || cur.includes(Buffer.from('];\r\n'))).toBe(true);
  });

  it('regenerates the ALL_DATA_FILES block byte-identical, and splicing it back reproduces results-client.tsx', () => {
    const txt = fs.readFileSync(resCopy, 'utf8');
    const lines = txt.split('\n');
    const s = lines.findIndex((l) => l.startsWith('const ALL_DATA_FILES: FileEntry[] = ['));
    const e = lines.findIndex((l, i) => i > s && /^\];/.test(l));
    const current = lines.slice(s, e + 1).join('\n');
    const gen = fs.readFileSync(path.join(dir, 'gen', 'ALL_DATA_FILES.block.tsx'), 'utf8');
    expect(gen).toBe(current + '\n');
    const spliced = esm(`const fs = await import('node:fs'); const m = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir, 'seed', 'sources.json'))}, 'utf8')); const t = fs.readFileSync(${JSON.stringify(resCopy)}, 'utf8'); return M.spliceLegacyBlock(t, M.generateLegacyBlock(m)) === t;`);
    expect(spliced).toBe(true);
  });

  it('--check reports identical, and reports a difference when the manifest changes a field', () => {
    const ok = node([GEN, '--check', '--manifest', path.join(dir, 'seed', 'sources.json'), '--registry', regCopy, '--results', resCopy]);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/CHECK OK/);
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'seed', 'sources.json'), 'utf8'));
    m.sources.find((s: any) => s.wiring === 'registry').domain = 'changed_domain';
    fs.writeFileSync(path.join(dir, 'changed.json'), JSON.stringify(m));
    const bad = node([GEN, '--check', '--manifest', path.join(dir, 'changed.json'), '--registry', regCopy, '--results', resCopy]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/registry differs/);
  });

  it('the only non-byte difference allowed is the line terminator, and only when --eol lf|crlf is requested explicitly', () => {
    const cur = fs.readFileSync(regCopy, 'utf8');
    const out = path.join(dir, 'gen-lf');
    expect(node([GEN, '--manifest', path.join(dir, 'seed', 'sources.json'), '--out-dir', out, '--eol', 'lf']).status).toBe(0);
    const lf = fs.readFileSync(path.join(out, 'data-registry.ts'), 'utf8');
    expect(lf).toBe(cur.replace(/\r\n/g, '\n'));
  });

  it('the manifest file itself is stable: reading and re-serialising it changes nothing', () => {
    const p = path.join(dir, 'seed', 'sources.json');
    const same = esm(`const t = (await import('node:fs')).readFileSync(${JSON.stringify(p)}, 'utf8'); return M.serializeManifest(M.readManifest(${JSON.stringify(p)})) === t;`);
    expect(same).toBe(true);
  });
});

// ===================================================================================================== B. parser / generator units
describe('B. parser and generator on synthetic text', () => {
  const ENTRY = (f: string, extra = '') => `  { url: '/data/${f}', domain: 'housing', shard: true, geoLevels: ['county'], provenance: { source: 'S', vintage: '2023', manifest: 'm.json' } },${extra}`;
  const REG = (lines: string[], eols: string[]) => {
    const all = ['/** hdr */', 'export const ADDITIONAL_DATA_FILES: DataFileEntry[] = [', ...lines, '];'];
    return all.map((l, i) => l + (eols[i] ?? '\n')).join('');
  };
  const RES = "const a = 1;\nconst ALL_DATA_FILES: FileEntry[] = [\n  { url: '/data/geo_indicators_health.json', domain: 'health' },\n  {\n    url: '/data/x_multi.json',\n    domain: 'zcta', // {\n    excludeRow: (r: any) => r.a === '}' },\n  ...ADDITIONAL_DATA_FILES,\n];\nexport {};\n";

  it('round-trips mixed CRLF/LF, comments and blank lines', () => {
    const text = REG(['  // 2026-01-01 wave "w0"', ENTRY('a.json'), '', ENTRY('b.json')], ['\r\n', '\n', '\r\n', '\n', '\r\n', '\n', '\r\n', '\n']);
    const r = esm(`const t = ${JSON.stringify(text)}; const p = M.parseRegistryText(t); const m = { schema: 1, sources: p.sources, layout: { registry: p.layout, legacy: { head: '', items: [], footer: '' } } }; return { same: M.generateRegistryText(m) === t, waves: p.sources.map((s) => s.addedInWave) };`);
    expect(r.same).toBe(true);
    expect(r.waves).toEqual(['w0', 'w0']);
  });

  it('refuses an entry it cannot reproduce exactly (key order, extra key, double spaces)', () => {
    const bad = [
      "  { domain: 'housing', url: '/data/a.json', shard: true },",
      "  { url: '/data/a.json', domain: 'housing', shard: true, extra: 'x' },",
      "  { url: '/data/a.json',  domain: 'housing', shard: true },",
    ];
    for (const b of bad) {
      const r = esm(`try { M.parseRegistryText(${JSON.stringify(REG([b], []))}); return 'parsed'; } catch (e) { return e.message; }`);
      expect(r).not.toBe('parsed');
    }
  });

  it('brace scan survives braces inside strings and comments; extracts url/domain when `{` stands alone', () => {
    const r = esm(`const p = M.parseLegacyBlock(${JSON.stringify(RES)}); return p.sources.map((s) => [s.file, s.domain, s.legacy?.excludeRow ?? null]);`);
    expect(r).toEqual([['geo_indicators_health.json', 'health', false], ['x_multi.json', 'zcta', true]]);
  });

  it('a source appended by a wave is emitted under its wave comment and every old byte stays where it was', () => {
    const text = REG(['  // 2026-01-01 wave "w0"', ENTRY('a.json')], ['\r\n', '\n', '\r\n', '\n', '\r\n', '\n']);
    const r = esm(`const t = ${JSON.stringify(text)}; const p = M.parseRegistryText(t);
      let m = { schema: 1, sources: p.sources, layout: { registry: p.layout, legacy: { head: '', items: [], footer: '' } } };
      m = M.addRegistrySources(m, [{ file: 'c.json', domain: 'housing', geoLevels: ['zcta'], provenance: { source: 'S', vintage: '2024', manifest: 'm.json' } }], { wave: 'w1', date: '2026-02-02' });
      const g = M.generateRegistryText(m); return { g, errs: M.validateManifest(m) };`);
    expect(r.errs).toEqual([]);
    const prefix = text.slice(0, text.indexOf('];'));
    expect(r.g.startsWith(prefix)).toBe(true);
    expect(r.g).toContain('  // 2026-02-02 wave "w1"');
    expect(r.g).toContain("{ url: '/data/c.json', domain: 'housing', shard: true, geoLevels: ['zcta']");
    expect(r.g.endsWith('];\n') || r.g.endsWith('];\r\n')).toBe(true);
  });

  it('validateManifest rejects duplicates, unknown geo levels and legacy shard flags', () => {
    const errs = esm(`const s = (o) => ({ wiring: 'registry', domain: 'd', shard: true, geoLevels: ['county'], provenance: { source: 's', vintage: '', manifest: 'm' }, ...o });
      return M.validateManifest({ schema: 1, layout: { registry: {}, legacy: {} }, sources: [s({ file: 'a.json' }), s({ file: 'a.json' }), s({ file: 'b.json', geoLevels: ['galaxy'] }), { ...s({ file: 'c.json' }), wiring: 'legacy' }] });`);
    expect(errs.join('|')).toMatch(/duplicate file/);
    expect(errs.join('|')).toMatch(/geoLevels/);
    expect(errs.join('|')).toMatch(/legacy entries are never sharded/);
  });
});

// ===================================================================================================== C. the wave runner on a fixture project
const FAKE_BUILDER = `
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const a = process.argv.slice(2); const get = (n) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : null; };
const ctl = process.env.FAKE_CONTROL ? JSON.parse(fs.readFileSync(process.env.FAKE_CONTROL, 'utf8')) : {};
const data = get('data-dir'); const out = get('out'); const reg = get('registry'); const root = path.resolve(data, '..', '..');
const publish = a.includes('--publish'); const dry = a.includes('--dry-run');
const mode = publish ? (reg.includes(path.sep + 'pre' + path.sep) ? 'republish' : 'publish') : dry ? 'plan' : 'build';
const sources = [...fs.readFileSync(reg, 'utf8').matchAll(/url:\\s*'\\/data\\/([^']+)'[^\\n]*shard:\\s*true/g)].map((m) => m[1]).sort();
const live = fs.readFileSync(path.join(root, 'lib', 'data-registry.ts'), 'utf8');
const call = { mode, sources: sources.length, liveRegistryHasNew: live.includes('NEWMARK'), liveRegistryUrls: (live.match(/url:/g) || []).length, regPath: reg.replace(/\\\\/g, '/'), wavePid: get('wave-pid') };
if (ctl.callsLog) fs.appendFileSync(ctl.callsLog, JSON.stringify(call) + '\\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = (code, res) => { console.log('RESULT ' + JSON.stringify(res)); process.exit(code); };
const exitFor = ctl[mode]?.exit; if (exitFor) { console.error('fake builder forced exit ' + exitFor); done(exitFor, { ok: false, exit: exitFor }); }
if (mode === 'build' && ctl.delayMs) await sleep(ctl.delayMs);
if (dry) done(0, { ok: true, exit: 0, runId: 'plan', rowsIn: sources.length * 2, rowsSharded: sources.length * 2, rowsSkipped: 0 });
const build = () => {
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'county'), { recursive: true });
  fs.writeFileSync(path.join(out, 'county', '31055.json'), '{}');
  const hashes = {}; for (const f of sources) hashes[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(data, f))).digest('hex');
  const runId = 'r-' + crypto.randomBytes(3).toString('hex');
  const idx = { generatedAt: new Date().toISOString(), sources: ctl.verifyCorrupt ? sources.slice(1) : sources, sourceHashes: hashes, levels: { county: { '31055': { rows: sources.length * 2, sum: 0, supp: 0 } } }, codecHash: 'cafe', runId };
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(idx));
  if (ctl.touchSource) fs.appendFileSync(path.join(data, ctl.touchSource), ' ');
  return { ok: true, exit: 0, runId, rowsIn: sources.length * 2, rowsSharded: sources.length * 2, rowsSkipped: 0, published: false };
};
if (mode === 'build') done(0, build());
const res = fs.existsSync(path.join(out, 'index.json')) ? { ok: true, exit: 0, runId: JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')).runId } : build();
const live2 = path.join(data, 'geo_shards'); fs.rmSync(live2, { recursive: true, force: true }); fs.renameSync(out, live2);
done(0, { ...res, published: true });
`;
const FAKE_LINT = `if (process.argv[2].includes('badlint')) { console.log('lint: forbidden thing'); process.exit(1); }`;
const FAKE_VALIDATE = `const f = process.argv.slice(2).filter((x) => x.startsWith('public')); if (f.some((x) => x.includes('badval'))) { console.log('VIOLATION: bad rows'); process.exit(1); }`;
const FAKE_GEN = `import fs from 'node:fs'; const re = new RegExp(process.argv[2]); const m = process.argv[3];
for (const f of fs.readdirSync('public/data').filter((x) => re.test(x)).sort()) { const d = f.match(/^geo_indicators_([a-z]+)_/)[1];
  console.log("  { url: '/data/" + f + "', domain: '" + d + "', shard: true, geoLevels: ['county'], provenance: { source: 'Census API / HUD (see manifest)', vintage: '2024', manifest: '" + m + "' } }," + (f.includes('new1') ? '' : '')); }`;
const FAKE_INDEX = `import fs from 'node:fs'; const ctl = process.env.FAKE_CONTROL ? JSON.parse(fs.readFileSync(process.env.FAKE_CONTROL, 'utf8')) : {};
const live = fs.readFileSync('lib/data-registry.ts', 'utf8');
if (ctl.callsLog) fs.appendFileSync(ctl.callsLog, JSON.stringify({ mode: 'index', registryHasNew: live.includes('NEWMARK') || /geo_indicators_housing_new/.test(live) }) + '\\n');
if (ctl.index?.exit) { console.error('index failed'); process.exit(ctl.index.exit); }
fs.writeFileSync('public/data/results_file_geo_index.json', JSON.stringify({ urls: (live.match(/url:/g) || []).length })); console.log('indexed');`;
const FAKE_DUPS = `import fs from 'node:fs'; const ctl = process.env.FAKE_CONTROL ? JSON.parse(fs.readFileSync(process.env.FAKE_CONTROL, 'utf8')) : {};
if (ctl.dups?.exit) { console.error(ctl.dups.message ?? 'dups failed'); process.exit(ctl.dups.exit); } console.log('OK: no new duplicate-fact clusters');`;

type Run = { code: number | null; stdout: string; stderr: string; log: any[]; root: string; calls: any[] };
const EN = (f: string) => `  { url: '/data/${f}', domain: 'housing', shard: true, geoLevels: ['county'], provenance: { source: 'Census API / HUD (see manifest)', vintage: '2023', manifest: 'scripts/data-pull/manifests/fix.json' } },`;
const FIX_REG = ['/** fixture */', 'export const ADDITIONAL_DATA_FILES: DataFileEntry[] = [', '  // 2026-01-01 wave "w0"', EN('geo_indicators_housing_a.json'), EN('geo_indicators_housing_b.json'), '];'];
const FIX_RES = "import x from 'y';\nconst ALL_DATA_FILES: FileEntry[] = [\n  { url: '/data/geo_indicators_health.json', domain: 'health' },\n  ...ADDITIONAL_DATA_FILES,\n];\nexport {};\n";
const toolsDir = path.join(TMP, 'tools');
let n = 0;

function makeProject(extraFiles: string[] = []) {
  const root = path.join(TMP, `proj${++n}`);
  fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(root, 'components'), { recursive: true });
  fs.mkdirSync(path.join(root, 'public', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts', 'data-pull', 'reports'), { recursive: true });
  // mixed line endings on purpose
  fs.writeFileSync(path.join(root, 'lib', 'data-registry.ts'), FIX_REG.map((l, i) => l + (i % 2 ? '\r\n' : '\n')).join(''));
  fs.writeFileSync(path.join(root, 'components', 'results-client.tsx'), FIX_RES);
  for (const f of ['geo_indicators_housing_a.json', 'geo_indicators_housing_b.json', ...extraFiles]) fs.writeFileSync(path.join(root, 'public', 'data', f), '[{"v":1}]\n');
  fs.writeFileSync(path.join(root, 'ctl.json'), JSON.stringify({ callsLog: path.join(root, 'calls.log') }));
  return root;
}
const setCtl = (root: string, o: Record<string, any>) => fs.writeFileSync(path.join(root, 'ctl.json'), JSON.stringify({ callsLog: path.join(root, 'calls.log'), ...o }));
const T = (name: string) => ['--tool', `${name}=${path.join(toolsDir, name + '.mjs')}`];
const toolArgs = [...T('lint'), ...T('validate'), ...T('genEntries'), ...T('builder'), ...T('index'), ...T('dups'), '--tool', 'preregister=skip'];

function parseLog(file: string) { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; }
function collect(root: string, r: { status: number | null; stdout: string; stderr: string }, logFile?: string): Run {
  const calls = fs.existsSync(path.join(root, 'calls.log')) ? fs.readFileSync(path.join(root, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, root, calls, log: parseLog(logFile ?? path.join(root, 'scripts', 'data-pull', 'reports', 'wave-log.jsonl')) };
}
const baseArgs = (root: string) => [RUNNER, '--root', root, '--name', 'testwave', ...toolArgs];
function runner(root: string, extra: string[]): Run {
  const r = spawnSync(process.execPath, [...baseArgs(root), ...extra], { encoding: 'utf8', env: { ...process.env, FAKE_CONTROL: path.join(root, 'ctl.json') } });
  return collect(root, r);
}
function runnerAsync(root: string, extra: string[]): Promise<Run> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [...baseArgs(root), ...extra], { env: { ...process.env, FAKE_CONTROL: path.join(root, 'ctl.json') } });
    let so = ''; let se = '';
    c.stdout.on('data', (d) => (so += d)); c.stderr.on('data', (d) => (se += d));
    c.on('close', (code) => resolve(collect(root, { status: code, stdout: so, stderr: se })));
  });
}
const NEWFILE = 'geo_indicators_housing_new1.json';
const withNew = (root: string, ...more: string[]) => { for (const f of [NEWFILE, ...more]) fs.writeFileSync(path.join(root, 'public', 'data', f), '[{"v":2}]\n'); };
const ADD = ['--add', '^geo_indicators_housing_new', '--manifest', 'scripts/data-pull/manifests/fix.json'];
const regOf = (root: string) => fs.readFileSync(path.join(root, 'lib', 'data-registry.ts'));
const manifestPath = (root: string) => path.join(root, 'public', 'data', 'manifest', 'sources.json');
const steps = (r: Run) => r.log.filter((x) => x.step !== 'lineage').map((x) => `${x.step}:${x.status}`);
const lineage = (r: Run) => r.log.filter((x) => x.step === 'lineage').pop();
const deadPid = () => { const c = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }); return Number(c.stdout); };

describe('C. run-wave-v2.mjs on a fixture project', () => {
  beforeAll(() => {
    fs.mkdirSync(toolsDir, { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'builder.mjs'), FAKE_BUILDER);
    fs.writeFileSync(path.join(toolsDir, 'lint.mjs'), FAKE_LINT);
    fs.writeFileSync(path.join(toolsDir, 'validate.mjs'), FAKE_VALIDATE);
    fs.writeFileSync(path.join(toolsDir, 'genEntries.mjs'), FAKE_GEN);
    fs.writeFileSync(path.join(toolsDir, 'index.mjs'), FAKE_INDEX);
    fs.writeFileSync(path.join(toolsDir, 'dups.mjs'), FAKE_DUPS);
  });

  describe('modes', () => {
    it('DEFAULT is a dry run: the real registry, manifest, wave-log and shard folder are untouched; output lands in --out-dir', () => {
      const root = makeProject(); withNew(root);
      const before = regOf(root);
      const out = path.join(TMP, 'dry-out-1');
      const r = runner(root, [...ADD, '--out-dir', out]);
      expect(r.code).toBe(0);
      expect(regOf(root).equals(before)).toBe(true);
      expect(fs.existsSync(manifestPath(root))).toBe(false);
      expect(fs.existsSync(path.join(root, 'scripts', 'data-pull', 'reports', 'wave-log.jsonl'))).toBe(false);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards'))).toBe(false);
      const gen = fs.readFileSync(path.join(out, 'data-registry.ts'), 'utf8');
      expect(gen).toContain(`/data/${NEWFILE}`);
      expect(gen).toMatch(/wave "testwave"/);
      const m = JSON.parse(fs.readFileSync(path.join(out, 'sources.json'), 'utf8'));
      expect(m.sources.find((s: any) => s.file === NEWFILE)).toMatchObject({ wiring: 'registry', addedInWave: 'testwave', shard: true });
      expect(r.calls.map((c) => c.mode)).toEqual(['plan']); // plan only: the builder never built or published
      const lin = parseLog(path.join(out, 'wave-log.jsonl')).pop();
      expect(lin).toMatchObject({ step: 'lineage', status: 'OK', exit: 0, mode: 'dry-run', runner: 'v2' });
    });

    it('a dry run does not take or respect the real lock, and tells you who holds it', () => {
      const root = makeProject(); withNew(root);
      const holder = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)']);
      try {
        fs.writeFileSync(path.join(root, 'scripts', 'data-pull', '.wave.lock'), JSON.stringify({ pid: holder.pid, wave: 'someone-else', since: new Date().toISOString() }));
        const r = runner(root, [...ADD, '--out-dir', path.join(TMP, 'dry-out-2')]);
        expect(r.code).toBe(0);
        const lockRec = parseLog(path.join(TMP, 'dry-out-2', 'wave-log.jsonl')).find((x) => x.step === 'lock');
        expect(lockRec.detail.realLockHeldBy.pid).toBe(holder.pid);
      } finally { holder.kill(); }
    });

    it('--build runs the builder into the scratch dir (no publish) and still leaves the project alone', () => {
      const root = makeProject(); withNew(root);
      const out = path.join(TMP, 'dry-out-3');
      const r = runner(root, [...ADD, '--build', '--out-dir', out]);
      expect(r.code).toBe(0);
      expect(r.calls.map((c) => c.mode)).toEqual(['build']);
      expect(fs.existsSync(path.join(out, 'geo_shards.next', 'index.json'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards'))).toBe(false);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards.next'))).toBe(false);
      expect(JSON.parse(fs.readFileSync(path.join(out, 'sources.json'), 'utf8')).sources.find((s: any) => s.file === NEWFILE).sha256).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('register-after-verify ordering', () => {
    it('cutover: stages run lint, validate, build, verify, publish, REGISTER, index; the registry only gains the source at register', () => {
      const root = makeProject(); withNew(root);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(0);
      expect(steps(r)).toEqual(['lock:OK', 'load:OK', 'select:OK', 'lint:OK', 'validate:OK', 'stage:OK', 'preflight:OK', 'build:OK', 'verify:OK', 'publish:OK', 'register:OK', 'index:OK', 'dups:OK']);
      // the builder saw the OLD live registry at build AND at publish; the index tool already saw the new one
      expect(r.calls.map((c) => [c.mode, c.liveRegistryHasNew ?? c.registryHasNew])).toEqual([['build', false], ['publish', false], ['index', true]]);
      expect(r.calls[0].sources).toBe(3); // ...but it was handed the CANDIDATE registry (2 + the new source)
      expect(r.calls.every((c) => c.mode === 'index' || c.wavePid === String(r.log[0].detail.pid))).toBe(true);
      expect(regOf(root).toString()).toContain(NEWFILE);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards', 'index.json'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards.next'))).toBe(false);
      const m = JSON.parse(fs.readFileSync(manifestPath(root), 'utf8'));
      expect(m.sources.filter((s: any) => s.wiring === 'registry').length).toBe(3);
      expect(m.lastWave).toMatchObject({ wave: 'testwave', added: 1, codecHash: 'cafe' });
      expect(fs.existsSync(path.join(root, 'scripts', 'data-pull', '.wave.lock'))).toBe(false); // released
    });

    it('lineage record: one per run, compatible shape, per-stage timings, exit class, input/output manifest hashes', () => {
      const root = makeProject(); withNew(root);
      const r = runner(root, ['--cutover', ...ADD]);
      for (const rec of r.log) expect(rec).toEqual(expect.objectContaining({ ts: expect.any(String), wave: 'testwave', step: expect.any(String), status: expect.any(String), ms: expect.any(Number), detail: expect.any(Object), run_id: expect.any(String) }));
      expect(new Set(r.log.map((x) => x.run_id)).size).toBe(1);
      const lin = lineage(r);
      expect(r.log.filter((x) => x.step === 'lineage').length).toBe(1);
      expect(lin.status).toBe('OK');
      expect(lin.exit).toBe(0);
      expect(lin.detail.exitClass).toBe('OK');
      expect(lin.detail.stages.map((s: any) => s.step)).toEqual(['lock', 'load', 'select', 'lint', 'validate', 'stage', 'preflight', 'build', 'verify', 'publish', 'register', 'index', 'dups']);
      expect(lin.detail.stages.every((s: any) => typeof s.ms === 'number')).toBe(true);
      expect(lin.detail.input_manifest_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(lin.detail.output_manifest_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(lin.detail.input_manifest_sha256).not.toBe(lin.detail.output_manifest_sha256);
      expect(lin.detail.added).toEqual([NEWFILE]);
      expect(lin.detail.node).toBe(process.version);
    });

    it('verify failure (index lacks a manifest source): exit 10, NOTHING registered, no manifest file, no live shard swap', () => {
      const root = makeProject(); withNew(root); setCtl(root, { verifyCorrupt: true });
      const before = regOf(root);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(10);
      expect(steps(r)).toEqual(expect.arrayContaining(['build:OK', 'verify:FAIL']));
      expect(steps(r).some((s) => s.startsWith('register'))).toBe(false);
      expect(steps(r).some((s) => s.startsWith('publish'))).toBe(false);
      expect(regOf(root).equals(before)).toBe(true);
      expect(fs.existsSync(manifestPath(root))).toBe(false);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards'))).toBe(false);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards.next'))).toBe(false); // scratch build removed
      expect(lineage(r).detail.exitClass).toBe('DATA_REJECTED');
    });

    it('a source rewritten by another session during the build is caught at verify: exit 20, nothing registered', () => {
      const root = makeProject(); withNew(root); setCtl(root, { touchSource: 'geo_indicators_housing_a.json' });
      const before = regOf(root);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(20);
      expect(steps(r)).toContain('verify:FAIL');
      expect(regOf(root).equals(before)).toBe(true);
      expect(lineage(r).detail.exitClass).toBe('STALE');
    });
  });

  describe('rollback', () => {
    it('failure AFTER register (index tool fails): registry and manifest are restored, the pre-wave shard set is republished', () => {
      const root = makeProject(); withNew(root); setCtl(root, { index: { exit: 1 } });
      const before = regOf(root);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(30); // an unexplained tool exit is a tool failure, not a data verdict
      expect(steps(r)).toEqual(expect.arrayContaining(['register:OK', 'index:FAIL', 'rollback:OK']));
      expect(steps(r).indexOf('register:OK')).toBeLessThan(steps(r).indexOf('index:FAIL'));
      expect(regOf(root).equals(before)).toBe(true);
      expect(fs.existsSync(manifestPath(root))).toBe(false); // there was none before this wave
      const modes = r.calls.map((c) => c.mode);
      expect(modes).toEqual(['build', 'publish', 'index', 'republish']);
      const re = r.calls.find((c) => c.mode === 'republish');
      expect(re.sources).toBe(2); // the pre-wave set, from the backed-up registry
      expect(re.regPath).toMatch(/\/pre\/files\/lib\/data-registry\.ts$/);
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards.next'))).toBe(false);
      const lin = lineage(r);
      expect(lin.status).toBe('FAIL');
      expect(lin.detail.rolledBack).toBe(true);
    });

    it('with an existing manifest, rollback restores THAT manifest byte for byte (not a re-seed)', () => {
      const root = makeProject(); withNew(root);
      expect(runner(root, ['--cutover', ...ADD]).code).toBe(0); // wave 1 registers NEWFILE
      const regAfter1 = regOf(root); const man1 = fs.readFileSync(manifestPath(root));
      fs.writeFileSync(path.join(root, 'public', 'data', 'geo_indicators_housing_new2.json'), '[{"v":3}]\n');
      setCtl(root, { index: { exit: 1 } });
      const r = runner(root, ['--cutover', '--add', '^geo_indicators_housing_new2', '--manifest', 'scripts/data-pull/manifests/fix.json']);
      expect(r.code).toBe(30);
      expect(regOf(root).equals(regAfter1)).toBe(true);
      expect(fs.readFileSync(manifestPath(root)).equals(man1)).toBe(true);
      expect(JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'results_file_geo_index.json'), 'utf8')).urls).toBe(3); // index file restored too
    });

    it('failure in publish: the live registry/manifest were never written, scratch build removed, pre-wave shards republished', () => {
      const root = makeProject(); withNew(root); setCtl(root, { publish: { exit: 20 } });
      const before = regOf(root);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(20);
      expect(regOf(root).equals(before)).toBe(true);
      expect(fs.existsSync(manifestPath(root))).toBe(false);
      expect(steps(r)).not.toContain('register:OK');
      expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards.next'))).toBe(false);
    });

    it('--restore <run dir> puts a crashed run back (journal says registered, files differ)', () => {
      const root = makeProject(); withNew(root);
      const run = runner(root, ['--cutover', ...ADD]);
      expect(run.code).toBe(0);
      const runDir = path.join(root, 'scripts', 'data-pull', '.cache', 'wave-runs', run.log[0].run_id);
      const journal = JSON.parse(fs.readFileSync(path.join(runDir, 'pre', 'journal.json'), 'utf8'));
      expect(journal.state.registered).toBe(true);
      const r = node([RUNNER, '--root', root, '--restore', runDir, ...toolArgs], { env: { FAKE_CONTROL: path.join(root, 'ctl.json') } });
      expect(r.status).toBe(0);
      expect(regOf(root).toString()).not.toContain(NEWFILE);
      expect(fs.existsSync(manifestPath(root))).toBe(false);
    });
  });

  describe('lock', () => {
    it('two runners started together: exactly one wins, the other exits 40 and changes nothing (open wx)', async () => {
      const root = makeProject(); withNew(root); setCtl(root, { delayMs: 2500 });
      const [a, b] = await Promise.all([runnerAsync(root, ['--cutover', ...ADD, '--heartbeat-ms', '100']), runnerAsync(root, ['--cutover', ...ADD, '--heartbeat-ms', '100'])]);
      expect([a.code, b.code].sort()).toEqual([0, 40]);
      const loser = a.code === 40 ? a : b;
      expect(loser.stderr).toMatch(/another wave holds/);
      expect(regOf(root).toString().split(NEWFILE).length - 1).toBe(1); // registered exactly once
      expect(fs.readdirSync(path.join(root, 'scripts', 'data-pull')).filter((f) => f.includes('.wave.lock'))).toEqual([]);
    });

    it('a lock held by a live foreign pid (legacy run-wave format) makes --cutover refuse with exit 40 and leaves the lock alone', () => {
      const root = makeProject(); withNew(root);
      const holder = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)']);
      try {
        const lockFile = path.join(root, 'scripts', 'data-pull', '.wave.lock');
        const body = JSON.stringify({ pid: holder.pid, wave: 'legacy-wave', since: new Date().toISOString() });
        fs.writeFileSync(lockFile, body);
        const before = regOf(root);
        const r = runner(root, ['--cutover', ...ADD]);
        expect(r.code).toBe(40);
        expect(fs.readFileSync(lockFile, 'utf8')).toBe(body);
        expect(regOf(root).equals(before)).toBe(true);
        expect(r.calls).toEqual([]);
        expect(lineage(r).detail.exitClass).toBe('LOCK_HELD');
      } finally { holder.kill(); }
    });

    it('a stale lock (dead pid) is taken over, recorded in the lock stage, and the wave completes', () => {
      const root = makeProject(); withNew(root);
      const lockFile = path.join(root, 'scripts', 'data-pull', '.wave.lock');
      fs.writeFileSync(lockFile, JSON.stringify({ pid: deadPid(), wave: 'crashed', since: '2026-01-01T00:00:00Z' }));
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(0);
      const lockRec = r.log.find((x) => x.step === 'lock');
      expect(lockRec.detail.tookOverStale.previous.wave).toBe('crashed');
      expect(lockRec.detail.tookOverStale.why).toMatch(/dead/);
      expect(fs.existsSync(lockFile)).toBe(false);
      expect(fs.readdirSync(path.dirname(lockFile)).filter((f) => f.includes('.stale-'))).toEqual([]);
    });

    it('a live pid with an ancient heartbeat (recycled pid) is treated as stale; a fresh heartbeat is not', () => {
      const holder = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)']);
      try {
        const root = makeProject(); withNew(root);
        const lockFile = path.join(root, 'scripts', 'data-pull', '.wave.lock');
        fs.writeFileSync(lockFile, JSON.stringify({ pid: holder.pid, wave: 'old', run_id: 'x', since: '2026-01-01T00:00:00Z', heartbeat: '2026-01-01T00:00:00Z' }));
        const r = runner(root, ['--cutover', ...ADD, '--stale-ms', '1000']);
        expect(r.code).toBe(0);
        expect(r.log.find((x) => x.step === 'lock').detail.tookOverStale.why).toMatch(/heartbeat/);
        const root2 = makeProject(); withNew(root2);
        const lock2 = path.join(root2, 'scripts', 'data-pull', '.wave.lock');
        fs.writeFileSync(lock2, JSON.stringify({ pid: holder.pid, wave: 'busy', run_id: 'y', since: new Date().toISOString(), heartbeat: new Date().toISOString() }));
        expect(runner(root2, ['--cutover', ...ADD, '--stale-ms', '600000']).code).toBe(40);
      } finally { holder.kill(); }
    });
  });

  describe('intake rejection and exit classes', () => {
    it('one candidate fails lint: exit 10 (PARTIAL), the rejected file is not registered, the good one is', () => {
      const root = makeProject(); withNew(root, 'geo_indicators_housing_new_badlint.json');
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(10);
      expect(lineage(r).status).toBe('PARTIAL');
      expect(regOf(root).toString()).toContain(NEWFILE);
      expect(regOf(root).toString()).not.toContain('badlint');
      expect(lineage(r).detail.rejected).toEqual([{ file: 'geo_indicators_housing_new_badlint.json', step: 'lint' }]);
      expect(r.stdout).toMatch(/REJECTED/);
    });

    it('--on-reject abort: nothing is built, published or registered', () => {
      const root = makeProject(); withNew(root, 'geo_indicators_housing_new_badval.json');
      const before = regOf(root);
      const r = runner(root, ['--cutover', ...ADD, '--on-reject', 'abort']);
      expect(r.code).toBe(10);
      expect(r.calls).toEqual([]);
      expect(regOf(root).equals(before)).toBe(true);
      expect(fs.existsSync(manifestPath(root))).toBe(false);
    });

    it('a candidate with no provenance manifest is rejected at intake (no filename-regex fallback to justice.json)', () => {
      const root = makeProject(); withNew(root);
      const r = runner(root, ['--cutover', '--add', '^geo_indicators_housing_new']);
      expect(r.code).toBe(10);
      expect(lineage(r).detail.rejected[0]).toMatchObject({ step: 'intake' });
    });

    it.each([[10, 'DATA_REJECTED'], [20, 'STALE'], [30, 'CRASH'], [137, 'CRASH']])('builder exit %i is reported as class %s', (code, cls) => {
      const root = makeProject(); withNew(root); setCtl(root, { build: { exit: code } });
      const before = regOf(root);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(code === 137 ? 30 : code);
      expect(lineage(r).detail.exitClass).toBe(cls);
      expect(regOf(root).equals(before)).toBe(true);
    });

    it('a dups OOM is a tool failure (30) and does NOT roll back a verified wave; a dups data finding does not either unless asked', () => {
      const root = makeProject(); withNew(root); setCtl(root, { dups: { exit: 134, message: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory' } });
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(30);
      expect(regOf(root).toString()).toContain(NEWFILE);
      expect(steps(r)).not.toContain('rollback:OK');
      expect(lineage(r).detail.note).toMatch(/stays registered/);
      const root2 = makeProject(); withNew(root2); setCtl(root2, { dups: { exit: 1, message: 'NEW duplicate cluster' } });
      const r2 = runner(root2, ['--cutover', ...ADD, '--rollback-on-dups']);
      expect(r2.code).toBe(10);
      expect(regOf(root2).toString()).not.toContain(NEWFILE);
    });

    it('truncated source: exit 10 (old file) before any build', () => {
      const root = makeProject(); withNew(root);
      const p = path.join(root, 'public', 'data', 'geo_indicators_housing_a.json');
      fs.writeFileSync(p, '[{"v":1},'); const old = new Date(Date.now() - 3600_000); fs.utimesSync(p, old, old);
      const r = runner(root, ['--cutover', ...ADD]);
      expect(r.code).toBe(10);
      expect(r.calls).toEqual([]);
      expect(steps(r)).toContain('preflight:FAIL');
    });

    it('truncated source that is still being written (fresh mtime): exit 20, retry later', () => {
      const root = makeProject(); withNew(root);
      fs.writeFileSync(path.join(root, 'public', 'data', 'geo_indicators_housing_a.json'), '[{"v":1},');
      expect(runner(root, ['--cutover', ...ADD]).code).toBe(20);
    });

    it('a registry edited by hand (or by run-wave.mjs) after the manifest was written is refused (exit 10), and --reseed accepts it', () => {
      const root = makeProject(); withNew(root);
      expect(runner(root, ['--cutover', ...ADD]).code).toBe(0);
      fs.appendFileSync(path.join(root, 'lib', 'data-registry.ts'), '// hand edit\n');
      const r = runner(root, ['--cutover', '--name', 'next']);
      expect(r.code).toBe(10);
      expect(r.log.filter((x) => x.step === 'load').pop().detail.error).toMatch(/--reseed/); // the log is cumulative: the LAST load record is this run's
      const ok = runner(root, ['--cutover', '--name', 'next2', '--reseed']);
      expect(ok.code).toBe(0);
      expect(fs.readFileSync(path.join(root, 'lib', 'data-registry.ts'), 'utf8')).toContain('// hand edit'); // reseed keeps the hand edit in the footer
    });
  });
});

// ===================================================================================================== D. protected paths
describe('D. gen-registry.mjs never writes the two source-controlled files', () => {
  it('refuses an --out-dir that would overwrite lib/data-registry.ts or components/results-client.tsx (checked on a COPY of the tool tree, never the real one)', () => {
    const proj = path.join(TMP, 'guard');
    const wiring = path.join(proj, 'scripts', 'data-pull', 'wiring');
    fs.mkdirSync(path.join(wiring, 'lib'), { recursive: true });
    fs.mkdirSync(path.join(proj, 'lib'), { recursive: true });
    fs.mkdirSync(path.join(proj, 'components'), { recursive: true });
    fs.copyFileSync(GEN, path.join(wiring, 'gen-registry.mjs'));
    fs.copyFileSync(MANIFEST_LIB, path.join(wiring, 'lib', 'manifest.mjs'));
    const reg = path.join(proj, 'lib', 'data-registry.ts'); const res = path.join(proj, 'components', 'results-client.tsx');
    fs.writeFileSync(reg, FIX_REG.join('\n') + '\n'); fs.writeFileSync(res, FIX_RES);
    const copy = path.join(wiring, 'gen-registry.mjs');
    const seed = node([copy, '--seed', '--registry', reg, '--results', res, '--out-dir', path.join(proj, 'seed')]);
    expect(seed.status).toBe(0);
    const before = [sha(fs.readFileSync(reg)), sha(fs.readFileSync(res))];
    fs.writeFileSync(reg + '.keep', 'x');
    const r1 = node([copy, '--manifest', path.join(proj, 'seed', 'sources.json'), '--out-dir', path.join(proj, 'lib')]);
    expect(r1.status).toBe(30);
    expect(r1.stderr).toMatch(/never writes/);
    const r2 = node([copy, '--manifest', path.join(proj, 'seed', 'sources.json'), '--out-dir', path.join(proj, 'components')]);
    expect(r2.status).toBe(0); // data-registry.ts + ALL_DATA_FILES.block.tsx inside components/: neither is results-client.tsx
    expect([sha(fs.readFileSync(reg)), sha(fs.readFileSync(res))]).toEqual(before);
    expect(node([copy, '--seed', '--registry', reg, '--results', res, '--out-dir', path.join(proj, 'lib')]).status).toBe(0); // sources.json is not a protected name
  });
});
