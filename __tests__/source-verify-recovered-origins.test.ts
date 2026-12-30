/**
 * Wave 1D: lineage and fix records for the source-of-origin verifier.
 *  - item 1: the 80 "mismatch" cells of acs1_b12002_{divorced,never_married,widowed}_rate and acs1_b12002_population_15plus are
 *    all-race ACS 1-year rows built from the published all-race base table B12001; the race tables B12002C/E/F/G are not published
 *    for these small areas, so the A..G sum does not exist. The served numbers equal B12001 exactly.
 *  - recovered-origins.json: structural rules every recovered origin must satisfy.
 * Fixtures are public Census numbers; no network, no key.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const MAN = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'manifest');
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

describe('item 1: acs1_b12002 all-race rows equal the published all-race base table B12001', () => {
  const evidence = readJson(path.join(MAN, 'evidence', 'b12002-allrace-b12001.json'));

  it('covers all 80 cells (4 series x 20 geography-years)', () => {
    expect(evidence.cells).toHaveLength(80);
  });

  it.each(evidence.cells.map((c: any) => [`${c.id} ${c.level} ${c.gid} ${c.year}`, c]))('%s', (_n: string, c: any) => {
    const b = evidence.b12001[`${c.level}|${c.gid}|${c.year}`];
    expect(b).toBeDefined();
    const total = b['001'];
    const pair: Record<string, [string, string]> = { divorced: ['010', '019'], never_married: ['003', '012'], widowed: ['009', '018'] };
    const key = /divorced|never_married|widowed/.exec(c.id)?.[0];
    const derived = key ? ((b[pair[key][0]] + b[pair[key][1]]) / total) * 100 : total;
    expect(Math.abs(derived - c.served)).toBeLessThanOrEqual(key ? 0.0051 : 0);
  });

  it('declares the B12001 all-race base table for the four series (spec override for the verifier)', () => {
    const ov = readJson(path.join(MAN, 'spec-overrides.json'));
    for (const id of ['acs1_b12002_divorced_rate', 'acs1_b12002_never_married_rate', 'acs1_b12002_widowed_rate', 'acs1_b12002_population_15plus']) {
      expect(ov.overrides[id]).toMatchObject({ allTable: 'B12001' });
    }
  });

  it('records why the race-table sum is not available', () => {
    const unpub = evidence.race_tables_unpublished;
    expect(Object.keys(unpub).length).toBeGreaterThan(0);
  });
});

describe('recovered-origins.json (Wave 1D item 3): structure and evidence', () => {
  const f = path.join(MAN, 'recovered-origins.json');
  const ro = fs.existsSync(f) ? readJson(f) : null;

  it('exists with the four sections', () => {
    expect(ro).not.toBeNull();
    for (const k of ['scope_decisions', 'origin_not_published', 'modeled_derived', 'legacy']) expect(Array.isArray(ro[k])).toBe(true);
  });

  it('covers every one of the 127 legacy series exactly once, each with a tier and (unless unrecovered) an evidence path that exists', () => {
    const ids = ro.legacy.map((x: any) => x.series);
    expect(ids).toHaveLength(127);
    expect(new Set(ids).size).toBe(127);
    for (const x of ro.legacy) {
      expect(['generator_found', 'family_documented', 'partial_evidence', 'unrecovered']).toContain(x.tier);
      expect(typeof x.source_system).toBe('string');
      if (x.tier === 'unrecovered') { expect(x.recommendation).toMatch(/flag|remove/i); continue; }
      expect(x.evidence_paths.length).toBeGreaterThan(0);
      for (const p of x.evidence_paths) { if (p.startsWith('sibling:')) { if (fs.existsSync(path.join(ROOT, '..'))) expect(fs.existsSync(path.join(ROOT, '..', p.slice(8)))).toBe(true); } else if (!p.startsWith('notes:') && !p.startsWith('transcript:')) expect(fs.existsSync(path.join(ROOT, p))).toBe(true); }
    }
  });

  it('every scope decision names a decision, a reason and API evidence or a repo path', () => {
    for (const d of [...ro.scope_decisions, ...ro.origin_not_published]) {
      expect(['add_rule', 'out_of_scope', 'origin_not_published', 'add_backend']).toContain(d.decision);
      expect(d.reason.length).toBeGreaterThan(20);
      expect(Array.isArray(d.series) && d.series.length > 0).toBe(true);
      expect(d.evidence).toBeDefined();
    }
  });

  it('writes down formula and inputs for the 7 modeled / derived series', () => {
    expect(ro.modeled_derived.map((m: any) => m.series).sort()).toEqual([
      'nea_business_revenue_per_firm_all', 'nea_env_nri_high_flood_risk_share_by_race', 'nea_env_nri_high_heat_risk_share_by_race', 'nea_env_nri_high_risk_share_by_race',
      'nea_env_nri_high_tornado_risk_share_by_race', 'nea_env_pm25_exposure_by_race', 'nea_env_pm25_top_quintile_tract_share_by_race']);
    for (const m of ro.modeled_derived) { expect(m.formula.length).toBeGreaterThan(20); expect(m.inputs.length).toBeGreaterThan(0); expect(fs.existsSync(path.join(ROOT, m.generator))).toBe(true); }
  });
});
