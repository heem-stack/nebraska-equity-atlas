/**
 * The home_stats generator (scripts/data-pull/wiring/build-home-stats.mjs) and lib/data-guards.ts indicatorCount/registryDomain must count
 * the same way on the real registry, and the committed home_stats.json must not be stale.
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';
import { indicatorCount, registryDomain, CANONICAL_DOMAINS } from '@/lib/data-guards';

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const SCRIPT = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'build-home-stats.mjs');
const rd = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

describe('home_stats generator rule equals lib/data-guards', () => {
  const registry = createRegistry(rd('indicator_registry.json') as IndicatorRegistry);
  const generated = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--print'], { encoding: 'utf8' }));

  test('totalIndicators equals indicatorCount(registry)', () => {
    expect(generated.totalIndicators).toBe(indicatorCount(registry));
  });

  test('per-domain counts equal the data-guards rule (not superseded, not hidden, canonical registry domain)', () => {
    const expected: Record<string, number> = {};
    for (const id of registry.ids()) {
      const m = registry.get(id);
      if (!m || m.supersededBy || m.hidden) continue;
      const d = registryDomain(registry, id) ?? 'unknown';
      expected[d] = (expected[d] ?? 0) + 1;
    }
    expect(expected.unknown).toBeUndefined();
    const got: Record<string, number> = Object.fromEntries(generated.domains.map((d: { domain: string; indicator_count: number }) => [d.domain, d.indicator_count]));
    for (const dom of CANONICAL_DOMAINS) expect(got[dom] ?? 0).toBe(expected[dom] ?? 0);
  });

  test('the committed home_stats.json is not stale (run build-home-stats.mjs)', () => {
    expect(() => execFileSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8', stdio: 'pipe' })).not.toThrow();
  });
});
