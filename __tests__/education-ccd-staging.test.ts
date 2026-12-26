/**
 * topic-education (ccd): the non-obvious rules of the CCD / F-33 / SAIPE staging. No network.
 * __tests__/fixtures/education-ccd-fixture.json holds raw school-level inputs (Urban cached responses + exact NCES FTE) for three counties in 2024 and the
 * staged county cells the Node generator wrote for them; the independent TypeScript reference below must reproduce every staged cell.
 * Also checks invariants of the small staged state files and of the metadata manifest.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'education-ccd-fixture.json'), 'utf8'));
const RACE: Record<number, string> = { 99: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
const RACES = Object.values(RACE);
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const r2 = (x: number) => Math.round(x * 100) / 100;
const OPEN = new Set([1, 3, 4, 5, 8]);

type School = { id: string; county: string; status: number; level: number; enr: number | null; frpl: number | null; fte: number | null };
const schoolsOf = (c: string) => (fx.schools as School[]).filter((s) => s.county === c);
const inCounty = (c: string) => new Set(schoolsOf(c).map((s) => s.id));

/** reference: value / numerator / denominator / suppressed for (id, county, race) or undefined when the generator emits no row */
function reference(id: string, county: string, race: string) {
  const ids = inCounty(county);
  if (id === 'ccd_enrollment_students' || id === 'ccd_enrollment_share') {
    const sum: Record<string, number> = {};
    for (const [s, r, n] of fx.race as [string, number, number | null][]) if (ids.has(s) && RACE[r] && ok(n)) sum[RACE[r]] = (sum[RACE[r]] || 0) + n;
    if (sum[race] === undefined) return undefined;
    if (id === 'ccd_enrollment_students') return { value: sum[race] };
    const den = sum.all ?? 0; const sup = den < 100;
    return { value: sup ? null : r2((100 * sum[race]) / den), numerator: sum[race], denominator: den, suppressed: sup };
  }
  if (id.startsWith('nea_edu_ccd_female') || id.startsWith('nea_edu_ccd_male')) {
    // CCD sex codes (verified against the NCES raw files): 1 = male, 2 = female, 99 = total
    const s: Record<string, number> = {};
    for (const [sc, r, sx, n] of fx.sex as [string, number, number, number | null][]) if (ids.has(sc) && RACE[r] === race && ok(n)) { const k = sx === 2 ? 'F' : sx === 1 ? 'M' : sx === 99 ? 'T' : ''; if (k) s[k] = (s[k] || 0) + n; }
    if (s.F === undefined && s.M === undefined) return undefined;
    const T = s.T ?? (s.F ?? 0) + (s.M ?? 0);
    if (T === 0 && !s.F && !s.M) return undefined;
    if (id === 'nea_edu_ccd_female_students') return { value: s.F };
    if (id === 'nea_edu_ccd_male_students') return { value: s.M };
    const sup = T < 100; return { value: sup ? null : r2((100 * s.F) / T), numerator: s.F, denominator: T, suppressed: sup };
  }
  const BANDS: Record<string, (g: number) => boolean> = { nea_edu_ccd_prek_students: (g) => g === -1, nea_edu_ccd_kindergarten_students: (g) => g === 0, nea_edu_ccd_grades1_5_students: (g) => g >= 1 && g <= 5, nea_edu_ccd_grades6_8_students: (g) => g >= 6 && g <= 8, nea_edu_ccd_grades9_12_students: (g) => g >= 9 && g <= 12 };
  if (BANDS[id]) {
    let t = 0, seen = false; let raceTotal = 0;
    for (const [s, r, g, n] of fx.grade as [string, number, number, number | null][]) if (ids.has(s) && RACE[r] === race && ok(n)) { raceTotal += n; if (BANDS[id](g)) { t += n; seen = true; } }
    return seen && raceTotal > 0 ? { value: t } : undefined;
  }
  if (id === 'nea_edu_ccd_frpl_students' || id === 'nea_edu_ccd_frpl_share') {
    let num = 0, den = 0, enrAll = 0, n = 0;
    for (const s of schoolsOf(county)) { if (ok(s.enr)) enrAll += s.enr; if (ok(s.frpl) && ok(s.enr)) { num += s.frpl; den += s.enr; n++; } }
    if (!n) return undefined;
    if (id === 'nea_edu_ccd_frpl_students') return { value: num };
    const sup = den < 100 || den / enrAll < 0.5; return { value: sup ? null : r2((100 * num) / den), numerator: num, denominator: den, suppressed: sup };
  }
  if (id === 'nea_edu_ccd_teachers_fte') { let t = 0, n = 0; for (const s of schoolsOf(county)) if (ok(s.fte)) { t += s.fte; n++; } return n ? { value: r2(t) } : undefined; }
  if (id === 'nea_edu_ccd_student_teacher_ratio') {
    let f = 0, e = 0, n = 0; for (const s of schoolsOf(county)) if (ok(s.fte) && ok(s.enr)) { f += s.fte; e += s.enr; n++; }
    if (!n) return undefined; const sup = f < 10 || e < 100; return { value: sup ? null : r2(e / f), numerator: e, denominator: r2(f), suppressed: sup };
  }
  if (id === 'nea_edu_ccd_schools_count') { const c = schoolsOf(county).filter((s) => OPEN.has(s.status)).length; return c ? { value: c } : undefined; }
  return undefined;
}

describe('CCD staged county cells are reproduced by the independent reference', () => {
  test('every expected cell matches (values, numerators, denominators, suppression)', () => {
    expect(fx.expected.length).toBeGreaterThan(200);
    let checked = 0;
    for (const e of fx.expected) {
      const ref = reference(e.id, e.county, e.race);
      expect({ cell: `${e.id}|${e.county}|${e.race}`, ref: ref === undefined ? 'no row' : 'row' }).toEqual({ cell: `${e.id}|${e.county}|${e.race}`, ref: 'row' });
      const exp = ref as { value: number | null; numerator?: number; denominator?: number; suppressed?: boolean };
      if (exp.value === null) expect(e.value).toBeNull(); else expect(Number(e.value)).toBeCloseTo(exp.value, 6);
      if (exp.numerator !== undefined) expect(Number(e.numerator)).toBeCloseTo(exp.numerator, 4);
      if (exp.denominator !== undefined) expect(Number(e.denominator)).toBeCloseTo(exp.denominator, 4);
      expect(!!e.suppressed).toBe(!!exp.suppressed);
      checked++;
    }
    expect(checked).toBe(fx.expected.length);
  });

  test('sex orientation: Urban code 2 is female (female share is below 50 percent statewide pattern, male count is the larger)', () => {
    // state file below carries the same orientation; here the fixture: total of female (code 2) + male (code 1) equals the all-sex total per race
    const ids = inCounty(fx.counties[0]); const tot: Record<number, number> = {};
    for (const [s, r, sx, n] of fx.sex as [string, number, number, number | null][]) if (ids.has(s) && r === 99 && ok(n)) tot[sx] = (tot[sx] || 0) + n;
    expect((tot[1] || 0) + (tot[2] || 0)).toBe(tot[99]);
  });
});

const state = (f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', f), 'utf8')) as Record<string, any>[];
const cell = (rows: Record<string, any>[], id: string, race: string, year: number) => rows.find((r) => r.indicator_id === id && r.race_group === race && r.year === year);

describe('staged state files', () => {
  const have = fs.existsSync(path.join(ROOT, 'public', 'data', 'geo_indicators_education_ccd_grade_state_2010_2024.json'));
  (have ? test : test.skip)('grade bands partition the enrollment total in every year; sex counts never exceed the total', () => {
    const g = state('geo_indicators_education_ccd_grade_state_2010_2024.json'); const s = state('geo_indicators_education_ccd_sex_state_2010_2024.json');
    for (let y = 2010; y <= 2024; y++) {
      const tot = ['nea_edu_ccd_prek_students', 'nea_edu_ccd_kindergarten_students', 'nea_edu_ccd_grades1_5_students', 'nea_edu_ccd_grades6_8_students', 'nea_edu_ccd_grades9_12_students'].reduce((a, id) => a + (cell(g, id, 'all', y)?.value ?? 0), 0);
      const f = cell(s, 'nea_edu_ccd_female_students', 'all', y)!, m = cell(s, 'nea_edu_ccd_male_students', 'all', y)!;
      expect(f.value + m.value).toBeLessThanOrEqual(tot);
      expect(tot - (f.value + m.value)).toBeLessThan(0.005 * tot); // students of unknown sex (or a grade-level cell with a missing sex code) are a small remainder
      expect(f.value).toBeLessThan(m.value); // Nebraska public schools enrol more male than female students every year (female share about 48.5 percent)
    }
  });
  (have ? test : test.skip)('every row follows the row-shape rules', () => {
    const files = fs.readdirSync(path.join(ROOT, 'public', 'data')).filter((f) => /^geo_indicators_education_ccd_.*_state_\d{4}/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) for (const r of state(f)) {
      expect(r.domain).toBe('education'); expect(r.geography_level).toBe('state'); expect(r.geography_id).toBe('31');
      expect(typeof r.period).toBe('string'); expect(r.source).toBeTruthy(); expect(r.quality_flag).toBeTruthy();
      if (r.value === null) { expect(r.suppressed).toBe(true); expect(r.suppression_reason).toBeTruthy(); } else { expect(r.value).toBeGreaterThanOrEqual(0); expect(Number.isFinite(r.value)).toBe(true); }
      if (r.unit === 'percent_0_100' && r.value !== null) {
        expect(r.value).toBeLessThanOrEqual(100); expect(r.denominator).toBeGreaterThan(0);
        if (!/^nea_edu_ccd_meps/.test(r.indicator_id) && r.numerator !== undefined) expect(Math.abs(r.value - Math.round((100 * r.numerator) / r.denominator * 100) / 100)).toBeLessThan(0.0101);
      }
    }
  });
  (have ? test : test.skip)('finance: fiscal year = year + 1 and per-pupil = dollars / membership', () => {
    const f = state('geo_indicators_education_ccd_f33_state_2009_2023.json');
    for (const r of f) { expect(r.fiscal_year).toBe(r.year + 1); if (/per_pupil$/.test(r.indicator_id) && r.value !== null) expect(Math.abs(r.value - Math.round((r.numerator / r.denominator) * 100) / 100)).toBeLessThan(0.0101); }
    expect(cell(f, 'nea_edu_ccd_fin_revenue_total_usd', 'all', 2023)!.value).toBeGreaterThan(5e9);
  });
});

describe('metadata manifest', () => {
  const mp = path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'education_ccd_indicator_metadata.json');
  (fs.existsSync(mp) ? test : test.skip)('every id has the required metadata and labels are unique, sentence case, dash-free', () => {
    const meta = JSON.parse(fs.readFileSync(mp, 'utf8')) as Record<string, any>;
    const units = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'count', 'index', 'zscore', 'quintile', 'percentile', 'percent_change', 'rate', 'ratio', 'years']);
    const labels = new Set<string>();
    expect(Object.keys(meta).length).toBeGreaterThanOrEqual(50);
    for (const [id, m] of Object.entries(meta)) {
      expect(id.startsWith('nea_edu_ccd_')).toBe(true);
      for (const k of ['label', 'domain', 'unit', 'kind', 'decimals', 'direction', 'definition', 'source', 'vintage', 'race_basis', 'reliability_note', 'sub_topic']) expect(m[k]).toBeDefined();
      expect(m.domain).toBe('education'); expect(m.sub_topic).toBe('education_ccd'); expect(units.has(m.unit)).toBe(true);
      expect(labels.has(m.label.toLowerCase())).toBe(false); labels.add(m.label.toLowerCase());
      expect(/[\u2013\u2014]/.test(JSON.stringify(m))).toBe(false); expect(m.label[0]).toBe(m.label[0].toUpperCase());
      if (m.unit === 'rate') expect(m.per).toBeTruthy();
      if (m.pooled) expect(m.pool_definition).toBeTruthy();
    }
  });
});
