/**
 * topic-education audit fix-ups (findings 1-5): pins the staged output so a rebuild cannot silently undo them.
 * Reads staged files only (public/data/education_entities, geo_indicators_education_*, scripts/data-pull/manifests).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const DATA = path.join(ROOT, 'public', 'data');
const json = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const meta = (n: string) => json(path.join(MAN, `education_${n}_indicator_metadata.json`));

describe('education audit fix-ups', () => {
  test('finding 1: staged labels are unique across all education metadata', () => {
    const seen = new Map<string, string>();
    for (const f of fs.readdirSync(MAN).filter((x) => /^education_.*indicator_metadata\.json$/.test(x))) {
      for (const [id, m] of Object.entries<any>(json(path.join(MAN, f)))) {
        const k = String(m.label).trim().toLowerCase();
        expect(seen.has(k) ? `${k} used by ${seen.get(k)} and ${id}` : 'unique').toBe('unique');
        seen.set(k, id);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(796); // 798 staged ids minus the two retired *_share_count twins
  });

  test('finding 4: the two ccd ratio ids use unit ratio in metadata and rows', () => {
    const m = meta('ccd');
    for (const id of ['nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_lea_students_per_counselor']) expect(m[id].unit).toBe('ratio');
    const rows = json(path.join(DATA, 'geo_indicators_education_ccd_teachers_county_2010_2024.json'));
    const r = rows.filter((x: any) => x.indicator_id === 'nea_edu_ccd_student_teacher_ratio');
    expect(r.length).toBeGreaterThan(100);
    expect(r.every((x: any) => x.unit === 'ratio')).toBe(true);
  });

  test('finding 5: exposure ids reproduce 100 x numerator / denominator and are marked not poolable', () => {
    const m = meta('crdc');
    for (const id of ['nea_edu_crdc_teachers_certified_exposure_pct', 'nea_edu_crdc_teachers_inexperienced_exposure_pct']) {
      expect(m[id].numerator_basis).toBe('student_equivalents');
      expect(m[id].poolable).toBe(false);
      expect(m[id].definition).toMatch(/student-equivalents/);
    }
    const rows = json(path.join(DATA, 'geo_indicators_education_crdc_ext_t2_county_2014.json'));
    const e = rows.filter((x: any) => /teachers_(certified|inexperienced)_exposure_pct$/.test(x.indicator_id) && typeof x.value === 'number' && x.denominator);
    expect(e.length).toBeGreaterThan(50);
    for (const x of e) expect(Math.abs((100 * x.numerator) / x.denominator - x.value)).toBeLessThanOrEqual(0.06);
  });

  test('CRDC 2012/2014/2016 race counts are documented as lower bounds', () => {
    const m = meta('crdc');
    const counts = Object.values<any>(m).filter((x) => x.unit === 'count' && (x.years ?? []).some((y: number) => [2012, 2014, 2016].includes(y)) && !/no race detail/i.test(x.race_basis ?? ''));
    expect(counts.length).toBeGreaterThan(50);
    for (const x of counts) expect(x.definition).toMatch(/LOWER BOUNDS/);
  });

  test('finding 2: no percent row on fewer than 100 students is left unsuppressed (sampled files)', () => {
    const files = ['assess_edfacts_assessments_district_2009_2020_p4.json', 'naep_state_subgroups_1990_2024.json', 'assess_edfacts_chronic_district_2020_2022.json'];
    let lowN = 0;
    for (const f of files) {
      for (const r of json(path.join(DATA, 'education_entities', f))) {
        if ((r.unit === 'percent_0_100' || r.unit === 'percent') && typeof r.denominator === 'number' && r.denominator < 100) {
          expect(r.suppressed).toBe(true);
          expect(r.value).toBeNull();
          if (r.suppression_reason === 'low_n') lowN++;
        }
      }
    }
    expect(lowN).toBeGreaterThan(0);
    const m = meta('assess');
    const pct = Object.values<any>(m).filter((x) => x.unit === 'percent_0_100');
    expect(pct.length).toBeGreaterThan(10);
    for (const x of pct) expect(x.reliability_note).toMatch(/low_n/);
  });

  test('finding 3: entity files have a unique key once measure is included', () => {
    const files = ['assess_edfacts_assessments_district_2009_2020_p4.json', 'assess_nde_absence_state_grade_race_2014_2025.json', 'naep_nation_public_comparator_1990_2024.json', 'naep_state_r2_sample_2000_2000.json', 'naep_state_subgroups_1990_2024.json'];
    for (const f of files) {
      const seen = new Set<string>();
      for (const r of json(path.join(DATA, 'education_entities', f))) {
        const k = [r.indicator_id, r.geography_id, r.geography_level, r.race_group, r.year, r.period, r.measure ?? ''].join('|');
        expect(seen.has(k) ? `${f}: ${k}` : 'unique').toBe('unique');
        seen.add(k);
      }
    }
    for (const n of ['assess', 'naep']) expect(json(path.join(MAN, `education_${n}.json`)).entity_file_key).toMatch(/measure$/);
  });

  test('reliability: ccd_enrollment_share rows carry an exact numerator; EDFacts counts say the source publishes no precision', () => {
    for (const f of ['statecounty', 'place_p1', 'zcta_p1']) {
      const rows = json(path.join(DATA, `geo_indicators_education_ccd_enrollment_${f}.json`));
      const sh = rows.filter((x: any) => x.indicator_id === 'ccd_enrollment_share');
      expect(sh.length).toBeGreaterThan(1000);
      expect(sh.every((x: any) => x.numerator != null && x.denominator != null)).toBe(true);
      const bad = sh.filter((x: any) => x.value != null && Math.abs((100 * x.numerator) / x.denominator - x.value) > 0.51);
      expect(bad.length).toBe(0);
    }
    const m = meta('assess');
    const ids = Object.keys(m).filter((k) => /^nea_edu_edfacts_(read_tested_count|math_tested_count|acgr_cohort_count|chronic_absent_count)/.test(k));
    expect(ids.length).toBe(9);
    for (const id of ids) {
      expect(m[id].precision_published).toBe(false);
      expect(m[id].definition).toContain('publishes no standard error or margin of error');
      expect(m[id].precision_basis).toBe(/chronic/.test(id) ? 'source_publishes_none' : 'exact_count');
    }
  });

  test('strict gate owner items: CRDC "all" is never below a race row; the two *_share_count value twins are gone', () => {
    const m = meta('crdc');
    expect(m['nea_edu_crdc_teachers_certified_share_count']).toBeUndefined();
    expect(m['nea_edu_crdc_teachers_inexperienced_share_count']).toBeUndefined();
    expect(m['nea_edu_crdc_teachers_certified_share_pct']).toBeDefined();
    expect(m['nea_edu_crdc_teachers_certified_fte_count']).toBeDefined();
    expect(m['nea_edu_crdc_chronic_absent_count'].race_basis).toContain('never below a single race');
    let checked = 0;
    for (const y of [2018, 2021]) {
      const rows = json(path.join(DATA, `geo_indicators_education_crdc_ext_t1_statecounty_${y}.json`));
      const by = new Map<string, { all?: number; max: number; ids: string }>();
      for (const r of rows) {
        expect(r.indicator_id).not.toMatch(/teachers_(certified|inexperienced)_share_count$/);
        if (!/_count$/.test(r.indicator_id) || typeof r.value !== 'number') continue;
        const k = `${r.indicator_id}|${r.geography_level}|${r.geography_id}`;
        const e = by.get(k) ?? { max: 0, ids: k };
        if (r.race_group === 'all') e.all = r.value;
        else e.max = Math.max(e.max, r.value);
        by.set(k, e);
      }
      for (const e of by.values()) {
        if (e.all == null || e.max === 0) continue;
        checked++;
        expect(e.all >= e.max ? 'ok' : `${y} ${e.ids}: all ${e.all} < race ${e.max}`).toBe('ok');
      }
    }
    expect(checked).toBeGreaterThan(1000);
    const ca = json(path.join(DATA, 'geo_indicators_education_crdc_ext_t1_statecounty_2018.json')).find(
      (r: any) => r.indicator_id === 'nea_edu_crdc_chronic_absent_count' && r.geography_level === 'state' && r.race_group === 'all');
    const white = json(path.join(DATA, 'geo_indicators_education_crdc_ext_t1_statecounty_2018.json')).find(
      (r: any) => r.indicator_id === 'nea_edu_crdc_chronic_absent_count' && r.geography_level === 'state' && r.race_group === 'white');
    expect(ca.value).toBeGreaterThanOrEqual(white.value);
  });
  test('every education metadata id declares a precision_basis from the registry vocabulary, and the basis fits the unit', () => {
    const VOCAB = ['moe', 'se', 'counts', 'exact_count', 'modeled', 'source_publishes_none'];
    let n = 0;
    for (const f of ['assess', 'ccd', 'census_ec', 'census', 'crdc', 'highered', 'naep']) {
      for (const [id, m] of Object.entries<any>(meta(f))) {
        n++;
        expect(VOCAB).toContain(m.precision_basis);
        if (m.precision_basis === 'counts') expect(['percent_0_100', 'percent']).toContain(m.unit);   // counts = numerator and denominator carried on a share
        if (/^nea_edu_crdc_.*_fte_count$/.test(id)) expect(m.precision_basis).toBe('exact_count');
        if (/^nea_edu_naep_/.test(id) && m.unit === 'index') expect(m.precision_basis).toBe('se');   // NAEP publishes standard errors
        if (/^nea_edu_scorecard_.*_usd$/.test(id)) expect(m.precision_basis).toBe('source_publishes_none');
      }
    }
    expect(n).toBeGreaterThanOrEqual(796);
  });
  test('the 12 NAEP response-rate and exclusion-rate ids are source_publishes_none, and their rows carry no se, moe, numerator or denominator', () => {
    // Evidence: the NCES TDW tables (12 pages, 2013-2024 x mathematics/reading) hold only the rate columns, with no standard error, count or sample size
    // (gate-scratch/stat-verify/topic-education/naep/tdw_exclusion_page_evidence.json); the NAEP Data Service has no such statistic, so QCData cannot supply one.
    const naep = meta('naep');
    const ids = Object.keys(naep).filter((id) => /_(response_rate|excl_swd|excl_ell)$/.test(id));
    expect(ids.length).toBe(12);
    for (const id of ids) { expect(naep[id].precision_basis).toBe('source_publishes_none'); expect(naep[id].reliability_note).toMatch(/no standard error, count or sample size is published/); }
    const rows = json(path.join(DATA, 'geo_indicators_education_naep_participation_state_2013_2024.json')).filter((r: any) => ids.includes(r.indicator_id));
    expect(rows.length).toBeGreaterThanOrEqual(72);
    for (const r of rows) for (const k of ['se', 'moe', 'numerator', 'denominator']) expect(r[k] ?? null).toBeNull();
  });
  test('legacy NAEP series precision companion: 24 cells, se/moe/denominator added, estimates equal the registered rows', () => {
    const f = 'geo_indicators_education_legacy_naep_precision_state_2024.json';
    const rows = json(path.join(DATA, f));
    const legacy = json(path.join(DATA, 'geo_indicators_fold_education.json')).filter((r: any) => /^education\.naep_grade[48]_(math|reading)_race$/.test(r.indicator_id));
    expect(legacy.length).toBe(24);
    expect(rows.length).toBe(24);
    for (const l of legacy) {
      const r = rows.find((x: any) => x.indicator_id === l.indicator_id && x.race_group === l.race_group && x.year === l.year && x.geography_id === l.geography_id);
      expect(r).toBeDefined();
      expect(r.value).toBe(l.value);                                   // the estimate is the registered one, never replaced
      expect(r.se).toBeGreaterThan(0);
      expect(Math.abs(r.moe - 1.96 * r.se)).toBeLessThan(2e-4);
      expect(r.moe_level).toBe(0.95);
      expect(r.denominator).toBeGreaterThanOrEqual(62);              // NCES reporting standard
      expect(r.suppressed).toBe(false);
    }
    const man = json(path.join(__dirname, '..', 'scripts', 'data-pull', 'manifests', 'education_naep.json'));
    expect(man.file[f].rows).toBe(24);
    // the re-pulled estimates also agree with the staged nea_edu_naep_*_score rows (4 decimals)
    const stagedId: Record<string, string> = { 'education.naep_grade4_math_race': 'nea_edu_naep_math_g4_score', 'education.naep_grade4_reading_race': 'nea_edu_naep_reading_g4_score', 'education.naep_grade8_math_race': 'nea_edu_naep_math_g8_score', 'education.naep_grade8_reading_race': 'nea_edu_naep_reading_g8_score' };
    const t1 = json(path.join(DATA, 'geo_indicators_education_naep_t1_state_1990_2024.json'));
    for (const r of rows) {
      const s = t1.find((x: any) => x.indicator_id === stagedId[r.indicator_id] && x.race_group === r.race_group && x.year === 2024 && x.geography_id === '31');
      expect(s).toBeDefined();
      expect(Math.abs(s.value - r.value)).toBeLessThan(5.0001e-5);
      expect(s.se).toBe(r.se); expect(s.denominator).toBe(r.denominator);
    }
  });
});
