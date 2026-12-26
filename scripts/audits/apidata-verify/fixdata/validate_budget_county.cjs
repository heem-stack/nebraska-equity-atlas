'use strict';
/**
 * Validation of <OUT_DIR>/records.json (output of build_budget_county.cjs).
 *  1. Internal identities over ALL fiscal years: county domain sum == county layer total; state = sum(county) + statewide_unattributed
 *     (total and per domain).
 *  2. Independent re-pull (noCache, fresh network calls, ALTERNATE request formulation) for 12+ county-year cells:
 *       county total  : spending_by_geography with a county place_of_performance filter (the build uses the statewide county layer)
 *       county grants : spending_by_category/cfda re-pulled live
 *       county contracts: spending_by_geography county filter, award types A-D
 *       award count   : spending_by_award_count re-pulled live
 *  3. Douglas FY2024 check (expected about $465.5M) and comparison of the state rows with the currently served state rows.
 * Writes validation.json next to records.json and prints a summary.
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');

const OUT_DIR = process.env.FIXDATA_OUT || 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports\\stat-apidata-fixdata\\budget_federal_county';
const US = 'https://api.usaspending.gov/api/v2';
const GRANT = ['02', '03', '04', '05']; const CONTRACT = ['A', 'B', 'C', 'D']; const ALL = [...CONTRACT, ...GRANT];
const dates = (fy) => ({ start_date: `${fy - 1}-10-01`, end_date: `${fy}-09-30` });
const loc = (fips) => [{ country: 'USA', state: 'NE', county: fips.slice(2) }];
const py = fs.readFileSync(path.join(http.ROOT, 'scripts', 'fetch_budget_data.py'), 'utf8');
const exact = {}; for (const m of py.slice(py.indexOf('CFDA_DOMAIN_MAP = {'), py.indexOf('# Prefix fallback mapping')).matchAll(/"(\d+\.\d+)":\s*"([a-z_]+)"/g)) exact[m[1]] = m[2];
const pref = {}; for (const m of py.slice(py.indexOf('CFDA_PREFIX_MAP = {'), py.indexOf('DOMAIN_LABELS')).matchAll(/"(\d+)":\s*"([a-z_]+)"/g)) pref[m[1]] = m[2];
const domainOf = (c) => (!c ? 'other' : exact[c] || pref[String(c).split('.')[0]] || 'other');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function post(ep, payload) { // always live (no cache), <= 3.7 req/s
  for (let a = 0; a < 5; a++) {
    const w = last + 270 - Date.now(); if (w > 0) await sleep(w); last = Date.now();
    try {
      const res = await fetch(US + ep, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'stat-accuracy-audit/1.0 (research)' }, body: JSON.stringify(payload) });
      const t = await res.text(); if (res.status === 200) return JSON.parse(t);
      if ([400, 404].includes(res.status)) throw Object.assign(new Error(`HTTP ${res.status} ${t.slice(0, 120)}`), { fatal: true });
    } catch (e) { if (e.fatal) throw e; }
    await sleep(2000 * (a + 1));
  }
  throw new Error('failed ' + ep);
}
const near = (a, b) => Math.abs(a - b) <= 0.015;

(async () => {
  const d = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'records.json'), 'utf8'));
  const R = d.records; const out = { generated: new Date().toISOString(), identities: {}, independent: [], douglas_2024: null, state_vs_served: null };

  // ---- 1. identities (all years) ---------------------------------------------------------------------------------------
  const fys = [...new Set(R.map((r) => r.fiscal_year))].sort();
  let worstCounty = 0, countyOk = 0, countyN = 0, worstState = 0, stateOk = 0, stateN = 0, worstDom = 0, domOk = 0, domN = 0;
  for (const c of d.county_year_totals) if (c.domain_amounts_complete) { countyN++; const diff = Math.abs(c.domain_sum_minus_layer_usd); worstCounty = Math.max(worstCounty, diff); if (diff <= 1) countyOk++; }
  for (const fy of fys) {
    const rec = d.fiscal_year_reconciliation.find((x) => x.fiscal_year === fy);
    const sumCounty = d.county_year_totals.filter((c) => c.fiscal_year === fy).reduce((s, c) => s + c.amount_usd, 0);
    const un = R.find((r) => r.fiscal_year === fy && r.domain === 'all_domains');
    const diff = Math.abs(rec.state_total_layer_usd - (sumCounty + (un ? un.amount_usd : 0))); stateN++; worstState = Math.max(worstState, diff); if (diff <= 1) stateOk++;
    for (const dom of ['child_family_welfare', 'criminal_justice', 'education', 'health', 'housing', 'infrastructure', 'other', 'social_services', 'workforce']) {
      const st = R.filter((r) => r.fiscal_year === fy && r.geo_type === 'state' && r.domain === dom).reduce((s, r) => s + r.amount_usd, 0);
      const co = R.filter((r) => r.fiscal_year === fy && r.geo_type === 'county' && r.domain === dom).reduce((s, r) => s + r.amount_usd, 0);
      const un2 = R.filter((r) => r.fiscal_year === fy && r.geo_type === 'statewide_unattributed' && r.domain === dom && r.record_role === 'by_domain').reduce((s, r) => s + r.amount_usd, 0);
      domN++; const df = Math.abs(st - (co + un2)); worstDom = Math.max(worstDom, df); if (df <= 1) domOk++;
    }
  }
  out.identities = {
    county_domain_sum_equals_county_layer: { ok: countyOk, of: countyN, worst_abs_diff_usd: worstCounty },
    state_total_equals_counties_plus_unattributed: { ok: stateOk, of: stateN, worst_abs_diff_usd: worstState },
    state_domain_equals_counties_plus_unattributed: { ok: domOk, of: domN, worst_abs_diff_usd: worstDom },
  };
  console.log('identities', JSON.stringify(out.identities));

  // ---- 2. independent re-pulls ------------------------------------------------------------------------------------------
  const cells = [['31055', 2024], ['31109', 2017], ['31153', 2010], ['31019', 2021], ['31079', 2013], ['31053', 2019], ['31115', 2015], ['31165', 2024], ['31091', 2008], ['31069', 2020], ['31031', 2012], ['31011', 2023], ['31141', 2025], ['31185', 2016]];
  for (const [fips, fy] of cells) {
    const row = d.county_year_totals.find((c) => c.geo_fips === fips && c.fiscal_year === fy);
    if (!row) { out.independent.push({ fips, fy, error: 'no county_year row' }); continue; }
    const res = { fips, name: row.geo_name, fy, checks: {} };
    try {
      const g = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: loc(fips), award_type_codes: ALL }, geo_layer: 'county', scope: 'place_of_performance' });
      const hit = (g.results || []).filter((x) => String(x.shape_code).padStart(5, '0') === fips).reduce((s, x) => s + x.aggregated_amount, 0);
      res.checks.county_total = { served: row.amount_usd, repull: +hit.toFixed(2), equal: near(hit, row.amount_usd) };
      const c = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: loc(fips), award_type_codes: CONTRACT }, geo_layer: 'county', scope: 'place_of_performance' });
      const ch = (c.results || []).filter((x) => String(x.shape_code).padStart(5, '0') === fips).reduce((s, x) => s + x.aggregated_amount, 0);
      res.checks.county_contracts = { served: row.contracts_usd, repull: +ch.toFixed(2), equal: near(ch, row.contracts_usd) };
      const dom = {}; for (let page = 1; page < 30; page++) {
        const r = await post('/search/spending_by_category/cfda/', { filters: { time_period: [dates(fy)], place_of_performance_locations: loc(fips), award_type_codes: GRANT }, scope: 'place_of_performance', limit: 100, page });
        for (const it of r.results || []) { const k = domainOf(String(it.code || '')); dom[k] = (dom[k] || 0) + (it.amount || 0); }
        if (!(r.page_metadata && r.page_metadata.hasNext)) break;
      }
      if (ch) dom.other = (dom.other || 0) + ch;
      const served = Object.fromEntries(R.filter((r) => r.geo_type === 'county' && r.geo_fips === fips && r.fiscal_year === fy).map((r) => [r.domain, r.amount_usd]));
      const keys = new Set([...Object.keys(dom).filter((k) => Math.abs(dom[k]) >= 0.005), ...Object.keys(served)]);
      let eq = 0, n = 0; const diffs = [];
      for (const k of keys) { n++; const a = served[k] || 0, b = dom[k] || 0; if (near(a, b)) eq++; else diffs.push({ domain: k, served: a, repull: +b.toFixed(2) }); }
      res.checks.county_domain_cells = { cells: n, equal: eq, diffs };
      const ac = await post('/search/spending_by_award_count/', { filters: { time_period: [dates(fy)], place_of_performance_locations: loc(fips), award_type_codes: ALL } });
      const x = ac.results || {}; const total = Object.values(x).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
      res.checks.award_count = { served: row.award_count, repull: total, equal: row.award_count === total };
    } catch (e) { res.error = e.message; }
    out.independent.push(res);
    console.log(fips, fy, JSON.stringify(Object.fromEntries(Object.entries(res.checks).map(([k, v]) => [k, v.equal !== undefined ? v.equal : `${v.equal}/${v.cells}`])) ));
  }
  const allEq = out.independent.flatMap((r) => Object.entries(r.checks || {}).map(([k, v]) => ({ k, ok: v.equal === true || (v.cells !== undefined && v.equal === v.cells) })));
  out.independent_summary = { cells_checked: out.independent.length, checks: allEq.length, passed: allEq.filter((x) => x.ok).length };

  // ---- 3. Douglas FY2024 + state rows vs served --------------------------------------------------------------------------
  const dg = d.county_year_totals.find((c) => c.geo_fips === '31055' && c.fiscal_year === 2024);
  out.douglas_2024 = { county_layer_total_usd: dg && dg.amount_usd, expected_about: 465500000, served_before_fix_usd: 1004700000, ok: !!dg && Math.abs(dg.amount_usd - 465525388.25) < 1000 };
  const served = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'budget_federal_spending.json'), 'utf8')).records.filter((r) => r.geo_type === 'state');
  let n = 0, same = 0, worstRel = 0; const worst = [];
  for (const s of served) { const f = R.find((r) => r.geo_type === 'state' && r.fiscal_year === s.fiscal_year && r.domain === s.domain); n++; if (!f) { worst.push({ missing: `${s.fiscal_year} ${s.domain}` }); continue; } const rel = Math.abs(f.amount_usd - s.amount_usd) / Math.max(1, Math.abs(s.amount_usd)); if (rel < 1e-9) same++; if (rel > worstRel) worstRel = rel; if (rel > 1e-9) worst.push({ fy: s.fiscal_year, domain: s.domain, served: s.amount_usd, new: f.amount_usd, rel: +rel.toFixed(6) }); }
  out.state_vs_served = { cells: n, identical: same, worst_relative_diff: worstRel, differing: worst.slice(0, 40) };
  fs.writeFileSync(path.join(OUT_DIR, 'validation.json'), JSON.stringify(out, null, 1));
  console.log('independent', JSON.stringify(out.independent_summary), 'douglas', JSON.stringify(out.douglas_2024), 'state_vs_served', n, same, worstRel);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
