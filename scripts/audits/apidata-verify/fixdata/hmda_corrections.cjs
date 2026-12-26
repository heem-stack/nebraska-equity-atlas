'use strict';
/**
 * Package hmda_corrections:
 *  (a) mortgage_denial_rate 2022 race relabel (values verified against CFPB HMDA Data Browser aggregations)
 *  (b) cfpb_hmda_mortgage_denial_rate_ne_2024 small-n suppression (rule of scripts/data-pull/housing/hmda.mjs: decisions < 100)
 *  (c) economics.hmda_home_purchase_denial_race_<year> for every HMDA year 2018-2025 with the correct all-applicant total
 */
const { http, served, round, row, writePackage, servedValue } = require('./_common.cjs');
const B = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations';
const CSV = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/csv';
const RACES = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
const REV = Object.fromEntries(Object.entries(RACES).map(([g, v]) => [v, g]));
const SRC = 'CFPB/FFIEC HMDA Data Browser API (ffiec.cfpb.gov/v2/data-browser-api)';
const evidence = [];

async function pullState(year) {
  const out = {};
  const put = (g, a) => { (out[g] = out[g] || {})[a.actions_taken] = a.count; };
  const base = { states: 'NE', years: year, actions_taken: '1,2,3' };
  for (const a of (await http.get(B, { params: base })).aggregations) put('all', a);
  for (const a of (await http.get(B, { params: { ...base, ethnicities: 'Hispanic or Latino' } })).aggregations) put('hispanic', a);
  for (const a of (await http.get(B, { params: { ...base, races: Object.values(RACES).join(',') } })).aggregations) if (REV[a.races]) put(REV[a.races], a);
  return out;
}
const dec = (d) => (d ? (d[1] || 0) + (d[2] || 0) + (d[3] || 0) : 0);

(async () => {
  const files = {};
  // ---------- (a) 2022 ----------
  const d22 = await pullState(2022);
  const legacy22 = served.rowsFor('state', '31', 'mortgage_denial_rate');
  // fold file carries numerator/denominator of the served rows; compare by value
  const relabel = { aian: 'aian', black: 'black', hispanic: 'hispanic', white: 'white', other: 'asian', multiracial: 'nhpi', people_of_color: 'multiracial' };
  const rowsA = []; const map = [];
  for (const lr of legacy22) {
    const g = relabel[lr.race];
    const d = d22[g]; const n = d[3] || 0; const den = dec(d); const v = round(n / den, 4);
    const ok = Math.abs(v - lr.value) <= 0.00005;
    map.push({ served_race: lr.race, served_value: lr.value, correct_race: g, api_numerator: n, api_denominator: den, api_value: v, value_matches_served: ok });
    const sup = den < 100;
    rowsA.push(row({
      indicator_id: 'mortgage_denial_rate', indicator: 'Mortgage denial rate (2022)', domain: 'housing', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska',
      race_group: g, year: 2022, value: v, unit: 'proportion', numerator: n, denominator: den, suppressed: sup, suppression_reason: sup ? 'denominator ' + den + ' < 100' : null,
      quality_flag: g === 'hispanic' ? 'hmda_applicant_ethnicity_any_race;overlaps_race_rows' : 'hmda_applicant_race_any_ethnicity;relabelled_from_' + lr.race, source: SRC + ' aggregations, states=NE years=2022 actions_taken=1,2,3; denied/(originated+approved-not-accepted+denied)', vintage: '2022',
    }));
  }
  const allRow22 = (() => { const d = d22.all; const n = d[3], den = dec(d); return row({ indicator_id: 'mortgage_denial_rate', indicator: 'Mortgage denial rate (2022)', domain: 'housing', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska', race_group: 'all', year: 2022, value: round(n / den, 4), unit: 'proportion', numerator: n, denominator: den, suppressed: false, quality_flag: 'all_applicants_incl_joint_and_race_not_available;addition_not_in_served_series', source: SRC + ' aggregations, states=NE years=2022', vintage: '2022' }); })();
  files['rows.json'] = null; // filled below
  evidence.push({ part: 'a', map, all2022: { n: allRow22.numerator, d: allRow22.denominator, v: allRow22.value } });

  // ---------- (b) cfpb 2024 ----------
  const d24 = await pullState(2024);
  const rowsB = [];
  const legacy24 = served.rowsFor('state', '31', 'cfpb_hmda_mortgage_denial_rate_ne_2024');
  const mapB = [];
  for (const lr of legacy24) {
    const d = d24[lr.race]; const n = d[3] || 0; const den = dec(d); const v = round((100 * n) / den, 2); const sup = den < 100;
    mapB.push({ race: lr.race, served: lr.value, served_suppressed: lr.suppressed, api_numerator: n, api_decisions: den, api_value: v, matches: Math.abs(v - lr.value) <= 0.005, should_suppress: sup });
    rowsB.push(row({
      indicator_id: 'cfpb_hmda_mortgage_denial_rate_ne_2024', indicator: 'Mortgage denial rate', domain: 'housing', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska',
      race_group: lr.race, year: 2024, value: v, unit: 'percent', numerator: n, denominator: den, suppressed: sup, suppression_reason: 'low_n',
      quality_flag: 'hmda_applicant_race_any_ethnicity;suppressed_when_decisions_lt_100_same_rule_as_hmda_denial_rate', source: SRC + ' aggregations, states=NE years=2024 actions_taken=1,2,3', vintage: '2024',
    }));
  }
  evidence.push({ part: 'b', mapB });

  // ---------- (c) home purchase, all HMDA years ----------
  const hp = [];
  const YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  const LBL = { 2024: 'Home purchase loan denial rate', 2025: 'Home purchase loan denial rate (2025)' };
  const SLUG = { 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Black or African American': 'black', 'Native Hawaiian or Other Pacific Islander': 'nhpi', White: 'white', '2 or more minority races': 'multiracial' };
  const compare = [];
  for (const y of YEARS) {
    const t = await http.get(CSV, { params: { states: 'NE', years: y, loan_purposes: 1, actions_taken: '1,3' }, raw: true, timeoutMs: 300000 });
    const L = t.split(/\r?\n/); const H = L[0].split(','); const ir = H.indexOf('derived_race'), ie = H.indexOf('derived_ethnicity'), ia = H.indexOf('action_taken'), ip = H.indexOf('loan_purpose');
    const cnt = {}; const bump = (g, a) => { (cnt[g] = cnt[g] || { 1: 0, 3: 0 })[a]++; };
    let nrows = 0;
    for (const l of L.slice(1)) {
      if (!l) continue; const f = l.split(','); if (f[ip] !== '1') continue; nrows++;
      const a = f[ia]; bump('all', a); if (SLUG[f[ir]]) bump(SLUG[f[ir]], a); if (f[ie] === 'Hispanic or Latino') bump('hispanic', a);
    }
    // cross-check the all-applicant total against the aggregations endpoint (loan_purposes=1, actions 1,3)
    const ag = (await http.get(B, { params: { states: 'NE', years: y, loan_purposes: 1, actions_taken: '1,3' } })).aggregations;
    const a1 = ag.find((x) => x.actions_taken === '1').count, a3 = ag.find((x) => x.actions_taken === '3').count;
    if (a1 !== cnt.all[1] || a3 !== cnt.all[3]) throw new Error(`CSV vs aggregation mismatch ${y}: ${cnt.all[1]}/${cnt.all[3]} vs ${a1}/${a3}`);
    for (const g of ['all', 'white', 'black', 'asian', 'aian', 'nhpi', 'multiracial', 'hispanic']) {
      const c = cnt[g]; if (!c) continue; const den = c[1] + c[3]; if (den === 0) continue;
      const v = (100 * c[3]) / den; const sup = g !== 'all' && den < 100;
      const rr = row({
        indicator_id: `economics.hmda_home_purchase_denial_race_${y}`, indicator: LBL[y] || `Home purchase loan denial rate (${y})`, domain: 'housing', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska',
        race_group: g, year: y, value: round(v, 6), unit: 'percent', numerator: c[3], denominator: den, suppressed: sup, suppression_reason: 'low_n',
        quality_flag: (g === 'all' ? 'all_applicants_incl_joint_and_race_not_available;correct_total_not_group_mean' : g === 'hispanic' ? 'hmda_applicant_ethnicity_any_race;overlaps_race_rows;addition' : 'hmda_applicant_race_any_ethnicity') + ';basis_home_purchase_denied/(originated+denied)_excludes_approved_not_accepted;suppressed_when_decided_lt_100',
        source: SRC + ' csv view, states=NE years=' + y + ' loan_purposes=1 actions_taken=1,3 (cross-checked to aggregations)', vintage: String(y),
      });
      const sv = servedValue('state', '31', `economics.hmda_home_purchase_denial_race_${y}`, g, y);
      compare.push({ year: y, race: g, num: c[3], den, value: round(v, 6), served: sv ? sv.value : 'ABSENT', served_suppressed: sv ? sv.suppressed : null, equal: sv && sv.value !== null ? Math.abs(sv.value - v) < 1e-5 : false });
      hp.push({ r: rr, existing: !!sv });
    }
  }
  evidence.push({ part: 'c', compare });

  const rowsC = hp.filter((x) => x.existing).map((x) => x.r);
  const addC = hp.filter((x) => !x.existing).map((x) => x.r);
  const rows = [...rowsA, ...rowsB, ...rowsC];
  const additions = [allRow22, ...addC];
  writePackage('hmda_corrections', { 'rows.json': rows, 'rows_additions.json': additions, 'evidence.json': evidence });
  console.log('rows', rows.length, 'additions', additions.length);
  console.log(JSON.stringify(evidence[0].map)); console.log(JSON.stringify(evidence[1].mapB));
  console.table(compare);
})().catch((e) => { console.error(e.message); process.exit(1); });
