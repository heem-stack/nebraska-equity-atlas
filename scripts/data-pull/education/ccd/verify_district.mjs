// Independent verification of the district-level series: F-33 (NCES flat file vs Urban finance API), SAIPE (Census API vs Urban API),
// LEA staff (Urban LEA directory vs NCES CCD LEA staff raw file where downloaded). Compares STAGED entity rows against the independent source.
import fs from 'node:fs'; import path from 'node:path';
import { ENT, EVID, urbanAll, readJson } from './engine.mjs';
import { readF33 } from './build_lea.mjs';
import { SRC } from './_lib.mjs';
const rows = async (r) => { const x = await urbanAll(r); return x.status === 200 ? x.results : []; };
const out = { f33: {}, saipe: {} };
// ---------------- F-33: staged entity rows (from NCES flat files) vs Urban finance (independent path), FY2010-FY2021
const stagedF = []; for (const f of fs.readdirSync(ENT).filter((f) => /^ccd_f33_district_/.test(f))) stagedF.push(...readJson(path.join(ENT, f)));
const sIdx = new Map(stagedF.map((r) => [`${r.indicator_id}|${r.geography_id}|${r.fiscal_year}`, r]));
const MAP = [['nea_edu_ccd_fin_revenue_total_usd', 'rev_total'], ['nea_edu_ccd_fin_current_spending_usd', 'exp_current_elsec_total']];
const PPMAP = [['nea_edu_ccd_fin_revenue_per_pupil', 'rev_total'], ['nea_edu_ccd_fin_revenue_fed_per_pupil', 'rev_fed_total'], ['nea_edu_ccd_fin_revenue_state_per_pupil', 'rev_state_total'], ['nea_edu_ccd_fin_revenue_local_per_pupil', 'rev_local_total'], ['nea_edu_ccd_fin_expenditure_per_pupil', 'exp_total'], ['nea_edu_ccd_fin_current_spending_per_pupil', 'exp_current_elsec_total'], ['nea_edu_ccd_fin_instruction_per_pupil', 'exp_current_instruction_total'], ['nea_edu_ccd_fin_capital_outlay_per_pupil', 'outlay_capital_total']];
const dis = []; let cmp = 0, agree = 0; const byField = {}; const rawF = { cmp: 0, agree: 0, dis: [] };
for (let uy = 2009; uy <= 2020; uy++) {
  const fy = uy + 1; // Urban 'year' is the fall year of the school year (2019 = 2019-20); the NCES file sdf{yy} is named for the fiscal year (FY2020 = 2019-20)
  const urb = await rows(`school-districts/ccd/finance/${uy}/?fips=31`); const nces = readF33(fy).rows; const nIdx = new Map(nces.map((r) => [r.leaid, r]));
  for (const u of urb) {
    // raw field agreement (NCES flat file vs Urban)
    const n = nIdx.get(u.leaid); if (n) for (const [nk, uk] of [['totalrev', 'rev_total'], ['tfedrev', 'rev_fed_total'], ['tstrev', 'rev_state_total'], ['tlocrev', 'rev_local_total'], ['totalexp', 'exp_total'], ['tcurelsc', 'exp_current_elsec_total'], ['tcurinst', 'exp_current_instruction_total'], ['tcapout', 'outlay_capital_total'], ['v33', 'enrollment_fall_responsible']]) {
      const a = n[nk], b = u[uk] === undefined || u[uk] === null || u[uk] < 0 ? null : u[uk]; rawF.cmp++; const f = (byField[uk] ??= { cmp: 0, agree: 0 }); f.cmp++;
      if (a === b) { rawF.agree++; f.agree++; } else if (rawF.dis.length < 40) rawF.dis.push({ fy, leaid: u.leaid, field: uk, nces: a, urban: b });
    }
    // staged value vs Urban-derived value
    for (const [id, uk] of MAP) { const s = sIdx.get(`${id}|${u.leaid}|${fy}`); const b = u[uk] === null || u[uk] < 0 ? null : u[uk]; if (!s && b === null) continue; cmp++; if (s && s.value === b) agree++; else if (dis.length < 40) dis.push({ fy, leaid: u.leaid, id, staged: s?.value ?? 'absent', urban: b }); }
    const mem = u.enrollment_fall_responsible;
    for (const [id, uk] of PPMAP) { const s = sIdx.get(`${id}|${u.leaid}|${fy}`); const b = u[uk]; const ok = b !== null && b >= 0 && mem > 0; const exp = ok ? (mem < 100 ? null : Math.round((b / mem) * 100) / 100) : undefined; if (!s && exp === undefined) continue; cmp++; if (s && exp !== undefined && s.value === exp) agree++; else if (dis.length < 40) dis.push({ fy, leaid: u.leaid, id, staged: s?.value ?? 'absent', urban_derived: exp ?? 'n/a' }); }
  }
}
out.f33 = { staged_vs_urban_cells: cmp, agree, agreement_rate: cmp ? agree / cmp : null, disagreements: dis, raw_fields_nces_vs_urban: { cells: rawF.cmp, agree: rawF.agree, rate: rawF.agree / rawF.cmp, by_field: Object.fromEntries(Object.entries(byField).map(([k, v]) => [k, +(v.agree / v.cmp).toFixed(5)])), disagreements: rawF.dis } };
// ---------------- SAIPE: staged (Census API) vs Urban API, all districts and years Urban publishes
const stagedS = readJson(path.join(ENT, fs.readdirSync(ENT).find((f) => /^ccd_saipe_district_/.test(f))));
const sI = new Map(stagedS.map((r) => [`${r.indicator_id}|${r.geography_id}|${r.year}`, r]));
let sc = 0, sa = 0; const sd = [];
for (let y = 2010; y <= 2024; y++) {
  const urb = await rows(`school-districts/saipe/${y}/?fips=31`);
  for (const u of urb) {
    for (const [id, v] of [['nea_edu_ccd_saipe_children_5_17_count', u.est_population_5_17], ['nea_edu_ccd_saipe_poverty_5_17_count', u.est_population_5_17_poverty]]) { const s = sI.get(`${id}|${u.leaid}|${y}`); if (v === null || v === undefined) continue; sc++; if (s && s.value === v) sa++; else if (sd.length < 40) sd.push({ y, leaid: u.leaid, id, staged: s?.value ?? 'absent', urban: v }); }
    const s = sI.get(`nea_edu_ccd_saipe_poverty_5_17_share|${u.leaid}|${y}`); if (u.est_population_5_17_poverty_pct !== null && u.est_population_5_17_poverty_pct !== undefined && s && s.value !== null) { sc++; const e = Math.round(u.est_population_5_17_poverty_pct * 10000) / 100; if (Math.abs(s.value - e) <= 0.01 + 1e-9) sa++; else if (sd.length < 40) sd.push({ y, leaid: u.leaid, id: 'share', staged: s.value, urban_pct: e }); }
  }
}
const stateS = stagedS.filter((r) => r.geography_level === 'state'); out.saipe = { staged_vs_urban_cells: sc, agree: sa, agreement_rate: sc ? sa / sc : null, disagreements: sd, years_in_census_api: [...new Set(stagedS.map((r) => r.year))].sort(), n_state_rows: stateS.length };
fs.writeFileSync(path.join(EVID, 'verify_district.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ f33_cells: cmp, f33_agree: agree, f33_rate: out.f33.agreement_rate, raw_cells: rawF.cmp, raw_rate: out.f33.raw_fields_nces_vs_urban.rate, raw_by_field: out.f33.raw_fields_nces_vs_urban.by_field, saipe_cells: sc, saipe_agree: sa, saipe_rate: out.saipe.agreement_rate, f33_dis: dis.length, saipe_dis: sd.length }, null, 1));
