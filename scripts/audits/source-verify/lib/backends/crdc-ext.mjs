// source-verify / lib / backends / crdc-ext.mjs   (Wave 2B: ED CRDC, the extended measure family nea_edu_crdc_<measure>_<count|pct|usd>)
// Re-derivation from the raw Nebraska school cache (crdc-core.mjs). The column declaration of each measure is typed here from the CRDC column names (checked against the
// publisher's own layouts: the 2015-16 Record Layout csv and the 2017-18 File Structure workbook, see crdc-columns-check below) and the documented transform rules of the family
// (project README "Transform rules"): race x sex cells summed, reserve codes = unknown, skip patterns = zero, universes all / hs (any of grades 9-12) / g78 (grade 7 or 8),
// denominator = enrollment of the same race in the same schools, percent hidden below a denominator of 100 (low_n) or above 100 (high_moe).
// Kinds: race (count of students of a race, rate against the enrollment of the same race), sch (school-level attribute summed over schools; a second attribute makes a ratio),
// expo (student-weighted: for each race sum(enrollment_r x school attribute) / sum(enrollment_r)).
import { adapt2012 } from './crdc-x12.mjs';
import { loadSource, loadFile, dropMemo, raceSum, condMet, known, RACES, ccdDirectory, siteGeo, unitsOf, addTo, COLLECTIONS } from './crdc-core.mjs';

const SLUG_OF = RACES;
export const DEN = { enr: [['SCH_ENR'], ['X12_ENROL']], idea: [['SCH_IDEAENR'], ['X12_IDEA']], el: [['SCH_ELENR'], ['SCH_LEPENR'], ['X12_LEP']], ps: [['SCH_PSENR'], ['X12_INPK']] };
const DEN_WORDS = { enr: 'enrolled students', idea: 'students with disabilities (IDEA)', el: 'English learners', ps: 'preschool students' };

// ---------- school-attribute helpers (a school value is a number, or null when any needed cell is unknown)
const S = (rec, ...cols) => { let t = 0; for (const c of cols) { if (!(c in rec)) return null; const x = known(rec[c]); if (x === null) return null; t += x; } return t; };
const first = (rec, ...alts) => { for (const a of alts) { const v = S(rec, ...a); if (v !== null) return v; } return null; };
const yes = (rec, c) => { const v = rec[c]; if (v === undefined || v === '') return null; return v === 'Yes' ? 1 : v === 'No' ? 0 : null; };
const pos = (rec, c) => { if (!(c in rec)) return null; const x = known(rec[c]); return x === null ? null : (x > 0 ? 1 : 0); };
const anyflag = (...v) => { const k = v.filter((x) => x !== null && x !== undefined); return k.length ? Math.max(...k) : null; };
/** all-student total from the TOT_ columns the CRDC publishes (TOT_<NAME>_<sex>) */
function totSum(rec, prefixes, zero = false) {
  let t = 0, ok = false;
  for (const p of prefixes) {
    const base = 'TOT_' + (p.startsWith('SCH_') ? p.slice(4) : p);
    for (const sx of ['M', 'F', 'X']) {
      const c = `${base}_${sx}`; if (!(c in rec)) continue;
      let x = known(rec[c]);
      if (sx === 'X' && x === null) continue;
      if (x === null) { if (zero) x = 0; else return null; }
      ok = true; t += x;
    }
  }
  return ok ? t : null;
}

// ---------- the measure table
export const SPECS = [];
const add = (o) => SPECS.push({ univ: 'all', has_cnt: true, has_pct: true, cnt_unit: 'count', pct_unit: 'percent_0_100', den: 'enr', zero: null, ...o, scale: o.scale ?? ((o.pct_unit ?? 'percent_0_100') === 'percent_0_100' ? 100 : 1) });
const race = (mid, cands, o = {}) => add({ mid, kind: 'race', cands, label: mid, ...o });
const sch = (mid, attr, o = {}) => add({ mid, kind: 'sch', attr, has_pct: false, label: mid, ...o });
const zg = (...conds) => conds.map((c) => [c]);
const HS = { univ: 'hs' };

race('idea_enrolled', [['SCH_IDEAENR'], ['X12_IDEA']]);
race('sec504_enrolled', [['SCH_504ENR'], ['X12_504']]);
race('el_enrolled', [['SCH_ELENR'], ['SCH_LEPENR'], ['X12_LEP']]);
race('el_program_enrolled', [['SCH_ELPROGENR'], ['SCH_LEPPROGENR'], ['X12_INLEP']]);
race('ps_enrolled', [['SCH_PSENR'], ['X12_INPK']], { has_pct: false });
race('chronic_absent', [['SCH_ABSENT']]);
race('ap_any', [['SCH_APENR'], ['X12_ONE_AP']], { ...HS, zero: zg(['SCH_APENR_IND', 'No'], ['SCH_APENR_IND', '-9', [2024]], ['PROVIDE_AP', '0']) });
race('ap_math', [['SCH_APMATHENR'], ['X12_MATH_AP']], { ...HS, zero: zg(['SCH_APMATHENR_IND', 'No'], ['SCH_APENR_IND', 'No'], ['SCH_APMATHENR_IND', '-9', [2024]], ['SCH_APENR_IND', '-9', [2024]], ['PROVIDE_AP', '0']) });
race('ap_science', [['SCH_APSCIENR'], ['X12_SCIENCE_AP']], { ...HS, zero: zg(['SCH_APSCIENR_IND', 'No'], ['SCH_APENR_IND', 'No'], ['SCH_APSCIENR_IND', '-9', [2024]], ['SCH_APENR_IND', '-9', [2024]], ['PROVIDE_AP', '0']) });
race('ap_computer_science', [['SCH_APCOMPENR']], { ...HS, zero: zg(['SCH_APCOMPENR_IND', 'No'], ['SCH_APENR_IND', 'No'], ['SCH_APCOMPENR_IND', '-9', [2024]], ['SCH_APENR_IND', '-9', [2024]]) });
race('ib_enrolled', [['SCH_IBENR'], ['X12_IB_DIPLOMA']], { ...HS, zero: zg(['SCH_IBENR_IND', 'No'], ['SCH_IBENR_IND', '-9', [2024]]) });
race('ap_exam_taken', [['SCH_APEXAM_ONEORMORE'], ['X12_TOOK_ALL_AP_EXAM', 'X12_TOOK_SOME_AP_EXAM']], { ...HS, zero: zg(['SCH_APENR_IND', 'No'], ['PROVIDE_AP', '0']) });
race('ap_exam_passed', [['SCH_APPASS_ONEORMORE'], ['X12_PASSED_ALL_AP_EXAM', 'X12_PASSED_SOME_AP_EXAM']], { ...HS, zero: zg(['SCH_APENR_IND', 'No'], ['PROVIDE_AP', '0']) });
race('ap_exam_pass_rate', [['SCH_APPASS_ONEORMORE'], ['X12_PASSED_ALL_AP_EXAM', 'X12_PASSED_SOME_AP_EXAM']], { ...HS, den: [['SCH_APEXAM_ONEORMORE'], ['X12_TOOK_ALL_AP_EXAM', 'X12_TOOK_SOME_AP_EXAM']], zero: zg(['SCH_APENR_IND', 'No'], ['PROVIDE_AP', '0']), has_cnt: false });
race('satact_tested', [['SCH_SATACT'], ['X12_SAT_ACT']], HS);
race('dual_enrolled', [['SCH_DUALENR']], { ...HS, zero: zg(['SCH_DUAL_IND', 'No']) });
race('algebra1_g7_8', [['SCH_ALGENR_G0708'], ['SCH_ALGENR_GS0708'], ['X12_ALG_G7_G8']], { univ: 'g78', zero: [[['SCH_ALGENR_G07_IND', 'No'], ['SCH_ALGENR_G08_IND', 'No']]] });
race('algebra1_g8', [['SCH_ALGENR_G08']], { univ: 'g78', zero: zg(['SCH_ALGENR_G08_IND', 'No']) });
race('algebra1_g7_8_passed', [['SCH_ALGPASS_G0708'], ['SCH_ALGPASS_GS0708'], ['X12_PASSED_ALG1_G7_G8']], { univ: 'g78' });
race('algebra1_g9_12', [['SCH_ALGENR_GS0910', 'SCH_ALGENR_GS1112'], ['X12_ALG_G9_G10', 'X12_ALG_G11_G12']], { ...HS, zero: [[['SCH_MATHCLASSES_ALG', 0]], [['SCH_ALGCLASSES_GS0712', 0]]] });
race('algebra1_g9_12_passed', [['SCH_ALGPASS_GS0910', 'SCH_ALGPASS_GS1112'], ['X12_PASSED_ALG1_G9_G10', 'X12_PASSED_ALG1_G11_G12']], { ...HS, zero: [[['SCH_MATHCLASSES_ALG', 0]], [['SCH_ALGCLASSES_GS0712', 0]]] });
for (const [mid, cands, zs] of [
  ['geometry_enrolled', [['SCH_MATHENR_GEOM'], ['SCH_GEOMENR_GS0712'], ['X12_GEOMETRY']], [['SCH_MATHCLASSES_GEOM', 0], ['SCH_GEOMCLASSES_GS0712', 0], ['NUM_CLASS_GEOMETRY', 0]]],
  ['algebra2_enrolled', [['SCH_MATHENR_ALG2'], ['X12_ALGEBRA2']], [['SCH_MATHCLASSES_ALG2', 0], ['NUM_CLASS_ALG2', 0]]],
  ['advanced_math_enrolled', [['SCH_MATHENR_ADVM'], ['X12_MATH']], [['SCH_MATHCLASSES_ADVM', 0], ['NUM_CLASS_MATH', 0]]],
  ['calculus_enrolled', [['SCH_MATHENR_CALC'], ['X12_CALCULUS']], [['SCH_MATHCLASSES_CALC', 0], ['NUM_CLASS_CALCULUS', 0]]],
  ['biology_enrolled', [['SCH_SCIENR_BIOL'], ['X12_BIOLOGY']], [['SCH_SCICLASSES_BIOL', 0], ['NUM_CLASS_BIOLOGY', 0]]],
  ['chemistry_enrolled', [['SCH_SCIENR_CHEM'], ['X12_CHEMISTRY']], [['SCH_SCICLASSES_CHEM', 0], ['NUM_CLASS_CHEMISTRY', 0]]],
  ['physics_enrolled', [['SCH_SCIENR_PHYS'], ['X12_PHYSICS']], [['SCH_SCICLASSES_PHYS', 0], ['NUM_CLASS_PHYSICS', 0]]],
  ['computer_science_enrolled', [['SCH_COMPENR_CSCI']], [['SCH_COMPCLASSES_CSCI', 0]]],
]) race(mid, cands, { ...HS, zero: zs.map((c) => [c]) });
add({ mid: 'credit_recovery_students', kind: 'sch', attr: (r) => S(r, 'SCH_CREDITRECOVERYENR'), attr_den: (r) => totSum(r, ['SCH_ENR']), univ: 'hs', label: 'credit_recovery_students' });
// discipline extras
race('oos_days_missed', [['SCH_DAYSMISSED']], { has_pct: false, zero: [[['SCH_OOSINSTANCES_WODIS', 0], ['SCH_OOSINSTANCES_IDEA', 0]]] });
race('expulsion_zero_tolerance', [['SCH_DISCWODIS_EXPZT', 'SCH_DISCWDIS_EXPZT_IDEA'], ['X12_ZERO_TOL_NO_DIS', 'X12_ZERO_TOL_DIS']]);
race('transfer_alternative_school', [['SCH_DISCWODIS_TFRALT', 'SCH_DISCWDIS_TFRALT_IDEA']]);
race('preschool_suspended_out_of_school', [['SCH_PSDISC_SINGOOS', 'SCH_PSDISC_MULTOOS'], ['SCH_PSDISC_OOMOOS'], ['X12_PREK_SINGLE_SUS', 'X12_PREK_MULT_SUS']], { den: 'ps', zero: [[['SCH_PSOOSINSTANCES_ALL', 0]]] });
race('preschool_expelled', [['SCH_PSDISC_EXP'], ['X12_PREK_EXP']], { den: 'ps' });
race('iss_idea', [['SCH_DISCWDIS_ISS_IDEA'], ['X12_IN_SCH_SUS_DIS']], { den: 'idea' });
race('oos_idea', [['SCH_DISCWDIS_SINGOOS_IDEA', 'SCH_DISCWDIS_MULTOOS_IDEA'], ['X12_SINGLE_SUS_DIS', 'X12_MULT_SUS_DIS']], { den: 'idea', zero: { SCH_DISCWDIS_SINGOOS_IDEA: [[['SCH_OOSINSTANCES_IDEA', 0]]], SCH_DISCWDIS_MULTOOS_IDEA: [[['SCH_OOSINSTANCES_IDEA', 0]]] } });
race('expulsion_idea', [['SCH_DISCWDIS_EXPWE_IDEA', 'SCH_DISCWDIS_EXPWOE_IDEA'], ['X12_EXP_SERV_DIS', 'X12_EXP_NO_SERV_DIS']], { den: 'idea' });
race('referral_idea', [['SCH_DISCWDIS_REF_IDEA'], ['X12_LAW_DIS']], { den: 'idea', zero: { SCH_DISCWDIS_REF_IDEA: [[['SCH_REFINSTANCES_IDEA', 0]]] } });
race('arrest_idea', [['SCH_DISCWDIS_ARR_IDEA'], ['X12_ARREST_DIS']], { den: 'idea', zero: { SCH_DISCWDIS_ARR_IDEA: [[['SCH_ARRINSTANCES_IDEA', 0]], [['SCH_REFINSTANCES_IDEA', 0]]] } });
// IDEA educational environment and disability category by race (EDFacts files that ship inside the CRDC zip; 2013-14 and 2017-18): see edfactsColumns()
for (const [env, tier] of [['RC80', 1], ['RC79TO40', 3], ['RC39', 2], ['SS', 2]]) race(`idea_placement_${env.toLowerCase()}`, [[`PLC_${env}`]], { den: [['PLC_TOT']] });
for (const c of ['AUT', 'DB', 'DD', 'EMN', 'HI', 'MD', 'MR', 'OHI', 'OI', 'SLD', 'SLI', 'TBI', 'VI']) race(`idea_category_${c.toLowerCase()}`, [[`DIS_${c}`]], { den: [['DIS_TOT']] });
// restraint and seclusion
const X12RS = { MECH: ['X12_MECH_REST_NON_IDEA', 'X12_MECH_REST_IDEA'], PHYS: ['X12_PHYS_REST_NON_IDEA', 'X12_PHYS_REST_IDEA'], SECL: ['X12_SECLU_NON_IDEA', 'X12_SECLU_IDEA'] };
for (const [key, lk] of [['MECH', 'restraint_mechanical'], ['PHYS', 'restraint_physical'], ['SECL', 'seclusion']]) {
  race(lk, [[`SCH_RS_NONIDEA_${key}`, `SCH_RS_IDEA_${key}`], X12RS[key]], { zero: { [`SCH_RS_NONIDEA_${key}`]: [[[`SCH_RSINSTANCES_${key}_WODIS`, 0]], [[`SCH_${key}_IND`, 'No']]], [`SCH_RS_IDEA_${key}`]: [[[`SCH_RSINSTANCES_${key}_IDEA`, 0]], [[`SCH_${key}_IND`, 'No']]] } });
  race(lk + '_idea', [[`SCH_RS_IDEA_${key}`], [X12RS[key][1]]], { den: 'idea', zero: { [`SCH_RS_IDEA_${key}`]: [[[`SCH_RSINSTANCES_${key}_IDEA`, 0]], [[`SCH_${key}_IND`, 'No']]] } });
}
// harassment and bullying
for (const [key, nm] of [['SEX', 'sex'], ['DIS', 'disability']]) race(`hb_${nm}_reported`, [[`SCH_HBREPORTED_${key}`], [`X12_HARASSED_${key}`]], { zero: zg([`SCH_HBALLEGATIONS_${key}`, 0]) });
for (const [key, nm] of [['SEX', 'sex'], ['RAC', 'race'], ['DIS', 'disability']]) race(`hb_${nm}_disciplined`, [[`SCH_HBDISCIPLINED_${key}`], [`X12_DISC_HAR_${key}`]], { zero: zg([`SCH_HBALLEGATIONS_${key}`, 0]) });
// school-level counts (race 'all')
for (const [key, mid] of [['MECH', 'restraint_mechanical'], ['PHYS', 'restraint_physical'], ['SECL', 'seclusion']]) sch(`${mid}_instances`, (r) => S(r, `SCH_RSINSTANCES_${key}_WODIS`, `SCH_RSINSTANCES_${key}_IDEA`), { has_cnt: true });
sch('oos_instances', (r) => S(r, 'SCH_OOSINSTANCES_WODIS', 'SCH_OOSINSTANCES_IDEA'));
sch('preschool_oos_instances', (r) => S(r, 'SCH_PSOOSINSTANCES_ALL'));
sch('corporal_punishment_instances', (r) => S(r, 'SCH_CORPINSTANCES_WODIS', 'SCH_CORPINSTANCES_WDIS'));
for (const [key, mid] of [['SEX', 'sex'], ['RAC', 'race'], ['DIS', 'disability'], ['ORI', 'sexual_orientation'], ['REL', 'religion']]) sch(`hb_allegations_${mid}`, (r) => S(r, `SCH_HBALLEGATIONS_${key}`));
for (const [mid, attr] of [
  ['offense_rape', (r) => S(r, 'SCH_OFFENSE_RAPE')], ['offense_sexual_battery', (r) => S(r, 'SCH_OFFENSE_BATT')],
  ['offense_robbery', (r) => first(r, ['SCH_OFFENSE_ROBWW', 'SCH_OFFENSE_ROBWX', 'SCH_OFFENSE_ROBWOW'], ['SCH_OFFENSE_ROBWW', 'SCH_OFFENSE_ROBWOW'])],
  ['offense_attack_with_weapon', (r) => first(r, ['SCH_OFFENSE_ATTWW', 'SCH_OFFENSE_ATTWX'], ['SCH_OFFENSE_ATTWW'])], ['offense_attack_without_weapon', (r) => S(r, 'SCH_OFFENSE_ATTWOW')],
  ['offense_threat_with_weapon', (r) => first(r, ['SCH_OFFENSE_THRWW', 'SCH_OFFENSE_THRWX'], ['SCH_OFFENSE_THRWW'])], ['offense_threat_without_weapon', (r) => S(r, 'SCH_OFFENSE_THRWOW')],
  ['offense_firearm_possession', (r) => S(r, 'SCH_OFFENSE_POSSWX')],
]) sch(mid, attr);
// staff and finance (FTE sums keep one decimal)
const FT = { cnt_unit: 'index' };
sch('teachers_fte', (r) => first(r, ['SCH_FTETEACH_TOT'], ['TOT_FTE']), FT);
sch('teachers_certified_fte', (r) => first(r, ['SCH_FTETEACH_CERT'], ['FTE_CERT']), FT);
sch('teachers_first_year_fte', (r) => first(r, ['SCH_FTETEACH_FY'], ['TEACH_1ST_YR']), FT);
sch('teachers_second_year_fte', (r) => first(r, ['SCH_FTETEACH_SY'], ['TEACH_2ND_YR']), FT);
sch('teachers_absent_over_10_days_fte', (r) => first(r, ['SCH_FTETEACH_ABSENT'], ['FTE_ABSENT']), FT);
sch('counselors_fte', (r) => first(r, ['SCH_FTECOUNSELORS'], ['COUNSEL']), FT);
sch('nurses_fte', (r) => S(r, 'SCH_FTESERVICES_NUR'), FT);
sch('psychologists_fte', (r) => S(r, 'SCH_FTESERVICES_PSY'), FT);
sch('social_workers_fte', (r) => S(r, 'SCH_FTESERVICES_SOC'), FT);
sch('security_officers_fte', (r) => S(r, 'SCH_FTESECURITY_LEO'), FT);
sch('security_guards_fte', (r) => S(r, 'SCH_FTESECURITY_GUA'), FT);
add({ mid: 'teachers_certified_share', kind: 'sch', attr: (r) => S(r, 'SCH_FTETEACH_CERT'), attr_den: (r) => S(r, 'SCH_FTETEACH_TOT'), has_cnt: false, has_pct: true, label: 'teachers_certified_share' });
add({ mid: 'teachers_inexperienced_share', kind: 'sch', attr: (r) => S(r, 'SCH_FTETEACH_FY', 'SCH_FTETEACH_SY'), attr_den: (r) => S(r, 'SCH_FTETEACH_TOT'), has_cnt: false, has_pct: true, label: 'teachers_inexperienced_share' });
for (const [mid, col] of [['counselor', 'SCH_FTECOUNSELORS'], ['nurse', 'SCH_FTESERVICES_NUR'], ['psychologist', 'SCH_FTESERVICES_PSY'], ['social_worker', 'SCH_FTESERVICES_SOC'], ['law_enforcement_officer', 'SCH_FTESECURITY_LEO']])
  add({ mid: `access_${mid}`, kind: 'expo', attr: (r) => (S(r, col) === null ? null : (S(r, col) > 0 ? 1 : 0)), has_cnt: false, label: `access_${mid}` });
add({ mid: 'teachers_certified_exposure', kind: 'expo', attr: (r) => (S(r, 'SCH_FTETEACH_CERT') === null || !S(r, 'SCH_FTETEACH_TOT') ? null : S(r, 'SCH_FTETEACH_CERT') / S(r, 'SCH_FTETEACH_TOT')), has_cnt: false, label: 'teachers_certified_exposure' });
add({ mid: 'teachers_inexperienced_exposure', kind: 'expo', attr: (r) => (S(r, 'SCH_FTETEACH_FY', 'SCH_FTETEACH_SY') === null || !S(r, 'SCH_FTETEACH_TOT') ? null : S(r, 'SCH_FTETEACH_FY', 'SCH_FTETEACH_SY') / S(r, 'SCH_FTETEACH_TOT')), has_cnt: false, label: 'teachers_inexperienced_exposure' });
// finance (2011-12 to 2017-18)
const PERS = (r) => first(r, ['SCH_SAL_TOTPERS_WFED'], ['SCH_SAL_TOTPERS_WOFED']);
const NPE = (r) => first(r, ['SCH_NPE_WFED'], ['SCH_NPE_WOFED']);
const TOTENR = (r) => totSum(r, ['SCH_ENR']);
sch('personnel_spending', (r) => S(r, 'SCH_SAL_TOTPERS_WOFED'), { cnt_unit: 'usd' });
sch('nonpersonnel_spending', (r) => S(r, 'SCH_NPE_WOFED'), { cnt_unit: 'usd' });
sch('personnel_spending_all_funds', PERS, { cnt_unit: 'usd' });
sch('nonpersonnel_spending_all_funds', NPE, { cnt_unit: 'usd' });
sch('teacher_salary_spending', (r) => S(r, 'SCH_SAL_TEACH_WOFED'), { cnt_unit: 'usd' });
add({ mid: 'average_teacher_salary', kind: 'sch', attr: (r) => S(r, 'SCH_SAL_TEACH_WOFED'), attr_den: (r) => S(r, 'SCH_FTE_TEACH_WOFED') || null, has_cnt: false, has_pct: true, pct_unit: 'usd', label: 'average_teacher_salary' });
add({ mid: 'per_pupil_personnel_spending', kind: 'expo', attr: (r) => (PERS(r) === null || !TOTENR(r) ? null : PERS(r) / TOTENR(r)), has_cnt: false, pct_unit: 'usd', label: 'per_pupil_personnel_spending' });
add({ mid: 'per_pupil_nonpersonnel_spending', kind: 'expo', attr: (r) => (NPE(r) === null || !TOTENR(r) ? null : NPE(r) / TOTENR(r)), has_cnt: false, pct_unit: 'usd', label: 'per_pupil_nonpersonnel_spending' });
add({ mid: 'teacher_salary_exposure', kind: 'expo', attr: (r) => (S(r, 'SCH_SAL_TEACH_WOFED') === null || !S(r, 'SCH_FTE_TEACH_WOFED') ? null : S(r, 'SCH_SAL_TEACH_WOFED') / S(r, 'SCH_FTE_TEACH_WOFED')), has_cnt: false, pct_unit: 'usd', label: 'teacher_salary_exposure' });
// course offerings and access (schools serving grades 9-12)
const yes9 = (r, c) => { const v = yes(r, c); return v === null && r[c] === '-9' ? 0 : v; };
const OFFER = [
  ['ap', (r) => anyflag(yes(r, 'SCH_APENR_IND'), pos(r, 'SCH_APCOURSES'), (r.SCH_APENR_IND === '-9' && r.SCH_APCOURSES === '-9' ? 0 : null), (r.PROVIDE_AP === '1' ? 1 : (r.PROVIDE_AP === '0' ? 0 : null)))],
  ['ib', (r) => yes9(r, 'SCH_IBENR_IND')], ['dual_enrollment', (r) => yes(r, 'SCH_DUAL_IND')],
  ['algebra2', (r) => anyflag(pos(r, 'SCH_MATHCLASSES_ALG2'), pos(r, 'NUM_CLASS_ALG2'))], ['calculus', (r) => anyflag(pos(r, 'SCH_MATHCLASSES_CALC'), pos(r, 'NUM_CLASS_CALCULUS'))],
  ['physics', (r) => anyflag(pos(r, 'SCH_SCICLASSES_PHYS'), pos(r, 'NUM_CLASS_PHYSICS'))], ['chemistry', (r) => anyflag(pos(r, 'SCH_SCICLASSES_CHEM'), pos(r, 'NUM_CLASS_CHEMISTRY'))],
  ['computer_science', (r) => pos(r, 'SCH_COMPCLASSES_CSCI')], ['credit_recovery', (r) => yes(r, 'SCH_CREDITRECOVERY_IND')],
];
for (const [mid, fl] of OFFER) { sch(`offers_${mid}`, fl, { univ: 'hs' }); add({ mid: `access_${mid}`, kind: 'expo', attr: fl, univ: 'hs', has_cnt: false, label: `access_${mid}` }); }
for (const [mid, col] of [['fiber', 'SCH_INTERNET_FIBER'], ['wifi', 'SCH_INTERNET_WIFI'], ['school_devices', 'SCH_INTERNET_SCHDEV'], ['takehome_devices', 'SCH_INTERNET_STUDDEV']]) {
  sch(`internet_${mid}_schools`, (r) => yes(r, col));
  add({ mid: `access_internet_${mid}`, kind: 'expo', attr: (r) => yes(r, col), has_cnt: false, label: `access_internet_${mid}` });
}

// ---------- id -> plan
const BY_MID = new Map(SPECS.map((s) => [s.mid, s]));
export const EXT_ID_RX = /^nea_edu_crdc_.*_(count|pct|usd)$/;
export function extPlan(id) {
  const m = /^nea_edu_crdc_(.*)_(count|pct|usd)$/.exec(id); if (!m) return null;
  const spec = BY_MID.get(m[1]); if (!spec) return null;
  let kind;
  if (m[2] === 'count') kind = 'cnt'; else if (m[2] === 'pct') kind = 'pct';
  else kind = (spec.has_cnt && spec.cnt_unit === 'usd') ? 'cnt' : 'pct';
  if (kind === 'cnt' && !spec.has_cnt) return null;
  if (kind === 'pct' && !spec.has_pct) return null;
  return { mid: spec.mid, spec, kind, label: spec.label };
}

// ---------- merged school records of a collection (every school-level member except the multi-row EDFacts / program files, in file-name order; the later file wins a repeated column)
const SKIP_FILE = /^(ID_|Justice_Facilities|Single|Interscholastic|COVID|Distance)/;
const R18 = { AM: 'AM', AS: 'AS', BL: 'BL', HI: 'HI', MU: 'TR', PI: 'HP', WH: 'WH' };   // EDFacts race codes -> CRDC race codes
const mergedMemo = new Map();
export function mergedYear(year) {
  if (mergedMemo.has(year)) return mergedMemo.get(year);
  const src = loadSource(year);
  const slugs = src.members.filter((m) => m.file).map((m) => m.file.replace(/\.json$/, '')).filter((s) => !SKIP_FILE.test(s)).sort();
  const recs = new Map(); const cols = new Set();
  for (const slug of slugs) {
    const f = loadFile(year, slug); if (!f) continue;
    if (year === 2012) { for (const c of Object.keys(adapt2012(Object.fromEntries([...f.cols].map((c0) => [c0, ''])))) ) cols.add(c); } else for (const c of f.cols) cols.add(c);
    for (const [k, o0] of f.rows) { const o = year === 2012 ? adapt2012(o0) : o0; const cur = recs.get(k); if (cur) Object.assign(cur, o); else recs.set(k, { ...o }); }
  }
  edfactsColumns(year, recs, cols);
  // EDFacts chronic absenteeism (ID 814): <race>_<sex>_7 (2017-18) or SCH_ABSENT_<race>_<sex> (2020-21), race codes AM AS BL HI MU PI WH -> SCH_ABSENT_<CRDC race>_<sex>
  const ca = loadFile(year, 'ID_814_SCH_-_Chronic_Absenteeism');
  if (ca) {
    for (const [k, o] of ca.rows) {
      const cur = recs.get(k) ?? recs.set(k, {}).get(k);
      for (const [r, R] of Object.entries(R18)) for (const sx of ['M', 'F']) { const v = o[`${r}_${sx}_7`] ?? o[`SCH_ABSENT_${r}_${sx}`]; if (v !== undefined) { cur[`SCH_ABSENT_${R}_${sx}`] = v; cols.add(`SCH_ABSENT_${R}_${sx}`); } }
    }
  }
  const out = { recs, cols, slugs };
  mergedMemo.clear(); mergedMemo.set(year, out);
  return out;
}
const PLC_ENVS = ['RC80', 'RC79TO40', 'RC39', 'SS', 'RF', 'CF', 'HH', 'PPPS'];
const DIS_CATS = ['AUT', 'DB', 'DD', 'EMN', 'HI', 'MD', 'MR', 'OHI', 'OI', 'SLD', 'SLI', 'TBI', 'VI'];
const up = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toUpperCase(), v]));   // the 2013-14 EDFacts workbooks write Educational_Environment / Disability_Category in mixed case
const edKey = (o) => { const lea = String(o.NCESLEAID ?? o.LEAID ?? '').trim(), sch = String(o.SCHID ?? '').trim(); return /^\d+$/.test(lea) && /^\d+$/.test(sch) ? lea.padStart(7, '0') + sch.padStart(5, '0') : null; };
/**
 * EDFacts files (IDEA data merged into the CRDC): one row per school x environment (Race by Placement) or per school x disability category (Race by Sex by Disability plus LEP).
 * Cells -> PLC_<env>_<race>_M and PLC_TOT_<race>_M (sum of the eight environments), DIS_<cat>_<race>_<sex> and DIS_TOT_<race>_<sex> (sum of the 13 categories). An environment / category without a row
 * for a school present in the file is 0 students; a reserve code in any row makes that school x race cell unknown (-2), never 0.
 */
function edfactsColumns(year, recs, cols) {
  const plc = loadFile(year, 'ID_74_SCH_-_Race_by_Placement');
  if (plc) {
    const sums = new Map(), bad = new Map();
    for (const o0 of plc.all) {
      const o = up(o0); const k = edKey(o); if (!k) continue;
      const s = sums.get(k) ?? sums.set(k, new Map()).get(k), b = bad.get(k) ?? bad.set(k, new Set()).get(k);
      const env = o.EDUCATIONAL_ENVIRONMENT;
      for (const [r, R] of Object.entries(R18)) { const x = known(o[`${r}_RACE_7`]); if (x === null) b.add(`${env}|${R}`); else s.set(`${env}|${R}`, (s.get(`${env}|${R}`) ?? 0) + x); }
    }
    for (const [k, s] of sums) {
      const cur = recs.get(k) ?? recs.set(k, {}).get(k); const b = bad.get(k);
      for (const env of PLC_ENVS) for (const R of Object.values(R18)) { const c = `PLC_${env}_${R}_M`; cur[c] = b.has(`${env}|${R}`) ? '-2' : String(s.get(`${env}|${R}`) ?? 0); cols.add(c); }
      for (const R of Object.values(R18)) { const c = `PLC_TOT_${R}_M`; cur[c] = PLC_ENVS.some((e) => b.has(`${e}|${R}`)) ? '-2' : String(PLC_ENVS.reduce((a, e) => a + (s.get(`${e}|${R}`) ?? 0), 0)); cols.add(c); }
    }
  }
  const sums = new Map(), bad = new Map(); let any = false;
  for (const cat of [...DIS_CATS, 'MISSING']) {
    const f = loadFile(year, `ID_74_SCH_-_Race_by_Sex_by_Disability_plus_LEP_${cat}`); if (!f) continue;
    any = true;
    for (const o0 of f.all) {
      const o = up(o0); const k = edKey(o); if (!k) continue;
      const s = sums.get(k) ?? sums.set(k, new Map()).get(k), b = bad.get(k) ?? bad.set(k, new Set()).get(k);
      for (const [r, R] of Object.entries(R18)) for (const sx of ['M', 'F']) { const x = known(o[`${r}_${sx}_7`]); const key = `${cat}|${R}|${sx}`; if (x === null) b.add(key); else s.set(key, (s.get(key) ?? 0) + x); }
    }
  }
  if (!any) return;
  for (const [k, s] of sums) {
    const cur = recs.get(k) ?? recs.set(k, {}).get(k); const b = bad.get(k);
    for (const R of Object.values(R18)) for (const sx of ['M', 'F']) {
      let tot = 0, anyBad = false;
      for (const cat of DIS_CATS) { const key = `${cat}|${R}|${sx}`, isBad = b.has(key); anyBad = anyBad || isBad; tot += s.get(key) ?? 0; const c = `DIS_${cat}_${R}_${sx}`; cur[c] = isBad ? '-2' : String(s.get(key) ?? 0); cols.add(c); }
      const c = `DIS_TOT_${R}_${sx}`; cur[c] = anyBad ? '-2' : String(tot); cols.add(c);
    }
  }
}
export const dropMerged = () => { mergedMemo.clear(); dropMemo(); };

// ---------- universes and skip patterns
const grades = (rec) => Object.fromEntries(['07', '08', '09', '10', '11', '12'].map((g) => [g, rec[`SCH_GRADE_G${g}`] === 'Yes']));
function inUniverse(rec, univ) {
  if (univ === 'all') return true;
  const has = Object.keys(rec).some((k) => k.startsWith('SCH_GRADE_'));
  if (!has) return false;
  const g = grades(rec);
  if (univ === 'hs') return ['09', '10', '11', '12'].some((x) => g[x]);
  if (univ === 'g78') return g['07'] || g['08'];
  throw new Error('universe ' + univ);
}
const zeroHit = (rec, groups, year) => (groups || []).some((g) => g.length && g.every((c) => condMet(rec, c, year)));
const zeroFor = (spec, prefix, rec, year) => { const z = spec.zero; if (!z) return false; return Array.isArray(z) ? zeroHit(rec, z, year) : zeroHit(rec, z[prefix], year); };
export const resolve = (cands, cols) => cands.find((pl) => pl.every((p) => cols.has(`${p}_BL_M`))) ?? null;

/** school -> { slug: [num, den] | null } or null (not part of the measure's universe / nothing valid) */
function raceFn(spec, year, cols) {
  const pl = resolve(spec.cands, cols);
  const dcands = typeof spec.den === 'string' ? DEN[spec.den] : spec.den;
  const dpl = resolve(dcands, cols);
  if (!pl || !dpl) return null;
  const denZero = typeof spec.den !== 'string';
  return (rec) => {
    const inu = inUniverse(rec, spec.univ);
    const out = {}, cs = {}, ns = {};
    for (const [R, slug] of Object.entries(RACES)) {
      let c = 0;
      for (const p of pl) { const v = raceSum(rec, [p], R, { zero: zeroFor(spec, p, rec, year) ? new Set([p]) : null }); if (v === null) { c = null; break; } c += v; }
      const zd = denZero && pl.some((p) => zeroFor(spec, p, rec, year));
      const n = raceSum(rec, dpl, R, { zero: zd ? new Set(dpl) : null });
      if (c === null || n === null) out[slug] = null; else { out[slug] = [c, n]; cs[slug] = c; ns[slug] = n; }
    }
    const nr = Object.keys(cs).length;
    if (nr === 7) out.all = [Object.values(cs).reduce((a, b) => a + b, 0), Object.values(ns).reduce((a, b) => a + b, 0)];
    else {   // all-race total from the CRDC TOT_ columns; when the file has none, pool the race cells the school reports
      let c = 0;
      for (const p of pl) { const v = totSum(rec, [p], zeroFor(spec, p, rec, year)); if (v === null) { c = null; break; } c += v; }
      const zd = denZero && pl.some((p) => zeroFor(spec, p, rec, year));
      const n = totSum(rec, dpl, zd);
      out.all = c !== null && n !== null ? [c, n] : null;
      if (out.all === null && nr) out.all = [Object.values(cs).reduce((a, b) => a + b, 0), Object.values(ns).reduce((a, b) => a + b, 0)];
    }
    if (Object.values(out).every((v) => v === null)) return null;
    if (!inu && !Object.entries(out).some(([k, v]) => k !== 'all' && v && v[0] > 0)) return null;
    return out;
  };
}
function schFn(spec, year) {
  return (rec) => {
    if (!inUniverse(rec, spec.univ)) return null;
    const a = spec.attr(rec); if (a === null || a === undefined) return null;
    if (!spec.attr_den) return { all: [Number(a), 1] };
    const b = spec.attr_den(rec); return b === null || b === undefined ? null : { all: [Number(a), Number(b)] };
  };
}
function expoFn(spec, year, cols) {
  const dpl = resolve(DEN.enr, cols); if (!dpl) return null;
  return (rec) => {
    if (!inUniverse(rec, spec.univ)) return null;
    const va = spec.attr(rec); if (va === null || va === undefined) return null;
    const out = {}, ns = {};
    for (const [R, slug] of Object.entries(RACES)) { const n = raceSum(rec, dpl, R); out[slug] = n === null ? null : [n * va, n]; if (n !== null) ns[slug] = n; }
    const k = Object.keys(ns).length;
    const sumOut = () => Object.values(out).filter(Boolean).reduce((a, v) => a + v[0], 0);
    if (k === 7) out.all = [sumOut(), Object.values(ns).reduce((a, b) => a + b, 0)];
    else { const n = totSum(rec, dpl); out.all = n === null ? null : [n * va, n]; if (out.all === null && k) out.all = [sumOut(), Object.values(ns).reduce((a, b) => a + b, 0)]; }
    return out;
  };
}

/** the pure aggregation over merged school records */
export function extCore({ spec, year, recs, cols, unitsFor }) {
  const fn = spec.kind === 'race' ? raceFn(spec, year, cols) : spec.kind === 'sch' ? schFn(spec, year) : expoFn(spec, year, cols);
  if (!fn) return { agg: null, why: 'columns_not_in_collection' };
  const agg = new Map(); let valid = 0;
  for (const [k, rec] of recs) {
    const out = fn(rec); if (!out) continue;
    valid++;
    const units = unitsFor(k);
    for (const [slug, v] of Object.entries(out)) if (v) addTo(agg, units, slug, v[0], v[1], true);
  }
  if (!valid) return { agg: null, why: 'no_valid_school' };
  return { agg, valid };
}

/** Map(`level|gid|slug` -> [num, den, nSchools]) of one measure in one collection */
export function deriveExt(year, plan) {
  const { recs, cols } = mergedYear(year);
  const dir = ccdDirectory(COLLECTIONS[year].ccd), geo = siteGeo();
  return extCore({ spec: plan.spec, year, recs, cols, unitsFor: (k) => unitsOf(k, dir, geo) });
}

/** served value of a derived cell */
export function extValue(a, plan, kind) {
  if (!a) return null;
  const [num, den] = a; const spec = plan.spec;
  if (num === 0 && den === 0) return null;   // a race group with no students (and no events) in the unit: the site writes no row
  if (kind === 'count') {
    return { value: num, num, den };   // the unrounded sum: the served value is this sum rounded to its unit (one decimal for FTE, whole dollars / students otherwise), judged within half a unit
  }
  if (den < 100) return { value: null, hidden: den ? 'low_n' : 'zero_population', num, den };
  const v = num / den * spec.scale;
  if (spec.pct_unit === 'percent_0_100' && Math.round(v * 100) / 100 > 100.0001) return { value: null, hidden: 'high_moe', num, den };
  return { value: v, num, den };
}
