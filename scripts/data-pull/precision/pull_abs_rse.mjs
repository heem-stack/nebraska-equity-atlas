// a2 / a3 / a5: Annual Business Survey (ABS) and Survey of Business Owners (SBO 2012) precision fields (work package S1).
// Route (Census API, documented): api.census.gov/data/<year>/abscs  (employer firms: FIRMPDEMP, EMP, PAYANN, RCPPDEMP each with a published
//   relative standard error <VAR>_S in percent) and api.census.gov/data/2012/sbo/cs (RCPALL_S, FIRMALL_S).
//   moe(90%) = 1.645 x RSE/100 x estimate  (ABS methodology: the RSE is the standard error as a percent of the estimate).
//   A share of two counts (race-group firms / all firms; the group is a subset of all firms) uses the ACS-handbook proportion formula
//   on the two derived margins (approximate: ignores covariance) -> moe_basis handbook_derived. A ratio (receipts per firm) uses the
//   ratio formula -> handbook_derived.
// Reconciliation: a cell is staged only when the API value reproduces the served value exactly (counts, $1,000 conversions) or to 2 decimals (shares).
// NES-D (absnesd FIRMNOPD / RCPNOPD) publishes NO relative standard error: those series are reported as flagged-honest, not guessed.
// Output: <stage>/abs/<series>.p2v1.json, abs-summary.csv, abs-not-staged.csv, abs-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, tbl, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl, PUBLIC_DATA } from './_lib.mjs';

const a = parseArgs();
const OUT = 'abs';
const MAP = { all: ['00', '001'], white: ['30', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], hispanic: ['00', '020'] };
const csv = (rows) => rows.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const pulledAt = { min: null, max: null }; const urls = new Set();
const track = (r, u) => { if (r.fetched_at) { if (!pulledAt.min || r.fetched_at < pulledAt.min) pulledAt.min = r.fetched_at; if (!pulledAt.max || r.fetched_at > pulledAt.max) pulledAt.max = r.fetched_at; } urls.add(sanitizeUrl(u)); };
const num = (x) => (x === null || x === undefined || x === '' ? null : (Number.isFinite(Number(x)) ? Number(x) : null));

async function absRows(vint, geo) {
  const nv = vint < 2022 ? 'NAICS2017' : 'NAICS2022';
  const get = `NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,FIRMPDEMP,FIRMPDEMP_F,FIRMPDEMP_S,EMP,EMP_F,EMP_S,PAYANN,PAYANN_F,PAYANN_S,RCPPDEMP,RCPPDEMP_F,RCPPDEMP_S,${nv}`;
  const forq = geo === 'state' ? 'for=state:31' : geo === 'county' ? 'for=county:*&in=state:31' : 'for=economic%20place:*&in=state:31';
  const u = `https://api.census.gov/data/${vint}/abscs?get=${get}&${forq}&${nv}=00`;
  const r = await getCached(u, { family: 'census-abs', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  if (!r) return null;
  track(r, u);
  return tbl(r.body).filter((x) => x.SEX === '001' && x.VET_GROUP === '001');
}
function placeBridge() {
  const j = JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  return new Map(j.map((b) => [b.place_fips, b]));
}
const SERIES = {
  abs_employer_firms: { v: 'FIRMPDEMP', s: 'FIRMPDEMP_S', f: 'FIRMPDEMP_F', mult: 1 },
  abs_employer_firm_employment: { v: 'EMP', s: 'EMP_S', f: 'EMP_F', mult: 1 },
  abs_employer_firm_payroll: { v: 'PAYANN', s: 'PAYANN_S', f: 'PAYANN_F', mult: 1000 },
  abs_employer_firm_receipts: { v: 'RCPPDEMP', s: 'RCPPDEMP_S', f: 'RCPPDEMP_F', mult: 1000 },
};
const ids = ['abs_employer_firm_share', ...Object.keys(SERIES)];
const FILES = ['geo_indicators_economics_abs_state_county_2018_2024.json', 'geo_indicators_econdev_abs_state_county_place_2017_2024.json'];
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'moe'])), Object.fromEntries(ids.map((i) => [i, FILES])));

// ----- pull each needed (vintage, geography) once
const need = new Set();
for (const id of ids) for (const c of inv[id].missing) need.add(c.year + '|' + c.level);
const cache = new Map();
const bridge = placeBridge();
for (const k of [...need].sort()) {
  const [y, lv] = k.split('|');
  const rows = await absRows(Number(y), lv);
  if (!rows) { cache.set(k, null); continue; }
  const by = new Map();
  for (const r of rows) {
    let gid;
    if (lv === 'state') gid = '31'; else if (lv === 'county') gid = '31' + r.county;
    else { const ec = r['economic place'] || r.place || ''; const f7 = ec ? '31' + ec.slice(-5) : null; const b = f7 ? bridge.get(f7) : null; gid = b ? b.city_id : null; }
    if (!gid) continue;
    by.set(`${gid}|${r.RACE_GROUP}|${r.ETH_GROUP}`, r);
  }
  cache.set(k, by);
}
console.log('pulled', need.size, 'vintage-geographies; requests', stats.requests, 'cached', stats.cached);

const summary = [['series', 'cells_missing', 'staged_with_moe', 'no_rse_published', 'value_mismatch', 'no_estimate', 'source_flag_withheld', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'race_group', 'reason', 'served_value', 'recomputed_value']];
const r2 = (x) => Math.round(x * 100) / 100;
const MOE = (v, rse) => 1.645 * v * rse / 100;
for (const id of ids) {
  const rows = []; const cnt = { miss: inv[id].missing.length, ok: 0, norse: 0, mism: 0, noest: 0, flag: 0 };
  for (const c of inv[id].missing) {
    const by = cache.get(c.year + '|' + c.level);
    const [rg, eg] = MAP[c.race] ?? [];
    const row = by?.get(`${c.gid}|${rg}|${eg}`);
    if (!row) { cnt.noest++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_estimate_in_api', c.value, '']); continue; }
    if (id === 'abs_employer_firm_share') {
      const tot = by.get(`${c.gid}|00|001`);
      const n = num(row.FIRMPDEMP), d = tot ? num(tot.FIRMPDEMP) : null;
      const sn = num(row.FIRMPDEMP_S), sd = tot ? num(tot.FIRMPDEMP_S) : null;
      if (n === null || !d) { cnt.flag++; notStaged.push([id, c.level, c.gid, c.year, c.race, `source_flag_${row.FIRMPDEMP_F ?? 'withheld'}`, c.value, '']); continue; }
      const val = r2(100 * n / d);
      if (Math.abs(val - c.value) > 0.0051 || (c.numerator !== null && c.numerator !== n) || (c.denominator !== null && c.denominator !== d)) { cnt.mism++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'value_mismatch', c.value, val]); continue; }
      if (sn === null || sd === null) { cnt.norse++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'rse_not_published', c.value, '']); continue; }
      const Mn = MOE(n, sn), Md = MOE(d, sd), p = n / d;
      const rad = Mn ** 2 - p ** 2 * Md ** 2;
      const moe = 100 * (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(Mn ** 2 + p ** 2 * Md ** 2)) / d;
      rows.push([c.level, c.gid, c.year, c.race, c.value, Math.round(moe * 10000) / 10000, n, d, 'handbook_derived', sn, sd]);
      cnt.ok++;
    } else {
      const S = SERIES[id];
      let v = num(row[S.v]);
      if (v !== null) v *= S.mult;
      if (v === null) { cnt.flag++; notStaged.push([id, c.level, c.gid, c.year, c.race, `source_flag_${row[S.f] ?? 'withheld'}`, c.value, '']); continue; }
      if (v !== c.value) { cnt.mism++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'value_mismatch', c.value, v]); continue; }
      const rse = num(row[S.s]);
      if (rse === null) { cnt.norse++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'rse_not_published', c.value, '']); continue; }
      rows.push([c.level, c.gid, c.year, c.race, c.value, Math.round(MOE(v, rse) * 100) / 100, null, null, 'published', rse, null]);
      cnt.ok++;
    }
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' moe is the 90 percent margin: 1.645 x relative standard error (published, percent) x estimate. moe_basis published = single-estimate margin from the published RSE; handbook_derived = share of two counts from the two margins (proportion formula, covariance ignored). rse_percent_num / rse_percent_den are the published relative standard errors used.',
      series: id, version: 'p2v1', moe_level: 90, source: 'api.census.gov /data/<year>/abscs (Annual Business Survey, Company Summary)',
      source_url_template: 'https://api.census.gov/data/<year>/abscs?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,FIRMPDEMP,FIRMPDEMP_F,FIRMPDEMP_S,EMP,EMP_F,EMP_S,PAYANN,PAYANN_F,PAYANN_S,RCPPDEMP,RCPPDEMP_F,RCPPDEMP_S,NAICS<2017|2022>&for=<state|county|economic place>&NAICS<2017|2022>=00',
      vintages: [...new Set(rows.map((x) => x[2]))].sort(), pulled_at_min: pulledAt.min, pulled_at_max: pulledAt.max, staged_at: nowIso(),
      fills: { series: id, field: 'moe', cells: rows.length }, generated_by: 'scripts/data-pull/precision/pull_abs_rse.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'moe', 'numerator', 'denominator', 'moe_basis', 'rse_percent_num', 'rse_percent_den'], rows, { sub: OUT });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.norse, cnt.mism, cnt.noest, cnt.flag, file, sha]);
}

// ----- SBO 2012 (api.census.gov/data/2012/sbo/cs): RCPALL / FIRMALL with published RSE -> receipts per firm (ratio) margin
async function sbo2012(geo) {
  const forq = geo === 'state' ? 'for=state:31' : geo === 'county' ? 'for=county:*&in=state:31' : 'for=place:*&in=state:31';
  const u = `https://api.census.gov/data/2012/sbo/cs?get=NAME,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,RCPSZFI,NAICS2012,RCPALL,RCPALL_S,FIRMALL,FIRMALL_S&${forq}&NAICS2012=00`;
  const r = await getCached(u, { family: 'census-sbo', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  if (!r) return null;
  track(r, u);
  return tbl(r.body).filter((x) => x.SEX === '001' && x.VET_GROUP === '001' && x.RCPSZFI === '001');
}
{
  const id = 'nea_business_revenue_per_firm_all';
  const invB = inventoryBatch({ [id]: 'moe' }, { [id]: ['geo_indicators_economics_business_revenue_allfirms.json'] })[id];
  // race mapping as verified by scripts/audits/apidata-verify/sources/census_nonacs_sbo.cjs; the served 2012 values are in constant 2022 dollars (CPI-U 292.655 / 229.594), so the margin is scaled by the same factor
  const SBO_MAP = { all: ['96', '001'], white: ['92', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], multiracial: ['80', '001'], people_of_color: ['90', '001'], hispanic: ['00', '020'] };
  const CPI = 292.655 / 229.594;
  const geoRows = {};
  for (const lv of ['state', 'county', 'place']) geoRows[lv] = (await sbo2012(lv)) ?? [];
  // dollars: the served value is NOMINAL; verify by the ratio RCPALL*1000/FIRMALL rounded to the served precision
  const rows = []; const cnt = { miss: invB.missing.length, ok: 0, y2007: 0, nomatch: 0 };
  for (const c of invB.missing) {
    if (c.year !== 2012) { cnt.y2007++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'vintage_not_served_by_census_api(2007 SBO has no API dataset)', c.value, '']); continue; }
    const pair = SBO_MAP[c.race];
    const list = geoRows[c.level] ?? [];
    const row = pair ? list.find((r) => r.RACE_GROUP === pair[0] && r.ETH_GROUP === pair[1] && (c.level === 'state' ? true : c.level === 'county' ? '31' + r.county === c.gid : false)) : null;
    if (!row) { cnt.nomatch++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_matching_sbo_2012_cell_or_race_mapping_not_established', c.value, '']); continue; }
    const rc = num(row.RCPALL), fi = num(row.FIRMALL), sr = num(row.RCPALL_S), sf = num(row.FIRMALL_S);
    if (rc === null || !fi) { cnt.nomatch++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'sbo_cell_withheld', c.value, '']); continue; }
    const val = rc * 1000 / fi * CPI;
    if (Math.abs(val / c.value - 1) > 2e-4) { cnt.nomatch++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'value_mismatch(not reproduced by RCPALL*1000/FIRMALL*CPI factor)', c.value, Math.round(val)]); continue; }
    if (sr === null || sf === null) { notStaged.push([id, c.level, c.gid, c.year, c.race, 'rse_not_published', c.value, '']); continue; }
    const Mr = MOE(rc * 1000, sr), Mf = MOE(fi, sf), R = val;
    const moe = CPI * Math.sqrt(Mr ** 2 + (R / CPI) ** 2 * Mf ** 2) / fi; // ratio formula on the nominal estimates (RCPALL is not a subset-count of FIRMALL), scaled to the served constant dollars
    rows.push([c.level, c.gid, c.year, c.race, c.value, Math.round(moe * 100) / 100, rc * 1000, fi, 'handbook_derived', sr, sf]);
    cnt.ok++;
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' SBO 2012: moe = ratio formula on the two margins 1.645 x RSE x estimate (RCPALL in $1,000 converted to dollars, FIRMALL); covariance ignored (approximate, handbook_derived). The served value is in constant 2022 dollars (nominal 2012 x CPI-U 292.655/229.594, the conversion found by scripts/audits/apidata-verify); numerator is the NOMINAL receipts in dollars, moe is in the served (2022) dollars.',
      series: id, version: 'p2v1', moe_level: 90, source: 'api.census.gov /data/2012/sbo/cs (Survey of Business Owners 2012)',
      source_url_template: 'https://api.census.gov/data/2012/sbo/cs?get=NAME,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,RCPSZFI,NAICS2012,RCPALL,RCPALL_S,FIRMALL,FIRMALL_S&for=<state|county|place>&NAICS2012=00',
      vintages: [2012], pulled_at_min: pulledAt.min, pulled_at_max: pulledAt.max, staged_at: nowIso(), fills: { series: id, field: 'moe', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_abs_rse.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'moe', 'numerator', 'denominator', 'moe_basis', 'rse_percent_num', 'rse_percent_den'], rows, { sub: OUT });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, 0, 0, cnt.nomatch, cnt.y2007, file, sha]);
}
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, OUT), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, OUT, 'abs-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, OUT, 'abs-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, OUT, 'abs-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 7).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
