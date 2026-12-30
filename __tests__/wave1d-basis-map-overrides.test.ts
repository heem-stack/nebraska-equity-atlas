/**
 * Wave 1D item 2: the audit's precision-basis map must apply scripts/data-quality/registry-overrides.json precisionBasis.ids FIRST,
 * exactly as build-registry.mjs does (a hand decision wins over a provider manifest). Before the fix the stale manifest value
 * ('moe') won for the ACS controlled totals, so ~3,965 cells whose margin the Census does not publish (M = -555555555)
 * were counted as "declared precision missing" (a data fault) instead of "source publishes none".
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const MOD = 'file:///' + path.join(ROOT, 'scripts', 'audits', 'reliability', 'run-support.mjs').replace(/\\/g, '/');

function basisMap(layout: { manifests?: Record<string, object>; registry?: object; generated?: object; overrides?: object }): Record<string, string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w1d-basis-'));
  const w = (rel: string, obj: object) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); };
  for (const [name, m] of Object.entries(layout.manifests ?? {})) w(`scripts/data-pull/manifests/${name}_indicator_metadata.json`, m);
  if (layout.registry) w('public/data/indicator_registry.json', { indicators: layout.registry });
  if (layout.generated) w('scripts/audits/reliability/precision-basis.generated.json', layout.generated);
  if (layout.overrides) w('scripts/data-quality/registry-overrides.json', layout.overrides);
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import { loadBasisMap } from ${JSON.stringify(MOD)}; console.log(JSON.stringify(Object.fromEntries(loadBasisMap(${JSON.stringify(root)}))));`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('loadBasisMap precedence', () => {
  it('registry-overrides precisionBasis wins over a provider manifest, the registry and the generated file', () => {
    const m = basisMap({
      manifests: { demographics: { acs5_b03002_population: { precision_basis: 'moe' } } },
      registry: { acs5_b03002_population: { precision_basis: 'moe' } },
      generated: { acs5_b03002_population: 'moe' },
      overrides: { precisionBasis: { ids: { acs5_b03002_population: 'source_publishes_none' } } },
    });
    expect(m.acs5_b03002_population).toBe('source_publishes_none');
  });

  it('keeps the old order for ids with no override (manifest > registry > generated)', () => {
    const m = basisMap({
      manifests: { demographics: { a: { precision_basis: 'moe' } } },
      registry: { a: { precision_basis: 'se' }, b: { precision_basis: 'counts' } },
      generated: { a: 'counts', b: 'moe', c: 'exact_count' },
      overrides: { precisionBasis: { ids: { z: 'modeled' } } },
    });
    expect(m).toMatchObject({ a: 'moe', b: 'counts', c: 'exact_count', z: 'modeled' });
  });

  it('works without a registry-overrides file', () => {
    expect(basisMap({ generated: { a: 'moe' } }).a).toBe('moe');
  });
});

describe('item 2: ACS controlled totals carry an honest definition note in the registry', () => {
  const ids = [
    'acs5_b03002_population', 'acs1_b03002_population', 'acs5_b01003_population_total', 'acs1_b01003_population_total',
    'acs5_b12002_population_15plus', 'acs1_b12002_population_15plus', 'acs5_b01001_population_under5', 'acs1_b01001_population_under5',
    'acs5_b01001_population_female', 'acs5_b26001_group_quarters_population', 'acs1_b26001_group_quarters_population',
    'acs5_b26103_college_housing_rate', 'acs5_b26103_group_quarters_rate', 'acs5_c16001_population_5plus',
  ];
  const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^\uFEFF/, ''));

  it('registry-overrides declares source_publishes_none and a definitionAppend naming the -555555555 sentinel for each', () => {
    const o = read('scripts/data-quality/registry-overrides.json');
    for (const id of ids) {
      expect(o.precisionBasis.ids[id]).toBe('source_publishes_none');
      expect(o.definitionAppend.ids[id]).toMatch(/-555555555/);
      expect(o.definitionAppend.ids[id]).toMatch(/controlled/i);
    }
  });

  it('the generated registry carries the note and no longer claims margins are carried for them', () => {
    const r = read('public/data/indicator_registry.json').indicators;
    for (const id of ids) {
      expect(r[id].precision_basis).toBe('source_publishes_none');
      expect(r[id].definition).toMatch(/controlled/i);
    }
  });
});
