'use strict';
/** Builds the census_bls coverage-gap ledger CSV: served shards (state + 93 counties) vs the live source ranges probed by census_bls_probe.cjs and the package generators.
 *  source_first_year = earliest year published inside the 2010+ window (2010 means the source reaches back to 2010 or earlier). */
const fs = require('fs'); const path = require('path');
const served = require('../lib/served.cjs');
const OUT = 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports\\stat-apidata-gaps\\census_bls-gaps.csv';
const RE = /^(saipe_|bls_laus|cbp_|nonemployer_|qwi|abs_|dec_|pep_v2025|nea_civ_cps|nea_voter_turnout_cps|nea_cj_gq|sahie_|demographics\.pep|demographics\.sahie|nea\.qwi|nea_business|nea\.business|lodes_|nea_demographics_sahie)/;
const inv = {};
const add = (level, id, rows) => { for (const r of rows) { if (!RE.test(r.indicator_id)) continue; const k = [r.indicator_id, level, r.race].join('|'); const o = (inv[k] ||= { ind: r.indicator_id, level, race: r.race, geos: new Set(), years: new Set(), val: new Set() }); o.geos.add(id); o.years.add(Number(r.year)); if (!r.suppressed && r.value !== null) o.val.add(Number(r.year)); } };
add('state', '31', served.loadServed('state', '31').rows);
for (const c of served.NE_COUNTIES) { const d = served.loadServed('county', c); if (d) add('county', c, d.rows); }
const rng = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const fmtYears = (ys) => { if (!ys.length) return ''; const out = []; let s = ys[0], p = ys[0]; for (const y of ys.slice(1)) { if (y === p + 1) { p = y; continue; } out.push(s === p ? `${s}` : `${s}-${p}`); s = p = y; } out.push(s === p ? `${s}` : `${s}-${p}`); return out.join(';'); };
// spec: [regex on indicator id, source label, sourceFirst, sourceLast, {levels:{state:..,county:..}}, missingReason(years)->{reason,obtainable,package}]
const PK = { saipe: 'saipe_2010_2014_2025', cbp: 'cbp_nonemployer_2010_2014', laus: 'bls_laus_2010_2014_2025', qwi: 'qwi_2010_2014', sahie: 'sahie_2010_2014', pep: 'pep_2010_2019', dec: 'dec_tenure_2010', lodes: 'lodes_2010_2014' };
const SPECS = [
  [/^saipe_/, 'Census SAIPE timeseries/poverty/saipe', 2010, 2025, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.saipe })],
  [/^bls_laus_/, 'BLS LAUS annual averages (laucnty<YY>.xlsx; LAUST M13)', 2010, 2025, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.laus + (y === 2025 ? ' (rows_replace_served.json: 2025 served as null because the v1 API omits Oct 2025; BLS official annual average exists)' : '') })],
  [/^cbp_/, 'Census County Business Patterns /<yr>/cbp (NAICS 00)', 2010, 2023, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.cbp })],
  [/^nonemployer_/, 'Census Nonemployer Statistics /<yr>/nonemp (NAICS 00)', 2010, 2024, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.cbp })],
  [/^qwi_(avg_employment|avg_monthly_earnings|hires|separations|turnover_rate)$/, 'Census LEHD QWI timeseries/qwi/rh', 2010, 2025, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.qwi })],
  [/^qwi_.*_by_industry$/, 'Census LEHD QWI timeseries/qwi/rh by NAICS sector', 2010, 2025, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: 'NOT BUILT (not reached): 20 sectors x 8 races x 94 geographies x 2 measures x 5 years, ~6,400 API calls, ~300k rows' })],
  [/^sahie_uninsured_under(65|19)_pct$/, 'Census SAHIE timeseries/healthins/sahie', 2010, 2024, (y, o) => (['aian', 'asian', 'nhpi', 'multiracial'].includes(o.race) && y < 2021 ? { reason: 'not_published', obtainable: 'no', package: 'state race groups other than white/black/hispanic are published from 2021 only (RACECAT 4-7 empty 2008-2020)' } : { reason: 'not_pulled', obtainable: 'yes', package: PK.sahie })],
  [/^pep_v2025_population(_share)?$/, 'Census PEP v2025 charv (2020-2025) + v2019 charagegroups (2010-2019)', 2010, 2025, (y) => ({ reason: y < 2020 ? 'stale_vintage' : 'not_pulled', obtainable: 'yes', package: PK.pep + ' (vintage 2019 postcensal; series break at 2020)' })],
  [/^abs_/, 'Census ABS /<vintage>/abscs + absnesd', 2018, 2024, (y) => ({ reason: 'not_published', obtainable: 'no', package: '' })],
  [/^dec_dhc2020_/, 'Census Decennial 2010 SF1 HCT1 / 2020 DHC H4', 2010, 2020, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.dec })],
  [/^dec_pl94171_/, 'Census Decennial PL 94-171 2010/2020', 2010, 2020, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: '' })],
  [/^nea_cj_gq_/, 'Census Decennial group quarters 2010 SF1 / 2020 DHC', 2010, 2020, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: '' })],
  [/^lodes_/, 'LEHD LODES8 NE rac/wac S000 JT00', 2010, 2024, (y) => ({ reason: 'not_pulled', obtainable: 'yes', package: PK.lodes })],
  [/^nea_civ_cps_/, 'Census CPS Voting and Registration Supplement (Nov, even years)', 2010, 2024, (y) => ({ reason: 'suppressed', obtainable: 'no', package: 'fewer than 30 respondents in the race group (rule n<30; row not served)' })],
];
const rows = []; const E = (...a) => rows.push(a.map((x) => (x === null || x === undefined ? '' : String(x).includes(',') || String(x).includes(';') && false ? `"${x}"` : x)));
for (const o of Object.values(inv).sort((a, b) => (a.ind + a.level + a.race).localeCompare(b.ind + b.level + b.race))) {
  const spec = SPECS.find((s) => s[0].test(o.ind));
  const ys = [...o.years].sort((a, b) => a - b); const vs = [...o.val].sort((a, b) => a - b);
  if (!spec) continue;
  const [, src, sf, sl, why] = spec;
  const expect = rng(Math.max(sf, 2010), sl);
  // annual series only publish even-year CPS and 2010/2020 decennial
  let exp = expect;
  if (/^nea_civ_cps_/.test(o.ind)) exp = expect.filter((y) => y % 2 === 0);
  if (/pooled_midterm/.test(o.ind)) exp = [2022]; if (/pooled_presidential/.test(o.ind)) exp = [2024];
  if (/^(dec_|nea_cj_gq)/.test(o.ind)) exp = [2010, 2020];
  if (/^dec_pl94171_population_change/.test(o.ind)) exp = [2020];
  if (/^abs_/.test(o.ind) && o.level === 'county') exp = rng(2022, 2024);
  if (/^pep_v2025_population_share$/.test(o.ind) && o.race === 'all') exp = [];
  if (/^dec_dhc2020/.test(o.ind) && o.race === 'other' && false) exp = exp;
  const missing = exp.filter((y) => !o.years.has(y));
  const reasons = {}; for (const y of missing) { const w = why(y, o); const k = w.reason + '|' + w.obtainable + '|' + w.package; (reasons[k] ||= []).push(y); }
  const sfy = exp.length ? exp[0] : sf; const sly = exp.length ? exp[exp.length - 1] : sl;
  if (!missing.length) { E(o.ind, o.ind, src, o.level, o.race, sfy, sly, ys[0], ys[ys.length - 1], '', 'complete', 'n/a', ''); continue; }
  for (const [k, yrs] of Object.entries(reasons)) { const [reason, obt, pkg] = k.split('|'); E(o.ind, o.ind, src, o.level, o.race, sfy, sly, ys[0], ys[ys.length - 1], fmtYears(yrs), reason, obt, pkg); }
}
// county-level served rows that exist at place/tract/zcta (LODES, DHC) and other items not represented in the state+county inventory
const X = (...a) => E(...a);
const lodesRaces = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic'];
for (const lvl of ['tract', 'place', 'zcta']) for (const ind of ['lodes_jobs_by_residence', 'lodes_jobs_by_workplace']) X(ind, ind, 'LEHD LODES8 NE rac/wac (blocks -> ' + lvl + ')', lvl, 'all 8 slugs', 2010, 2024, 2015, 2024, '2010-2014', 'not_pulled', 'yes', PK.lodes + ' (rows_' + lvl + '.json)');
for (const lvl of ['tract', 'place', 'zcta']) for (const ind of ['dec_dhc2020_households', 'dec_dhc2020_homeownership_rate']) X(ind, ind, 'Census Decennial 2010 SF1 HCT1', lvl, 'all', 2010, 2020, 2020, 2020, '2010', 'boundary_change', 'manual', 'tract/ZCTA/place geographies changed between 2010 and 2020; needs a 2010-2020 relationship-file crosswalk (not reached)');
for (const ind of ['lodes_jobs_by_residence', 'lodes_jobs_by_workplace']) X(ind, ind, 'LEHD LODES8', 'all', 'other', 2010, 2024, '', '', '2010-2024', 'not_published', 'no', 'LODES tabulates no "other"/some-other-race group (CR06 absent in LODES8)');
X('lodes_jobs_by_*', 'lodes_jobs_by_*', 'LEHD LODES8 NE', 'county', 'all', 2015, 2024, 2015, 2024, '2025', 'not_published', 'no', 'LODES8 Nebraska newest year is 2024 (probed 2025: not published)');
X('qwi_*', 'qwi_*', 'Census LEHD QWI', 'state;county', 'all 8 slugs', 2010, 2025, 2015, 2025, '2026-Q1..', 'not_published', 'no', 'newest annual value 2025; 2026-Q1 is partial (EarnS null) and annual needs 4 quarters');
X('nea_demographics_sahie_2023', 'nea_demographics_sahie_2023', 'Census SAHIE county age x sex x income grid (96 categories)', 'county', 'all', 2010, 2024, 2023, 2023, '2010-2022;2024', 'not_pulled', 'yes', 'NOT BUILT (not reached): ~96 categories x 93 counties x 14 years, one id served for 2023 only');
X('nea_voter_turnout_cps', 'nea_voter_turnout_cps', 'Census CPS Voting Supplement 1994-2006 (legacy ids)', 'state', 'asian;hispanic;aian;nhpi;multiracial', 1994, 2006, '', '', '1994-2006 (even years)', 'not_pulled', 'yes', 'NOT BUILT (not reached): pre-2008 microdata use PERACE/PRCITSHP variable names; legacy series serves black/white only; Black turnout n<30 in 1996/1998');
X('nea_civ_cps_*', 'nea_civ_cps_*', 'Census CPS Voting Supplement', 'state', 'all 8 slugs', 2010, 2026, 2008, 2024, '2026', 'not_published', 'no', 'Nov 2026 CPS supplement microdata are released in 2027');
X('nea_business_revenue_per_firm_all', 'nea_business_revenue_per_firm_all', 'Census SBO 2012 /data/2012/sbo/cs', 'county', 'all 9 slugs', 2012, 2012, 2012, 2012, '90 counties', 'not_pulled', 'yes', 'sbo_business_revenue_nominal (county rows: 3 of 93 served; package built by an earlier pass)');
X('nea_business_revenue_per_firm_all', 'nea_business_revenue_per_firm_all', 'Census SBO 2007 / 2017-2022', 'state;county', 'all', 2007, 2022, 2007, 2022, '2007 (not in API);2017-2022', 'not_published', 'manual', 'SBO 2007: data.census.gov bulk files only; no SBO after 2012 (replaced by ABS)');
X('abs_*', 'abs_*', 'Census ABS /<vintage>/abscs', 'state;county', 'all 7 slugs', 2018, 2025, 2018, 2024, '2025', 'not_published', 'no', 'ABS 2025 vintage returns 404; county race detail published for vintages 2022-2024 only ("unknown geography hierarchy" for 2018-2021)');
X('abs_*', 'abs_*', 'Census ABS', 'county', 'all 7 slugs', 2018, 2021, 2022, 2024, '2018-2021', 'not_published', 'no', '');
X('cbp_*', 'cbp_*', 'Census CBP /2024/cbp', 'state;county', 'all', 2010, 2024, 2015, 2023, '2024', 'not_published', 'no', 'CBP 2024 returns 404 (newest published 2023)');
X('nonemployer_*', 'nonemployer_*', 'Census Nonemployer /2025/nonemp', 'state;county', 'all', 2010, 2025, 2015, 2024, '2025', 'not_published', 'no', 'Nonemployer 2025 returns 404 (newest published 2024)');
X('cbp_* / nonemployer_* NAICS detail', 'cbp_*', 'Census CBP/Nonemployer NAICS 2-digit sectors', 'state;county', 'all', 2010, 2023, '', '', '2010-2023', 'not_pulled', 'yes', 'NOT BUILT (not reached): only NAICS 00 (all sectors) is served; sector detail is published');
X('sahie_*', 'sahie_*', 'Census SAHIE /2025', 'state;county', 'all', 2010, 2025, 2015, 2024, '2025', 'not_published', 'no', 'SAHIE 2025 returns empty (newest 2024)');
X('saipe_*', 'saipe_*', 'Census SAIPE time=2026', 'state;county', 'all', 2010, 2026, 2015, 2024, '2026', 'not_published', 'no', 'SAIPE 2026 returns empty (newest 2025)');
X('bls_laus_*', 'bls_laus_*', 'BLS LAUS', 'state;county', 'all', 2010, 2026, 2015, 2025, '2026', 'not_published', 'no', 'annual 2026 requires Dec 2026 data (published ~Mar 2027); monthly 2026 values exist');
X('bls_laus_labor_force;bls_laus_unemployment_rate', 'bls_laus_*', 'BLS LAUS state series (LASST seasonally adjusted vs official LAUST M13)', 'state', 'all', 2015, 2024, 2015, 2024, '', 'complete', 'n/a', 'served state labor force differs from the official annual average by 3-155 persons (rate equal); 11 county rates differ by 0.2 pt; see bls_laus_2010_2014_2025/rows_replace_served.json');
X('pep_*', 'pep_*', 'Census PEP', 'county', 'all', 2010, 2025, 2020, 2025, 'under-18 by race (county)', 'not_published', 'no', 'county age detail by race is 5-year ranges only (10-14/15-19 straddle 18); ACS B01001A-I is the true-0-17 source (stat-census)');
X('demographics.pep_pct_*', 'demographics.pep_pct_*', 'Census PEP charv', 'state;county', 'all', 2010, 2025, 2025, 2025, '2010-2024', 'not_pulled', 'yes', 'pep_race_alone_legacy (2020-2025, earlier pass); 2010-2019 age detail needs vintage 2019 charagegroups AGEGROUP codes (not reached)');
const header = 'series_id,indicator_id,source,geo_level,race,source_first_year,source_last_year,served_first_year,served_last_year,years_missing,reason_missing,obtainable,package';
const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, header + '\n' + rows.map((r) => r.map(q).join(',')).join('\n') + '\n');
const gaps = rows.filter((r) => r[10] !== 'complete'); console.log('ledger rows', rows.length, 'with gaps', gaps.length, 'complete', rows.length - gaps.length);
const byPkg = {}; for (const r of gaps) { const k = r[11] + '|' + String(r[12]).split(' ')[0]; byPkg[k] = (byPkg[k] || 0) + 1; } console.log(byPkg);
