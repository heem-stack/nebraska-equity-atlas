/**
 * Wave 1D: the trap that cost the shard layout on 2026-12-28 must not recur.
 *  - `npm run data:shards` must run the incremental builder (split state / county / place parts, carried fields), then the layout guard.
 *  - The legacy builder (build-geo-shards.mjs) must refuse to run as a program while a *-parts.json config sits beside it,
 *    unless --allow-unsplit is passed. (Importing it as a library, as verify-shards.mjs and others do, is unaffected.)
 * The refusal tests run in a throw-away tree (builder + results-path copied, parts config written there), never on the live tree.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..');
const LEGACY = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'build-geo-shards.mjs');
const RESULTS_PATH = path.join(ROOT, 'scripts', 'data-pull', 'lib', 'results-path.mjs');

function tree(withConfig: string | null): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-refuse-'));
  const put = (rel: string, from: string) => { const to = path.join(root, rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
  put('scripts/data-pull/wiring/build-geo-shards.mjs', LEGACY);
  put('scripts/data-pull/lib/results-path.mjs', RESULTS_PATH);
  fs.mkdirSync(path.join(root, 'public', 'data'), { recursive: true });
  if (withConfig) fs.writeFileSync(path.join(root, 'scripts/data-pull/wiring', withConfig), '{"v":1,"parts":[{"key":"economy","domains":["economics"]}]}');
  return root;
}
function runLegacy(root: string, extra: string[] = []) {
  return spawnSync(process.execPath, [path.join(root, 'scripts/data-pull/wiring/build-geo-shards.mjs'), '--files', '^geo_', ...extra], {
    encoding: 'utf8', env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, maxBuffer: 16 * 1024 * 1024,
  });
}

describe('wave1d: npm run data:shards cannot write the unsplit layout', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const roots: string[] = [];
  afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

  test('package.json data:shards runs the incremental builder with --publish, then the layout guard, and never the legacy builder', () => {
    const s: string = pkg.scripts['data:shards'];
    expect(s).toContain('build-geo-shards-incremental.mjs');
    expect(s).toContain('--publish');
    expect(s).toContain('shard-layout-guard.mjs');
    expect(s.replace('build-geo-shards-incremental.mjs', '')).not.toContain('build-geo-shards');
    expect(pkg.scripts['data:shard-guard']).toContain('shard-layout-guard.mjs');
  });

  test.each(['state-parts.json', 'county-parts.json', 'place-parts.json'])('the legacy builder refuses (exit 3) when %s exists beside it', (cfg) => {
    const root = tree(cfg); roots.push(root);
    const r = runLegacy(root);
    expect(r.status).toBe(3);
    expect(r.stderr).toContain('build-geo-shards-incremental.mjs');
    expect(r.stderr).toContain(cfg);
    expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards.build'))).toBe(false);
  });

  test('--allow-unsplit lifts the refusal (the run then fails later for lack of a codec in the throw-away tree, not with exit 3)', () => {
    const root = tree('state-parts.json'); roots.push(root);
    const r = runLegacy(root, ['--allow-unsplit']);
    expect(r.status).not.toBe(3);
    expect(r.stderr).not.toContain('refusing to run');
  });

  test('with no parts config the legacy builder does not refuse (the oracle use in geo-shard-incremental.test.ts keeps working)', () => {
    const root = tree(null); roots.push(root);
    const r = runLegacy(root);
    expect(r.status).not.toBe(3);
    expect(r.stderr).not.toContain('refusing to run');
  });

  test('the live wiring folder has parts configs, so a bare run of the legacy builder on the live tree would be refused', () => {
    const wiring = path.join(ROOT, 'scripts', 'data-pull', 'wiring');
    expect(['state-parts.json', 'county-parts.json', 'place-parts.json'].some((f) => fs.existsSync(path.join(wiring, f)))).toBe(true);
  });
});
