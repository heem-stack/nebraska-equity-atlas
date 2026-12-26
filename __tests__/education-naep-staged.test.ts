/**
 * NAEP (topic-education / naep) staged-data tests. Reads only the staged files under public/data and the provenance manifests: no network.
 * Guards the rules in scripts/data-pull/education/naep/build_naep.mjs: NAEP source suppression (isStatDisplayable 0, value 999, reporting
 * standards not met) is never published as a number, se/moe follow 1.96*se at level 0.95, units and races are canonical, achievement levels
 * partition the students, and anchor values verified against the live Data Service and the NCES State Snapshot PDFs on 2026-12-24 stay put.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
const read = (f: string, dir = DATA) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));

type Row = {
  indicator_id: string; indicator: string; geography_id: string; geography_level: string; race_group: string; raceth_label: string; year: number; period: string;
  value: number | null; unit: string; se: number | null; moe: number | null; moe_level: number | null; denominator: number | null; suppressed: boolean;
  suppression_reason?: string; quality_flag: string; sample: string; student_group?: string;
};
const geoFiles = fs.readdirSync(DATA).filter((f) => f.startsWith('geo_indicators_education_naep_'));
const entFiles = fs.readdirSync(path.join(DATA, 'education_entities')).filter((f) => f.startsWith('naep_'));
const geo: Row[] = geoFiles.flatMap((f) => read(f));
const ent: Row[] = entFiles.flatMap((f) => read(f, path.join(DATA, 'education_entities')));
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const find = (id: string, year: number, race: string, rows: Row[] = geo) => rows.find((r) => r.indicator_id === id && r.year === year && r.race_group === race && r.geography_id === '31');

describe('NAEP staged files: shape and suppression', () => {
  it('has staged geography and entity files', () => {
    expect(geoFiles.length).toBeGreaterThanOrEqual(3);
    expect(entFiles.length).toBeGreaterThanOrEqual(3);
    expect(geo.length).toBeGreaterThan(1000);
  });
  it('rows are Nebraska state rows with canonical races, units and period convention', () => {
    for (const r of geo) {
      expect(r.geography_id).toBe('31'); expect(r.geography_level).toBe('state');
      expect(CANON.has(r.race_group)).toBe(true);
      expect(['index', 'percent_0_100']).toContain(r.unit);
      expect(r.period).toBe(`${r.year - 1}-${String(r.year).slice(2)}`);
      expect(r.indicator_id).toMatch(/^nea_edu_naep_[a-z0-9_]+_g(4|8|12)_[a-z0-9_]+$/);
    }
  });
  it('suppressed rows have null value and a reason, published rows never carry the 999 sentinel', () => {
    for (const r of [...geo, ...ent]) {
      if (r.suppressed) { expect(r.value).toBeNull(); expect(typeof r.suppression_reason).toBe('string'); expect((r.suppression_reason as string).length).toBeGreaterThan(3); }
      else { expect(typeof r.value).toBe('number'); expect(r.value).not.toBe(999); }
    }
  });
  it('se and moe follow 1.96 x se at level 0.95 and the source flag is kept verbatim', () => {
    for (const r of [...geo, ...ent]) {
      if (/_(response_rate|excl_swd|excl_ell)$/.test(r.indicator_id)) { expect(r.quality_flag).toMatch(/reliability unknown/); continue; }
      expect(r.quality_flag).toMatch(/errorFlag=\d+/);
      if (r.se !== null && r.se !== undefined) { expect(r.moe_level).toBe(0.95); expect(Math.abs((r.moe as number) - 1.96 * r.se)).toBeLessThan(2e-4); }
    }
  });
  it('percent rows stay in 0-100 and scale scores in 0-500', () => {
    for (const r of geo) if (r.value !== null) { if (r.unit === 'percent_0_100') { expect(r.value).toBeGreaterThanOrEqual(0); expect(r.value).toBeLessThanOrEqual(100); } else { expect(r.value).toBeGreaterThan(0); expect(r.value).toBeLessThanOrEqual(500); } }
  });
  it('has no duplicate (id, year, race) key in the geography files', () => {
    const seen = new Set<string>();
    for (const r of geo) { const k = `${r.indicator_id}|${r.year}|${r.race_group}`; expect(seen.has(k)).toBe(false); seen.add(k); }
  });
  it('NAEP race rows with fewer than 62 students are published as suppressed, never as values', () => {
    for (const r of geo) if (r.denominator !== null && r.denominator !== undefined && r.value !== null && !/share_students|response_rate|excl_/.test(r.indicator_id)) expect(r.denominator).toBeGreaterThanOrEqual(62);
  });
});

describe('NAEP staged files: reconciliation and anchors', () => {
  it('Below Basic + At or above Basic = 100 wherever both are published', () => {
    let n = 0;
    for (const r of geo) {
      if (!r.indicator_id.endsWith('_pct_at_or_above_basic') || r.value === null) continue;
      const bb = find(r.indicator_id.replace('_pct_at_or_above_basic', '_pct_below_basic'), r.year, r.race_group);
      if (bb && bb.value !== null) { n++; expect(Math.abs(r.value + bb.value - 100)).toBeLessThan(0.001); }
    }
    expect(n).toBeGreaterThan(50);
  });
  it('anchors checked against the Data Service and the NCES 2024 grade 4 mathematics State Snapshot', () => {
    expect(find('nea_edu_naep_math_g4_score', 2024, 'all')!.value).toBeCloseTo(238.1959, 3);
    expect(find('nea_edu_naep_math_g4_score', 2024, 'white')!.value).toBeCloseTo(247.1546, 3);
    expect(find('nea_edu_naep_math_g4_score', 2024, 'black')!.value).toBeCloseTo(216.0118, 3);
    expect(Math.round(find('nea_edu_naep_math_g4_pct_at_or_above_proficient', 2024, 'all')!.value as number)).toBe(40);
    const asian = find('nea_edu_naep_math_g4_score', 2024, 'asian')!;
    expect(asian.value).toBeNull(); expect(asian.suppression_reason).toBe('reporting standards not met');
  });
  it('legacy education.naep_* 2024 values agree with the primary pull', () => {
    const legacy: Record<string, string> = { 'education.naep_grade4_math_race': 'nea_edu_naep_math_g4_score', 'education.naep_grade8_math_race': 'nea_edu_naep_math_g8_score', 'education.naep_grade4_reading_race': 'nea_edu_naep_reading_g4_score', 'education.naep_grade8_reading_race': 'nea_edu_naep_reading_g8_score' };
    const fold = read('geo_indicators_fold_education.json').filter((r: { indicator_id: string }) => legacy[r.indicator_id]);
    expect(fold.length).toBe(24);
    for (const l of fold) { const n = find(legacy[l.indicator_id], l.year, l.race_group); expect(n).toBeDefined(); expect(Math.abs((n!.value as number) - l.value)).toBeLessThan(1e-3); }
  });
  it('metadata covers every staged geography id with unit, direction and race basis', () => {
    const meta = read('education_naep_indicator_metadata.json', MAN);
    const ids = new Set(geo.map((r) => r.indicator_id));
    for (const id of ids) { expect(meta[id]).toBeDefined(); expect(meta[id].sub_topic).toBe('education_naep'); expect(meta[id].race_basis.length).toBeGreaterThan(20); expect(['higher_better', 'lower_better', 'neutral']).toContain(meta[id].direction); }
    const labels = Object.values(meta).map((m: any) => m.label); expect(new Set(labels).size).toBe(labels.length);
  });
});
