/**
 * Breadcrumb contract (scripts/data-pull/_shared/recipe-core.mjs, scripts/audits/source-verify/lib/recipe.mjs): recipe records, exemptions, the ratchet.
 * Fixtures only: no shards, no network, no key. The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const KQ = ['k', 'e', 'y'].join('');   // key-shaped strings are built at run time so no credential-shaped literal sits in the repo
const u = (...p: string[]) => 'file:///' + path.join(ROOT, ...p).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as K from ${JSON.stringify(u('scripts', 'data-pull', '_shared', 'recipe-core.mjs'))};
import * as R from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'recipe.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const ACS_ENTRY = {
  id: 'acs5_x_rate', domain: 'demographics', decimals: 1, kind: 'rate',
  origin: {
    backend: 'acs', system: 'census-acs', api: 'api.census.gov/data/<vintage>/acs/acs5', tables: ['B01001'], geo_levels: ['state', 'county'],
    vintage_rule: 'served year = ACS vintage', transform: ['share_pct = 100 * sum(num lines) / sum(den lines)'], generator: ['scripts/data-pull/demographics/specs/acs_specs.mjs'],
    specs: [{ id: 'acs5_x_rate', table: 'B01001', mode: 'iter', kind: 'rate', survey: 'acs5', num: [{ rx: '^Total\\|Male$' }], den: [{ rx: '^Total$' }], scale: 100 }],
  },
};
const entries = (extra: Record<string, unknown> = {}) => ({
  acs5_x_rate: ACS_ENTRY,
  bulk_a: { id: 'bulk_a', origin: { backend: null, system: 'ed-crdc' }, verifiable: false, reason: 'bulk_file_not_api', note: 'CRDC is published as bulk files only' },
  nodoc_a: { id: 'nodoc_a', origin: { backend: null, system: 'cdc-socrata' }, verifiable: false, reason: 'backend_pending', note: 'API obtainable, no backend yet' },
  derived_a: { id: 'derived_a', origin: { backend: null, system: 'project-derived' }, verifiable: false, reason: 'modeled_derived', note: 'composite computed by the project from other series' },
  ...extra,
});

describe('recipe core: ids, validation, credentials', () => {
  test('canonical JSON ignores key order and the recipe id ignores recipe_id itself', () => {
    const r = run(`console.log(JSON.stringify({ a: K.canonicalize({ b: 1, a: [2, { d: 1, c: 2 }] }), b: K.canonicalize({ a: [2, { c: 2, d: 1 }], b: 1 }), same: K.recipeId({ x: 1, y: 2 }) === K.recipeId({ y: 2, x: 1, recipe_id: 'old' }) }))`);
    expect(r.a).toBe(r.b);
    expect(r.same).toBe(true);
  });

  test('derived ACS recipe is valid and carries every contract field', () => {
    const r = run(`const rec = R.deriveRecipe(${JSON.stringify(ACS_ENTRY)}); console.log(JSON.stringify({ rec, errs: K.validateRecipe(rec) }))`);
    expect(r.errs).toEqual([]);
    expect(r.rec.recipe_id).toMatch(/^rcp_[0-9a-f]{16}$/);
    expect(r.rec.source.system).toBe('census-acs');
    expect(r.rec.transform.id).toBe('share_pct');
    expect(r.rec.request.template).not.toMatch(new RegExp(KQ + '=', 'i'));
    expect(r.rec.selection.specs[0].num).toEqual(['^Total\\|Male$']);
    expect(r.rec.rounding.decimals).toBe(1);
    expect(r.rec.precision.fields).toEqual(['moe']);
  });

  test('PLANTED: changing one numerator line changes the recipe id (a stale pull record is detectable)', () => {
    const r = run(`const a = R.deriveRecipe(${JSON.stringify(ACS_ENTRY)});
const e2 = JSON.parse(${JSON.stringify(JSON.stringify(ACS_ENTRY))}); e2.origin.specs[0].num = [{ rx: '^Total\\\\|Female$' }];
const b = R.deriveRecipe(e2); console.log(JSON.stringify({ same: a.recipe_id === b.recipe_id }))`);
    expect(r.same).toBe(false);
  });

  test('PLANTED: a recipe with a missing field, a credential in the template, or a hand-edited body is rejected', () => {
    const r = run(`const rec = R.deriveRecipe(${JSON.stringify(ACS_ENTRY)});
const noRound = { ...rec, rounding: {} }; delete noRound.recipe_id;
const leak = { ...rec, request: { ...rec.request, template: rec.request.template + '&${KQ}=ABCDEF123456' } };
const edited = { ...rec, transform: { ...rec.transform, formula: 'something else' } };
const badT = { ...rec, transform: { id: 'magic', formula: 'x' } }; delete badT.recipe_id;
console.log(JSON.stringify({ noRound: K.validateRecipe(noRound), leak: K.validateRecipe(leak), edited: K.validateRecipe(edited), badT: K.validateRecipe(badT) }))`);
    expect(r.noRound.join(' ')).toMatch(/rounding\.decimals missing/);
    expect(r.leak.join(' ')).toMatch(/credential parameter/);
    expect(r.edited.join(' ')).toMatch(/recipe_id does not match/);
    expect(r.badT.join(' ')).toMatch(/transform\.id magic/);
  });

  test('stripCredentials removes key, api_key, registrationkey and UserID values; defineRecipe throws on an invalid body', () => {
    const r = run(`let threw = false; try { K.defineRecipe({ series_id: 's' }); } catch { threw = true; }
console.log(JSON.stringify({ t: threw, a: K.stripCredentials('https://x/y?get=A&${KQ}=SECRETVALUE&for=state:31'), b: K.stripCredentials('https://x/y?api_${KQ}=S1&a=1&registration${KQ}=S2&UserID=S3'), has: K.hasCredential('https://x?${KQ}=Q'), none: K.hasCredential('https://x?get=NAME') }))`);
    expect(r.t).toBe(true);
    expect(r.a).toBe('https://x/y?get=A&for=state:31');
    expect(r.b).toBe('https://x/y?a=1');
    expect(r.a + r.b).not.toMatch(/SECRET|S1|S2|S3/);
    expect(r.has).toBe(true);
    expect(r.none).toBe(false);
  });
});

describe('classification: recipe, exemption, gap', () => {
  test('a backend series has a recipe; bulk / derived series are exempt with the contract enum; the rest are gaps', () => {
    const r = run(`const c = R.classifyAll(['acs5_x_rate', 'bulk_a', 'derived_a', 'nodoc_a', 'missing_b'], ${JSON.stringify(entries())});
console.log(JSON.stringify({ s: Object.fromEntries(Object.entries(c.by).map(([k, v]) => [k, v.status + ':' + (v.exemption?.reason || v.gap_reason || '')])), counts: c.counts }))`);
    expect(r.s).toEqual({ acs5_x_rate: 'recipe:', bulk_a: 'exempt:bulk_file_only', derived_a: 'exempt:modeled_derived', nodoc_a: 'gap:backend_pending', missing_b: 'gap:not_in_manifest' });
    expect(r.counts).toMatchObject({ served: 5, recipe: 1, exempt: 2, gap: 2 });
  });

  test('a reviewed explicit exemption closes a gap; an exemption with a reason outside the enum is itself a failure', () => {
    const ok = run(`const doc = { exemptions: [{ series: 'nodoc_a', reason: 'no_api', note: 'agency page, no machine interface', owner: 'owner', date: '2026-12-27' }] };
console.log(JSON.stringify({ c: R.classifySeries('nodoc_a', ${JSON.stringify(entries().nodoc_a)}, doc), errs: R.validateExemptions(doc) }))`);
    expect(ok.c.status).toBe('exempt');
    expect(ok.c.exemption.reason).toBe('no_api');
    expect(ok.errs).toEqual([]);
    const bad = run(`console.log(JSON.stringify(R.validateExemptions({ exemptions: [{ series: 'a', reason: 'too_hard', note: 'x', date: 'today' }] })))`);
    expect(bad.join(' ')).toMatch(/reason must be one of no_api, bulk_file_only, modeled_derived, source_not_published/);
    expect(bad.join(' ')).toMatch(/note of 10\+ characters/);
    expect(bad.join(' ')).toMatch(/owner required/);
    expect(bad.join(' ')).toMatch(/date YYYY-MM-DD/);
  });
});

describe('ratchet', () => {
  const served = ['acs5_x_rate', 'bulk_a', 'nodoc_a'];
  const baseline = { max_gaps: 1, gaps: { backend_pending: ['nodoc_a'] } };
  const ratchet = (servedIds: string[], base: unknown, ents: unknown = entries(), ex: unknown = null) =>
    run(`const r = R.checkRecipeRatchet({ servedIds: ${JSON.stringify(servedIds)}, entries: ${JSON.stringify(ents)}, baseline: ${JSON.stringify(base)}, exemptionsDoc: ${JSON.stringify(ex)} }); console.log(JSON.stringify({ ok: r.ok, failures: r.failures, warnings: r.warnings, counts: r.counts }))`);

  test('known gaps pass', () => {
    const r = ratchet(served, baseline);
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
  });

  test('PLANTED: a NEW served series with no recipe and no exemption fails the check', () => {
    const e = entries({ brand_new: { id: 'brand_new', origin: { backend: null, system: 'cdc-socrata' }, verifiable: false, reason: 'backend_pending', note: 'x' } });
    const r = ratchet([...served, 'brand_new'], baseline, e);
    expect(r.ok).toBe(false);
    expect(r.failures.join(' ')).toMatch(/brand_new/);
    expect(r.failures.join(' ')).toMatch(/known gaps grew: 1 -> 2/);
  });

  test('PLANTED: a served series missing from the manifest fails (not_in_manifest)', () => {
    const r = ratchet([...served, 'ghost_series'], baseline);
    expect(r.ok).toBe(false);
    expect(r.failures.join(' ')).toMatch(/ghost_series \(not_in_manifest\)/);
  });

  test('closing a gap passes and warns that the baseline can be tightened; a missing baseline fails', () => {
    const e = entries({ nodoc_a: { ...entries().nodoc_a, origin: { ...entries().nodoc_a.origin, backend: 'acs' } } });
    // nodoc_a gains an acs spec, so it has a recipe now
    e.nodoc_a.origin = { ...ACS_ENTRY.origin };
    const r = ratchet(served, baseline, e);
    expect(r.ok).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/1 known gaps are now closed/);
    expect(r.counts.gap).toBe(0);
    const none = ratchet(served, null);
    expect(none.ok).toBe(false);
    expect(none.failures.join(' ')).toMatch(/no recipe-baseline\.json/);
  });

  test('an invalid exemptions file fails the check even when every series is classified', () => {
    const r = ratchet(served, baseline, entries(), { exemptions: [{ series: 'nodoc_a', reason: 'nope', note: 'long enough note', owner: 'o', date: '2026-12-27' }] });
    expect(r.ok).toBe(false);
    expect(r.failures.join(' ')).toMatch(/exemptions\.json: exemptions\[0\]: reason must be one of/);
  });

  test('tighten removes closed gaps and refuses to add a new one', () => {
    const t = run(`const e = ${JSON.stringify(entries())}; e.nodoc_a = { ...e.nodoc_a, origin: ${JSON.stringify(ACS_ENTRY.origin)} };
const c = R.classifyAll(['acs5_x_rate', 'bulk_a', 'nodoc_a'], e);
const t = R.tightenBaseline({ baseline: ${JSON.stringify(baseline)}, by: c.by, counts: c.counts });
const e2 = ${JSON.stringify(entries({ fresh: { id: 'fresh', origin: { backend: null, system: 's' }, reason: 'backend_pending' } }))};
const c2 = R.classifyAll(['acs5_x_rate', 'nodoc_a', 'fresh'], e2);
const t2 = R.tightenBaseline({ baseline: ${JSON.stringify(baseline)}, by: c2.by, counts: c2.counts });
console.log(JSON.stringify({ removed: t.removed, max: t.baseline.max_gaps, gaps: t.baseline.gaps, refused: t.refused, refused2: t2.refused }))`);
    expect(t.removed).toEqual(['nodoc_a']);
    expect(t.max).toBe(0);
    expect(t.gaps).toEqual({});
    expect(t.refused).toEqual([]);
    expect(t.refused2).toEqual(['fresh']);
  });
});
