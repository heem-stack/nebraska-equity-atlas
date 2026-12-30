/**
 * Wave 1A integration step (scripts/audits/source-verify): recovered origins (lib/recovered.mjs), per-backend sentinel lists (lib/compare.mjs),
 * the demographics baseTable pass-through (lib/adapters.mjs). Fixtures only: no shards, no network, no key. ES modules run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const u = (...p: string[]) => 'file:///' + path.join(ROOT, ...p).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as V from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'recovered.mjs'))};
import * as C from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'compare.mjs'))};
import * as A from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'adapters.mjs'))};
import * as Rec from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'recorder.mjs'))};
import * as R from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'recipe.mjs'))};
import * as K from ${JSON.stringify(u('scripts', 'data-pull', '_shared', 'recipe-core.mjs'))};
import fs from 'node:fs';`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('recovered origins: access class and legacy reclassification', () => {
  test('access class of recorded api_or_file texts', () => {
    const r = run(`const t = (s) => V.accessClass(s);
console.log(JSON.stringify({
  bulk: t('CRDC school-level public-use CSV (bulk files, no API); Nebraska schools'),
  agency: t('agency report or file (no API); staged in iter.duckdb'),
  roster: t('manual roster / web scrape (no API)'),
  download: t('staged download tables cx__dl_trackc_nea_*_nebraska_geos in pipeline/output/iter.duckdb (no API; the Atlas pages refuse automated fetch)'),
  acs: t('api.census.gov ACS 5-year, occupation by race tables'),
  cde: t('FBI Crime Data Explorer (API) / NIBRS files'),
  see: t('see source_system'), none: t(''), built: t('pipeline/output/tables/T10b_health_detail.csv (project-built table; its own upstream pulls are not recorded in the repo)'),
}))`);
    expect(r).toEqual({ bulk: 'bulk_file_not_api', agency: 'no_api', roster: 'no_api', download: 'bulk_file_not_api', acs: 'no_machine_spec', cde: 'backend_pending', see: null, none: null, built: null });
  });

  test('legacy series: a recovered tier gets its documented reason; unrecovered, project-built and unnamed-class stay legacy_no_lineage', () => {
    const r = run(`const mk = (id) => ({ id, verifiable: false, reason: 'legacy_no_lineage', rule: 'fallback:no_registry_source', note: 'generic', unclassified: true, origin: { backend: null, system: 'unknown', api: null } });
const entries = { a: mk('a'), b: mk('b'), c: mk('c'), d: mk('d'), e: { ...mk('e'), reason: 'bulk_file_not_api' } };
const rec = { legacy: [
  { series: 'a', tier: 'generator_found', source_system: 'U.S. Department of Energy LEAD', api_or_file: 'public CSV zip (bulk, no API)', vintage: '2022' },
  { series: 'b', tier: 'unrecovered', source_system: 'unknown (id name only)', api_or_file: 'not recorded' },
  { series: 'c', tier: 'partial_evidence', source_system: 'T10b', api_or_file: 'pipeline/output/tables/T10b.csv (project-built table; upstream not recorded)' },
  { series: 'd', tier: 'partial_evidence', source_system: 'Nebraska Crime Commission', api_or_file: 'agency report or file (no API); staged in iter.duckdb' },
  { series: 'e', tier: 'generator_found', source_system: 'x', api_or_file: 'bulk' },
  { series: 'zzz', tier: 'generator_found', source_system: 'x', api_or_file: 'bulk' } ] };
const s = V.applyRecovered(entries, rec);
console.log(JSON.stringify({ s, a: [entries.a.reason, entries.a.unclassified ?? null, entries.a.origin.system, entries.a.rule], b: [entries.b.reason, entries.b.unclassified], c: [entries.c.reason, !!entries.c.recovered], d: entries.d.reason, e: entries.e.reason }))`);
    expect(r.s).toEqual({ changed: 2, by_reason: { bulk_file_not_api: 1, no_api: 1 }, kept: 2 });
    expect(r.a).toEqual(['bulk_file_not_api', null, 'U.S. Department of Energy LEAD', 'recovered:generator_found']);
    expect(r.b).toEqual(['legacy_no_lineage', true]);
    expect(r.c).toEqual(['legacy_no_lineage', true]);   // evidence recorded, class not claimed
    expect(r.d).toBe('no_api');
    expect(r.e).toBe('bulk_file_not_api');             // an entry that is not a legacy fallback is never touched
  });

  test('cell reasons: origin_not_published and out_of_scope are remapped; add_rule stays a gap', () => {
    const r = run(`const rec = { scope_decisions: [
  { series: ['cbp_x'], levels: ['zcta'], years: [2010, 2011], decision: 'out_of_scope' },
  { series: ['dec_x'], levels: ['zcta'], years: [2010], decision: 'add_rule' } ],
  origin_not_published: [ { series: ['b14007'], levels: ['state', 'county'], years: [2010], decision: 'origin_not_published' }, { series: ['cbp_y'], levels: ['state'], years: [2010], decision: 'add_rule' } ] };
const f = V.cellReasonRemap(rec);
console.log(JSON.stringify({ oos: f('cbp_x', 'zcta', '2011'), notpub: f('b14007', 'county', 2010), wrongYear: f('b14007', 'county', 2012), wrongLevel: f('cbp_x', 'county', 2010), addRule: f('dec_x', 'zcta', 2010), addRule2: f('cbp_y', 'state', 2010), none: V.cellReasonRemap(null)('a', 'state', 2010) }))`);
    expect(r).toEqual({ oos: 'bulk_file_not_api', notpub: 'origin_not_published', wrongYear: null, wrongLevel: null, addRule: null, addRule2: null, none: null });
  });

  test('the recorder applies the remap only to no_origin_rule_for_cell', () => {
    const r = run(`const rec = new Rec.Recorder({});
rec.reasonRemap = V.cellReasonRemap({ scope_decisions: [{ series: ['s'], levels: ['state'], years: [2010], decision: 'origin_not_published' }] });
rec.unverifiableCell({ id: 's', level: 'state', year: '2010', served: { value: 1 }, reason: 'no_origin_rule_for_cell' });
rec.unverifiableCell({ id: 's', level: 'state', year: '2010', served: { value: 1 }, reason: 'cache_miss_offline' });
rec.unverifiableCell({ id: 's', level: 'state', year: '2011', served: { value: 1 }, reason: 'no_origin_rule_for_cell' });
console.log(JSON.stringify(Object.fromEntries(rec.unverifiable)))`);
    expect(r).toEqual({ 's|state|2010|origin_not_published': 1, 's|state|2010|cache_miss_offline': 1, 's|state|2011|no_origin_rule_for_cell': 1 });
  });

  test('the shipped recovered-origins.json registers without error and every remapped reason is a known reason', () => {
    const r = run(`const rec = V.loadRecovered(); const f = V.cellReasonRemap(rec);
const reasons = new Set(); for (const s of [...rec.scope_decisions, ...rec.origin_not_published]) for (const id of [].concat(s.series)) for (const l of s.levels) for (const y of s.years) { const x = f(id, l, y); if (x) reasons.add(x); }
console.log(JSON.stringify({ n: rec.legacy.length, reasons: [...reasons].sort(), known: [...reasons].every((x) => x in C.UNVERIFIABLE_REASONS) }))`);
    expect(r.n).toBe(127);
    expect(r.known).toBe(true);
    // Wave 1D turned the B14007 / B23025 origin_not_published decisions into add_rule once specWindows owned those vintages: only the out_of_scope bulk-file remap is certain to remain
    expect(r.reasons).toContain('bulk_file_not_api');
    expect(r.reasons.every((x: string) => ['bulk_file_not_api', 'origin_not_published'].includes(x))).toBe(true);
  });
});

describe('per-backend sentinel lists', () => {
  test('a large negative dollar value published exactly by the BEA origin is a MATCH under backend bea, a sentinel leak under the Census rule', () => {
    const r = run(`const cell = (backend, sv, ov) => C.compareCell({ served: { value: sv, decimals: 0 }, origin: { found: true, value: ov, directlyPublished: true }, backend });
console.log(JSON.stringify({ bea: cell('bea', -250000000, -250000000).status, acs: cell('acs', -250000000, -250000000).status, dflt: cell(undefined, -250000000, -250000000).status }))`);
    expect(r).toEqual({ bea: 'MATCH', acs: 'MISMATCH', dflt: 'MISMATCH' });
  });

  test('planted error: the exact Census code served as a number is still a MISMATCH under every backend, including bea', () => {
    const r = run(`const cell = (backend) => C.compareCell({ served: { value: -666666666, decimals: 0 }, origin: { found: true, value: 12, directlyPublished: true }, backend });
console.log(JSON.stringify(Object.fromEntries(['acs', 'censusds', 'decennial', 'qwi', 'business', 'urban', 'bea', 'unknown'].map((b) => [b, cell(b).sub]))))`);
    for (const v of Object.values(r)) expect(v).toBe('sentinel_served_as_value');
  });

  test('every backend of the default list is mapped: the Census API backends keep the Census rule, every other origin uses the exact codes only', () => {
    const r = run(`const reg = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backend-registry.mjs'))});
console.log(JSON.stringify({ rule: C.BACKEND_SENTINEL_RULE, all: reg.ALL_BACKEND_LIST }))`);
    for (const b of r.all) expect(['census', 'exact']).toContain(r.rule[b]);
    expect(Object.keys(r.rule).sort()).toEqual([...r.all].sort());
    const census = Object.keys(r.rule).filter((b) => r.rule[b] === 'census').sort();
    expect(census).toEqual(['abs', 'acs', 'business', 'censusds', 'cps', 'decennial', 'j2j', 'pep', 'qwi', 'sahie', 'urban']);
    expect(r.rule.bea).toBe('exact');
  });

  test('bea.mjs no longer carries its own sentinel workaround', () => {
    const t = fs.readFileSync(path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends', 'bea.mjs'), 'utf8');
    expect(t).not.toMatch(/bigNegative/);
    expect(t).toMatch(/backend: 'bea'/);
  });
});

describe('demographics adapter: baseTable becomes allTable', () => {
  test('the B12002 marital-status specs and their 1-year twins name B12001 as the all-race table', async () => {
    const r = run(`const specs = await A.loadDemographicsSpecs();
const pick = (id) => { const s = specs.find((x) => x.id === id); return s ? s.allTable ?? null : 'MISSING'; };
console.log(JSON.stringify({ never5: pick('acs5_b12002_never_married_rate'), never1: pick('acs1_b12002_never_married_rate'), pop15: pick('acs5_b12002_population_15plus'), plain: pick('acs5_b01003_population_total'), withBase: specs.filter((s) => s.allTable).length }))`);
    expect(r.never5).toBe('B12001');
    expect(r.never1).toBe('B12001');
    expect(r.pop15).toBe('B12001');
    expect(r.plain).toBeNull();
    expect(r.withBase).toBeGreaterThanOrEqual(8);
  });

  test('default backend list = the registry: the seven Wave 1 backends and every Wave 2 backend, each name once, equal to what the dispatchers export', () => {
    const t = fs.readFileSync(path.join(ROOT, 'scripts', 'audits', 'source-verify', 'run.mjs'), 'utf8');
    expect(t).toMatch(/import \{ ALL_BACKENDS \} from '\.\/lib\/backend-registry\.mjs'/);
    expect(t).toMatch(/list\(arg\('backend', ALL_BACKENDS\)\)/);
    const r = run(`const reg = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backend-registry.mjs'))});
const w1c = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backends', 'wave1c.mjs'))});
const w2a = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backends', 'wave2a.mjs'))});
const sm = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backends', 'small-common.mjs'))});
const w2b = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backends', 'wave2b-common.mjs'))});
const w3b = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backends', 'wave3b.mjs'))});
const w3a = await import(${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'backends', 'wave3a.mjs'))});
console.log(JSON.stringify({ all: reg.ALL_BACKEND_LIST, str: reg.ALL_BACKENDS, w1c: [...w1c.WAVE1C_BACKENDS], reg1c: [...reg.WAVE1C_NAMES], w2a: [...w2a.WAVE2A_BACKENDS], reg2a: [...reg.WAVE2A_NAMES], small: [...sm.SMALL_BACKENDS], reg2c: [...reg.WAVE2C_NAMES], w2b: [...w2b.W2B_BACKENDS], reg2b: [...reg.WAVE2B_NAMES], w3b: [...w3b.WAVE3B_BACKENDS], reg3b: [...reg.WAVE3B_NAMES], w3a: [...w3a.WAVE3A_BACKENDS], reg3a: [...reg.WAVE3A_NAMES] }))`);
    expect(r.all.length).toBe(new Set(r.all).size);
    expect(r.str.split(',')).toEqual(r.all);
    expect(r.w1c).toEqual(r.reg1c);
    expect(r.w2a).toEqual(r.reg2a);
    expect(r.w3b).toEqual(r.reg3b);
    expect(r.w3a).toEqual(r.reg3a);
    expect([...r.small].sort()).toEqual([...r.reg2c].sort());
    expect(r.w2b).toEqual(r.reg2b);
    expect(r.all.slice(0, 7)).toEqual(['acs', 'censusds', 'urban', 'bea', 'qwi', 'decennial', 'business']);
    expect(r.all.length).toBe(31 + r.w3b.length + r.w3a.length);   // 31 of Waves 1 and 2, plus the Wave 3B and Wave 3A backends
  });
});

describe('recipes of the other backends (BEA, Urban, Wave 1C): the manifest closes recipe_incomplete', () => {
  const manifestPath = JSON.stringify(path.join(ROOT, 'scripts', 'audits', 'source-verify', 'manifest', 'source-manifest.json'));

  test('every BEA, Urban and Wave 1C entry of the shipped manifest carries a valid, key-free recipe', () => {
    const r = run(`const M = JSON.parse(fs.readFileSync(${manifestPath}, 'utf8')).entries;
const by = {}; const bad = []; const cred = [];
for (const e of Object.values(M)) {
  const o = e.origin || {}; if (!(o.backend === 'bea' || o.backend === 'urban' || o.wave1c)) continue;
  const k = o.backend || o.wave1c; by[k] = (by[k] || 0) + 1;
  try { const rec = R.deriveRecipe(e); if (K.hasCredential(JSON.stringify(rec.request))) cred.push(e.id); } catch (err) { bad.push(e.id + ': ' + String(err.message).slice(0, 120)); }
}
console.log(JSON.stringify({ by, bad: bad.slice(0, 5), nbad: bad.length, cred }))`);
    expect(r.nbad).toBe(0);
    expect(r.cred).toEqual([]);
    expect(r.by.bea).toBeGreaterThan(700);
    expect(r.by.urban).toBeGreaterThan(70);
    expect(r.by.qwi).toBeGreaterThanOrEqual(26);   // the 26 registry series of qwi.mjs QWI_SERIES, plus the 6 legacy 2024 fold ids of Wave 3A once the manifest is regenerated (32); nea_economics_*_qwi are not owned by the backend
    expect(r.by.business).toBeGreaterThan(30);
    expect(r.by.decennial).toBeGreaterThanOrEqual(25);
  });

  test('the gate has no recipe_incomplete gap on the shipped manifest', () => {
    const r = run(`const M = JSON.parse(fs.readFileSync(${manifestPath}, 'utf8')).entries;
const c = R.classifyAll(Object.keys(M), M); console.log(JSON.stringify(c.counts.gap_by_reason))`);
    expect(r.recipe_incomplete).toBeUndefined();
  });

  test('planted error: a BEA recipe with the transform removed is a recipe_incomplete gap, not a pass', () => {
    const r = run(`const M = JSON.parse(fs.readFileSync(${manifestPath}, 'utf8')).entries;
const e = Object.values(M).find((x) => x.origin && x.origin.backend === 'bea'); const bad = JSON.parse(JSON.stringify(e)); delete bad.origin.recipe.transform;
console.log(JSON.stringify({ ok: R.classifySeries(e.id, e).status, bad: R.classifySeries(bad.id, bad).status, why: R.classifySeries(bad.id, bad).gap_reason }))`);
    expect(r).toEqual({ ok: 'recipe', bad: 'gap', why: 'recipe_incomplete' });
  });

  test('planted error: a credential parameter in a recipe request template is refused', () => {
    const r = run(`const M = JSON.parse(fs.readFileSync(${manifestPath}, 'utf8')).entries;
const e = Object.values(M).find((x) => x.origin && x.origin.backend === 'bea'); const bad = JSON.parse(JSON.stringify(e)); bad.origin.recipe.request.template += '&' + ['User', 'ID'].join('') + '=ABCDEF0123456789';
console.log(JSON.stringify({ status: R.classifySeries(bad.id, bad).status }))`);
    expect(r.status).toBe('gap');
  });
});

describe('Wave 2 integration: per-run mismatch file, claim overlaps, EPA rule', () => {
  const mk = () => fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sv-int-'));
  test('two recorders (two concurrent runs) write their own mismatch file; nothing is truncated or mixed', () => {
    const a = mk(); const b = mk();
    const r = run(`const fsx = fs;
const mm = (id) => ({ id, level: 'state', year: 2020, gid: '31', race: 'all', served: { value: 5 }, origin: { value: 6 }, res: { status: 'MISMATCH', sub: 'value_differs', absDiff: 1, relDiff: 0.1 }, request: 'r' });
const RA = new Rec.Recorder({ outDir: ${JSON.stringify(a)} }); const RB = new Rec.Recorder({ outDir: ${JSON.stringify(b)} });
RA.tag = 'one'; RB.tag = 'two';
RA.cell(mm('sA')); RB.cell(mm('sB')); RB.cell(mm('sB2')); RA.close(); RB.close();
const lines = (d) => fsx.readFileSync(d + '/mismatch-cells.jsonl', 'utf8').trim().split('\\n').map((l) => JSON.parse(l).id);
console.log(JSON.stringify({ a: lines(${JSON.stringify(a)}), b: lines(${JSON.stringify(b)}) }))`);
    expect(r.a).toEqual(['sA']);
    expect(r.b).toEqual(['sB', 'sB2']);
  });

  test('a recorder with no mismatch creates no file until asked; ensureMismatchFile makes an empty one', () => {
    const d = mk();
    const r = run(`const RA = new Rec.Recorder({ outDir: ${JSON.stringify(d)} });
const before = fs.existsSync(${JSON.stringify(d + '/mismatch-cells.jsonl')});
RA.tag = 'x'; RA.cell({ id: 's', level: 'state', year: 2020, gid: '31', race: 'all', served: { value: 5 }, origin: { value: 5 }, res: { status: 'MATCH', sub: 'exact' } }); RA.close();
const mid = fs.existsSync(${JSON.stringify(d + '/mismatch-cells.jsonl')});
RA.ensureMismatchFile();
console.log(JSON.stringify({ before, mid, after: fs.readFileSync(${JSON.stringify(d + '/mismatch-cells.jsonl')}, 'utf8') }))`);
    expect(r).toEqual({ before: false, mid: false, after: '' });
  });

  test('a series|level|year tallied by two backends is reported as an overlap with the rows of each; one backend is not', () => {
    const r = run(`const RA = new Rec.Recorder({});
const c = (id, y) => ({ id, level: 'county', year: y, gid: '31001', race: 'all', served: { value: 1 }, origin: { value: 1 }, res: { status: 'MATCH', sub: 'exact' } });
RA.tag = 'hud'; RA.cell(c('s1', 2020)); RA.cell(c('s1', 2020)); RA.cell(c('only', 2020));
RA.tag = 'misc'; RA.cell(c('s1', 2020)); RA.unverifiableCell({ id: 's1', level: 'county', year: 2021, served: { value: 1 }, reason: 'bulk_file_not_api' });
console.log(JSON.stringify(RA.toJSON().claimOverlaps))`);
    expect(r).toEqual([{ key: 's1|county|2020', by: { hud: 2, misc: 1 } }]);
  });

  test('rule:epa no longer claims Department / repayment series; the shipped manifest keeps them out of epa-open-data', () => {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'audits', 'source-verify', 'manifest', 'source-manifest.json'), 'utf8')).entries;
    const epa = Object.values(m).filter((e: any) => e.origin?.system === 'epa-open-data').map((e: any) => e.id);
    expect(epa.length).toBeGreaterThan(100);
    expect(epa.filter((id: string) => !/^nea_env_/.test(id))).toEqual([]);
    for (const id of ['dol_ui_initial_claims_annual', 'dol_ui_continued_weeks_claimed_annual']) expect(m[id].origin.system).toBe('dol-open-data');
    expect(m['nea_edu_scorecard_repayment_rate_3yr_pct'].origin.system).toBe('ed-college-scorecard');
    expect(m['nea_edu_scorecard_median_debt_female_usd'].origin.system).toBe('ed-college-scorecard');
    expect(m['justice.arrest_given_stop'].origin.system).not.toBe('epa-open-data');
  });
});
