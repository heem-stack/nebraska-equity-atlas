'use strict';
/**
 * Package 3 step B: turn population_basis_<vintage>.json (from build_population_basis.cjs) into corrections.json
 * for public/data/legislation_legislator_demographics.json (rows keyed by `group`, field population_pct).
 * Usage: node build_population_package.cjs <scratchDir> <pkgDir> <vintage> [suffix]
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const [SCR, PKG, Y, SUFFIX = ''] = process.argv.slice(2);
const live = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'legislation_legislator_demographics.json'), 'utf8'));
const pb = JSON.parse(fs.readFileSync(path.join(SCR, `population_basis_${Y}.json`), 'utf8'));
const { est, moe, pct } = pb;
const round1 = (x) => Math.round(x * 10) / 10;
const moePct = (_n, numMoe, den) => (numMoe / den) * 100; // the state total is a controlled estimate (annotation -555555555, no MOE), so the share MOE is moe(part)/total
const MAP = {
  'White / Caucasian': { v: pct.white_nh, m: moePct(0, moe.white_nh, est.total), basis: 'White alone, not Hispanic or Latino (B03002_003)' },
  'Black / African American': { v: pct.black_nh, m: moePct(0, moe.black_nh, est.total), basis: 'Black or African American alone, not Hispanic or Latino (B03002_004)' },
  'Hispanic / Latino': { v: pct.hispanic, m: moePct(0, moe.hispanic, est.total), basis: 'Hispanic or Latino of any race (B03002_012)' },
  'Asian / Asian American': { v: pct.asian_nh, m: moePct(0, moe.asian_nh, est.total), basis: 'Asian alone, not Hispanic or Latino (B03002_006)' },
  'Native Hawaiian / Pacific Islander': { v: pct.nhpi_nh, m: moePct(0, moe.nhpi_nh, est.total), basis: 'Native Hawaiian and Other Pacific Islander alone, not Hispanic or Latino (B03002_007)' },
  'American Indian / Alaska Native': { v: pct.aian_nh, m: moePct(0, moe.aian_nh, est.total), basis: 'American Indian and Alaska Native alone, not Hispanic or Latino (B03002_005)' },
  'Multiracial / Other': { v: pct.two_plus_nh + pct.other_alone_nh, m: Math.sqrt(moe.two_plus_nh ** 2 + moe.other_alone_nh ** 2) / est.total * 100, basis: 'Two or more races (B03002_009) plus Some other race alone (B03002_008), not Hispanic or Latino' },
};
const corrections = [];
let sum1 = 0, sumExact = 0;
for (const r of live) {
  const m = MAP[r.group];
  if (!m) { if (r.group !== 'NE State Average' && r.group !== 'No Data') throw new Error('unmapped group ' + r.group); continue; }
  const nv = round1(m.v); sum1 += nv; sumExact += m.v;
  if (nv === r.population_pct) continue; // already equal at the file's 1-decimal precision
  corrections.push({
    file: 'legislation_legislator_demographics.json', key: { group: r.group }, field: 'population_pct', old_value: r.population_pct, new_value: nv,
    new_value_exact: +m.v.toFixed(3), moe_90_pct_points: +m.m.toFixed(3),
    source: `Census ${pb.vintage} B03002, Nebraska state:31 (api.census.gov/data/${Y}/acs/acs5)`,
    evidence: `${m.basis}: estimate / B03002_001E total ${est.total} = ${m.v.toFixed(3)}%; the eight mutually exclusive B03002 parts sum to the total (${pb.partsSumEqualsTotal})`,
  });
}
fs.mkdirSync(PKG, { recursive: true });
fs.writeFileSync(path.join(PKG, `corrections${SUFFIX}.json`), JSON.stringify(corrections, null, 1));
const replacement = live.map((r) => (MAP[r.group] ? { ...r, population_pct: round1(MAP[r.group].v) } : r));
const meta = { population_basis: `Share of the Nebraska resident population in mutually exclusive race/ethnicity categories, ${pb.vintage}, table B03002 (Hispanic or Latino origin by race). The six race rows are non-Hispanic (White alone, Black alone, AIAN alone, Asian alone, NHPI alone, Two or more races plus Some other race alone); Hispanic is any race. Rows sum to 100%.`, vintage: pb.vintage, table: 'B03002', geography: 'Nebraska', sum_of_rounded_rows_pct: +sum1.toFixed(1), sum_of_exact_rows_pct: +sumExact.toFixed(6), legislature_basis: 'NCSL 2020 snapshot incl. "No Data 22%" - NOT verified (no API); keep flagged' };
fs.writeFileSync(path.join(PKG, `replacement_legislation_legislator_demographics${SUFFIX}.json`), JSON.stringify(replacement, null, 1));
fs.writeFileSync(path.join(PKG, `basis${SUFFIX}.json`), JSON.stringify(meta, null, 1));
fs.writeFileSync(path.join(PKG, `acs_raw_b03002_${Y}.json`), JSON.stringify({ vintage: pb.vintage, est, moe, pct, total_is_controlled_estimate_no_moe: moe.total < 0 }, null, 1));
console.log(Y, 'corrections', corrections.length, 'sum rounded', sum1.toFixed(1), 'sum exact', sumExact.toFixed(6), 'totalMOE', moe.total);
