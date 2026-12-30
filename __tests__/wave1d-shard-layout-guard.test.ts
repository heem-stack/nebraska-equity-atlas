/**
 * Wave 1D shard layout guard. The 2026-12-28 apply chain ran the legacy builder (build-geo-shards.mjs), which writes unsplit
 * shards, over a tree that the incremental builder had split into state / county / place parts. verify-shards and data:validate
 * passed, shard-budget was not run. This guard fails on exactly that: a parts config without its published manifest, a
 * *-parts.json that exists at HEAD but not in the tree, a manifest that lists a part file that is missing, an index.json written
 * by the legacy builder next to parts configs, and any shard over the gzip budget.
 *
 * The CLI under test: scripts/data-quality/shard-layout-guard.mjs (child process, so the tests do not depend on ESM transforms).
 * Synthetic trees are built in a temp folder; the last test runs the guard on the live tree.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..');
const GUARD = path.join(ROOT, 'scripts', 'data-quality', 'shard-layout-guard.mjs');

type Result = { ok: boolean; problems: { code: string; detail: string }[]; checked: Record<string, unknown> };

function run(args: string[]): { status: number | null; json: Result; stderr: string } {
  const r = spawnSync(process.execPath, [GUARD, '--json', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: ROOT });
  let json: Result;
  try { json = JSON.parse(r.stdout); } catch { json = { ok: false, problems: [{ code: 'unparsable', detail: `${r.stdout}\n${r.stderr}`.slice(0, 500) }], checked: {} }; }
  return { status: r.status, json, stderr: r.stderr };
}

const w = (p: string, s: string | Buffer) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const codes = (j: Result) => j.problems.map((p) => p.code).sort();

/** a tree that the incremental builder would publish: state core + 1 part, county core + 1 part for one county, place core only */
function goodTree(tmp: string) {
  const root = path.join(tmp, 'geo_shards'); const wiring = path.join(tmp, 'wiring');
  w(path.join(root, 'index.json'), JSON.stringify({ runId: 'r1', partsLevels: ['state', 'county'], levels: {} }));
  w(path.join(root, 'state', '31.json'), '{"rows":[]}');
  w(path.join(root, 'state', '31.economy.json'), '{"rows":[]}');
  w(path.join(root, 'state-parts.json'), JSON.stringify({ v: 1, core: '31', parts: [{ key: 'economy', file: 'state/31.economy.json', domains: ['economics'] }] }));
  w(path.join(root, 'county', '31055.json'), '{"rows":[]}');
  w(path.join(root, 'county', '31055.economy.json'), '{"rows":[]}');
  w(path.join(root, 'county-parts.json'), JSON.stringify({ v: 1, level: 'county', parts: [{ key: 'economy', domains: ['economics'], ids: ['31055'] }] }));
  w(path.join(wiring, 'state-parts.json'), '{"v":1,"parts":[{"key":"economy","domains":["economics"]}]}');
  w(path.join(wiring, 'county-parts.json'), '{"v":1,"minGzKB":340,"parts":[{"key":"economy","domains":["economics"]}]}');
  return { root, wiring };
}

describe('wave1d shard layout guard', () => {
  let tmp: string;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shard-guard-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  test('a correctly split tree passes', () => {
    const { root, wiring } = goodTree(tmp);
    const r = run(['--root', root, '--wiring', wiring, '--no-git']);
    expect(r.json.problems).toEqual([]);
    expect(r.status).toBe(0);
  });

  test('legacy builder output (parts configs present, manifests and part files absent, no runId) fails', () => {
    const { root, wiring } = goodTree(tmp);
    for (const f of ['state-parts.json', 'county-parts.json', path.join('state', '31.economy.json'), path.join('county', '31055.economy.json')]) fs.rmSync(path.join(root, f));
    w(path.join(root, 'index.json'), JSON.stringify({ levels: {} }));
    const r = run(['--root', root, '--wiring', wiring, '--no-git']);
    expect(r.status).toBe(1);
    expect(codes(r.json)).toEqual(expect.arrayContaining(['legacy_index', 'parts_manifest_missing']));
  });

  test('a manifest that lists a part file that is not on disk fails', () => {
    const { root, wiring } = goodTree(tmp);
    fs.rmSync(path.join(root, 'county', '31055.economy.json'));
    const r = run(['--root', root, '--wiring', wiring, '--no-git']);
    expect(r.status).toBe(1);
    expect(codes(r.json)).toContain('part_file_missing');
    fs.rmSync(path.join(root, 'state', '31.economy.json'));
    expect(codes(run(['--root', root, '--wiring', wiring, '--no-git']).json).filter((c) => c === 'part_file_missing').length).toBe(2);
  });

  test('a *-parts.json listed at HEAD but missing from the tree fails', () => {
    const { root, wiring } = goodTree(tmp);
    const head = path.join(tmp, 'head.txt');
    w(head, ['public/data/geo_shards/state-parts.json', 'public/data/geo_shards/county-parts.json', 'public/data/geo_shards/place-parts.json', 'public/data/geo_shards/state/31.json'].join('\n'));
    fs.rmSync(path.join(wiring, 'county-parts.json')); // no config, so only the HEAD rule can see the loss
    fs.rmSync(path.join(root, 'county-parts.json'));
    const r = run(['--root', root, '--wiring', wiring, '--head-list', head]);
    expect(r.status).toBe(1);
    const missing = r.json.problems.filter((p) => p.code === 'head_parts_manifest_missing').map((p) => p.detail);
    expect(missing.join(' ')).toContain('county-parts.json');
    expect(missing.join(' ')).toContain('place-parts.json');
    expect(missing.join(' ')).not.toContain('state-parts.json');
  });

  test('a shard over the gzip budget fails and names the file; --limit-kb moves the line', () => {
    const { root, wiring } = goodTree(tmp);
    // incompressible content so the gz size is about the raw size
    const noise = randomBytes(300 * 1024);
    expect(zlib.gzipSync(noise).length).toBeGreaterThan(250 * 1024);
    w(path.join(root, 'county', '31109.json'), noise);
    const over = run(['--root', root, '--wiring', wiring, '--no-git', '--limit-kb', '200']);
    expect(over.status).toBe(1);
    expect(over.json.problems.some((p) => p.code === 'over_budget' && p.detail.includes('county/31109.json'))).toBe(true);
    const ok = run(['--root', root, '--wiring', wiring, '--no-git', '--limit-kb', '400']);
    expect(ok.json.problems).toEqual([]);
  });

  test('the live tree: parts layout intact, nothing over 400 KB gz, no part listed at HEAD is missing', () => {
    const r = run([]);
    expect(r.json.problems).toEqual([]);
    expect(r.status).toBe(0);
  }, 600_000);
});
