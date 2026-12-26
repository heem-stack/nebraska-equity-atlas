'use strict';
/**
 * Budget verification.
 *  - budget_federal_spending.json vs USAspending.gov API v2 (open, no key): state totals, county totals,
 *    state domain totals (re-applying the SAME CFDA -> domain map that scripts/fetch_budget_data.py uses),
 *    award counts, and county x domain amounts for a seeded county sample (independent per-county pulls).
 *  - budget_state_appropriations.json / budget_state_contracting.json: modeled/synthetic by their own metadata;
 *    compared against the only reachable Nebraska source (statespending.nebraska.gov Historical Expenditures chart totals).
 */
const fs = require('fs');
const path = require('path');

const US = 'https://api.usaspending.gov/api/v2';
const FYS = Array.from({ length: 18 }, (_, i) => 2008 + i);
const GRANT = ['02', '03', '04', '05'];
const CONTRACT = ['A', 'B', 'C', 'D'];
const ALL = [...CONTRACT, ...GRANT];
const SRC = 'USAspending.gov API v2 (api.usaspending.gov)';
const STEP_COUNTY = 'scripts/fetch_budget_data.py build_records_from_api(): county rows = statewide domain total x county share of all-award total';
const STEP_COUNT = 'scripts/fetch_budget_data.py fetch_cfda_breakdown(): count = 1 per CFDA program; fetch_county_spending(): count = 1';

module.exports.run = async function run({ ledger, http, served, classify, log }) {
  const ROOT = http.ROOT;
  const py = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch_budget_data.py'), 'utf8');
  // --- reuse the pipeline's own CFDA mapping (parsed from the script text, so the transform is identical) --------------
  const mapBlock = py.slice(py.indexOf('CFDA_DOMAIN_MAP = {'), py.indexOf('# Prefix fallback mapping'));
  const exact = {}; for (const m of mapBlock.matchAll(/"(\d+\.\d+)":\s*"([a-z_]+)"/g)) exact[m[1]] = m[2];
  const prefBlock = py.slice(py.indexOf('CFDA_PREFIX_MAP = {'), py.indexOf('DOMAIN_LABELS'));
  const pref = {}; for (const m of prefBlock.matchAll(/"(\d+)":\s*"([a-z_]+)"/g)) pref[m[1]] = m[2];
  const domainOf = (c) => (!c ? 'other' : exact[c] || pref[String(c).split('.')[0]] || 'other');

  const post = (ep, payload) => http.get(US + ep, { method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' }, retries: 3 });
  const dates = (fy) => ({ start_date: `${fy - 1}-10-01`, end_date: `${fy}-09-30` });
  const NE = [{ country: 'USA', state: 'NE' }];

  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'budget_federal_spending.json'), 'utf8'));
  const recs = doc.records;
  log(`budget: served federal records=${recs.length}; is_synthetic=${doc.metadata.is_synthetic}`);
  const stateRec = (fy, d) => recs.find((r) => r.geo_type === 'state' && r.fiscal_year === fy && r.domain === d);
  const countySum = (fy, fips) => recs.filter((r) => r.geo_type === 'county' && r.fiscal_year === fy && r.geo_fips === fips).reduce((s, r) => s + r.amount_usd, 0);

  const mk = (indicator, fy, geo, extra = {}) => ({ family: 'budget:federal:' + indicator.replace('budget_federal_spending.', '').replace(/\.[a-z_]+$/, ''), series_id: indicator, indicator_id: indicator, source: SRC, geo_level: geo.length === 2 ? 'state' : 'county', geo_id: geo, race: 'all', year: fy, unit: 'usd', ...extra });

  const cfdaByFy = {}; const scale = {};
  for (const fy of FYS) {
    // 1. state total, all award types
    const st = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: NE, award_type_codes: ALL }, geo_layer: 'state', scope: 'place_of_performance' });
    const stTotal = (st.results || []).reduce((s, r) => s + (r.aggregated_amount || 0), 0);
    const servedStateTotal = recs.filter((r) => r.geo_type === 'state' && r.fiscal_year === fy).reduce((s, r) => s + r.amount_usd, 0);
    ledger.record({ ...mk('budget_federal_spending.state_total_all_domains', fy, '31', { served: servedStateTotal, source_value: stTotal, pipeline_step: 'scripts/fetch_budget_data.py build_records_from_api() domain_totals + contracts_total', proposed_fix: 'Re-run fetch_budget_data.py (obligation data is revised by agencies; FY totals drift)' }) });

    // 2. county layer, all award types: sum of served domain rows per county vs API county amount
    const cl = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: NE, award_type_codes: ALL }, geo_layer: 'county', scope: 'place_of_performance' });
    const cres = (cl.results || []).filter((it) => String(it.shape_code).padStart(5, '0').startsWith('31'));
    const sumCounty = cres.reduce((x, it) => x + it.aggregated_amount, 0);
    scale[fy] = { stTotal, sumCounty, byCounty: Object.fromEntries(cres.map((it) => [String(it.shape_code).padStart(5, '0'), it.aggregated_amount])) };
    ledger.record({ ...mk('budget_federal_spending.county_layer_sum_vs_state_total', fy, '31', { served: +sumCounty.toFixed(2), source_value: stTotal, pipeline_step: 'USAspending county layer excludes awards with no county of performance (statewide/multi-county awards); fetch_budget_data.py:fetch_county_spending', proposed_fix: 'Do not rescale county rows to the state total' }) });
    for (const it of cres) {
      const fips = String(it.shape_code).padStart(5, '0');
      const rescaled = it.aggregated_amount * (stTotal / sumCounty);
      const c = ledger.record({ ...mk('budget_federal_spending.county_total_all_domains', fy, fips, { served: +countySum(fy, fips).toFixed(2), source_value: it.aggregated_amount, candidates: { denominator_total_pop: +rescaled.toFixed(2) }, pipeline_step: STEP_COUNTY + ' (state_total = sum of county layer, but domain totals are the state-layer total, so every county is inflated by state_total/county_sum)', proposed_fix: 'Allocate only the county-attributable amount; keep statewide/unattributed awards in a separate "statewide / multiple counties" row' }) });
      if (!c.match && (c.hypothesis || Math.abs(countySum(fy, fips) / rescaled - 1) < 0.005)) ledger.rows[ledger.rows.length - 1].root_cause = 'wrong_denominator_statewide_awards_rescaled_into_counties';
    }

    // 3. state domain totals from CFDA breakdown (grants) + contracts -> other, same transform as the pipeline
    const dom = {}; const cnt = {}; let page = 1;
    for (;;) {
      const r = await post('/search/spending_by_category/cfda/', { filters: { time_period: [dates(fy)], place_of_performance_locations: NE, award_type_codes: GRANT }, scope: 'place_of_performance', limit: 100, page });
      for (const it of r.results || []) { const d = domainOf(String(it.code || '')); dom[d] = (dom[d] || 0) + (it.amount || 0); cnt[d] = (cnt[d] || 0) + 1; }
      if (!r.page_metadata || !r.page_metadata.hasNext || (r.results || []).length < 100) break;
      page++;
    }
    const ct = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: NE, award_type_codes: CONTRACT }, geo_layer: 'state', scope: 'place_of_performance' });
    const contracts = ((ct.results || [])[0] || {}).aggregated_amount || 0;
    if (contracts > 0) { dom.other = (dom.other || 0) + contracts; cnt.other = (cnt.other || 0) + 1; }
    cfdaByFy[fy] = { dom, cnt, contracts };
    const domains = new Set([...Object.keys(dom), ...recs.filter((r) => r.geo_type === 'state' && r.fiscal_year === fy).map((r) => r.domain)]);
    for (const d of domains) {
      const sr = stateRec(fy, d);
      ledger.record({ ...mk(`budget_federal_spending.state_domain.${d}`, fy, '31', { served: sr ? sr.amount_usd : null, source_value: dom[d] ? +dom[d].toFixed(2) : (sr ? 0 : null),
        pipeline_step: 'scripts/fetch_budget_data.py fetch_cfda_breakdown + cfda_to_domain', proposed_fix: 'Re-run fetch (stale) / see CFDA prefix map' }) });
    }

    // 4. award counts: API award counts by type group vs served award_count (sum over state domain rows)
    const ac = await post('/search/spending_by_award_count/', { filters: { time_period: [dates(fy)], place_of_performance_locations: NE, award_type_codes: ALL } });
    const apiCount = Object.values(ac.results || {}).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
    const servedCount = recs.filter((r) => r.geo_type === 'state' && r.fiscal_year === fy).reduce((s, r) => s + r.award_count, 0);
    ledger.record({ ...mk('budget_federal_spending.state_award_count', fy, '31', { unit: 'count', served: servedCount, source_value: apiCount,
      pipeline_step: STEP_COUNT, proposed_fix: 'Use spending_by_award_count results (contracts/grants/loans/direct payments/other) or drop award_count from the file and UI' }) });
  }

  // 5. county x domain amounts for a seeded sample (independent per-county CFDA pulls)
  const sampleCounties = served.countySample(6, served.SEED);
  const sampleFys = [2010, 2017, 2024];
  const loc = (fips) => [{ country: 'USA', state: 'NE', county: fips.slice(2) }];
  for (const fips of sampleCounties) {
    for (const fy of sampleFys) {
      const dom = {}; let page = 1;
      for (;;) {
        let r;
        try { r = await post('/search/spending_by_category/cfda/', { filters: { time_period: [dates(fy)], place_of_performance_locations: loc(fips), award_type_codes: GRANT }, scope: 'place_of_performance', limit: 100, page }); }
        catch (e) { ledger.recordUnverified('budget:federal_county_domain', { series: `county ${fips} FY${fy}`, reason: e.message.slice(0, 100) }); break; }
        for (const it of r.results || []) { const d = domainOf(String(it.code || '')); dom[d] = (dom[d] || 0) + (it.amount || 0); }
        if (!r.page_metadata || !r.page_metadata.hasNext || (r.results || []).length < 100) break;
        page++;
      }
      let ctr = 0;
      try { const c = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: loc(fips), award_type_codes: CONTRACT }, geo_layer: 'county', scope: 'place_of_performance' });
        ctr = (c.results || []).filter((x) => String(x.shape_code).padStart(5, '0') === fips).reduce((s, x) => s + x.aggregated_amount, 0); } catch (e) { /* none */ }
      if (ctr > 0) dom.other = (dom.other || 0) + ctr;
      const sdoms = recs.filter((r) => r.geo_type === 'county' && r.fiscal_year === fy && r.geo_fips === fips);
      const doms = new Set([...Object.keys(dom), ...sdoms.map((r) => r.domain)]);
      for (const d of doms) {
        const sr = sdoms.find((r) => r.domain === d);
        const st = stateRec(fy, d);
        const cc = ledger.record({ ...mk(`budget_federal_spending.county_domain.${d}`, fy, fips, { served: sr ? sr.amount_usd : null, source_value: dom[d] ? +dom[d].toFixed(2) : null,
          candidates: { statewide_value: st ? st.amount_usd : null, denominator_covered_pop: (st && scale[fy] && scale[fy].byCounty[fips] != null) ? +(st.amount_usd * scale[fy].byCounty[fips] / scale[fy].sumCounty).toFixed(2) : null },
          pipeline_step: STEP_COUNTY, proposed_fix: 'Replace the proportional allocation with per-county spending_by_category/cfda pulls (place_of_performance_locations county filter), or remove the county x domain view and say county totals are not split by domain' }) });
        if (!cc.match && cc.hypothesis === 'denominator_covered_pop') ledger.rows[ledger.rows.length - 1].root_cause = 'derived_from_derived_proportional_allocation';
      }
    }
  }

  // 6. state appropriations / contracting: modeled by their own metadata -------------------------------------------------
  const apr = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'budget_state_appropriations.json'), 'utf8'));
  const ctg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'budget_state_contracting.json'), 'utf8'));
  log(`budget: appropriations is_synthetic=${apr.metadata.is_synthetic}; contracting is_synthetic=${ctg.metadata.is_synthetic}`);

  // only reachable NE source: statespending.nebraska.gov Historical Expenditures chart (all funds, fiscal years ended June 30)
  let chart = null;
  try {
    const html = await http.get('https://statespending.nebraska.gov/HistoricalExpenditures.aspx', { raw: true, retries: 2 });
    const seen = new Map();
    for (const m of html.matchAll(/<area shape="poly" coords="(\d+),\d+,[^"]*" title="\$([\d,]+)"/g)) if (!seen.has(m[2])) seen.set(m[2], +m[1]);
    chart = [...seen.entries()].sort((a, b) => a[1] - b[1]).map(([v]) => Number(v.replace(/,/g, '')));
  } catch (e) { log('  statespending fetch failed', e.message.slice(0, 80)); }
  if (chart && chart.length >= 25) {
    const first = chart.length === 27 ? 2000 : 2026 - chart.length + 1; // bars run oldest to newest ending FY2026
    log(`  statespending chart bars=${chart.length} (FY${first}..FY${first + chart.length - 1}); ratio assumption: left to right ascending`);
    for (let fy = 2015; fy <= 2024; fy++) {
      const modeled = apr.appropriations.filter((r) => r.fiscal_year === fy).reduce((s, r) => s + r.actual_usd, 0);
      const real = chart[fy - first];
      ledger.record({ family: 'budget:state_appropriations_vs_checkbook', series_id: 'budget_state_appropriations.actual_usd_total', indicator_id: 'budget_state_appropriations.actual_usd_total', source: 'statespending.nebraska.gov Historical Expenditures (all funds, FY ended June 30; scope broader than the 9 modeled domains)',
        geo_level: 'state', geo_id: '31', race: 'all', year: fy, unit: 'usd', served: modeled, source_value: real,
        pipeline_step: 'scripts/fetch_state_budget.py: DOMAIN_BASE_2024 x GROWTH_BY_FY (assumed, not sourced)', proposed_fix: 'Replace with the Nebraska budget-by-agency pull (statespending.nebraska.gov FiscalYearExpenditures / Legislative Fiscal Office appropriations) or keep the file flagged modeled and never present it as actual spending' });
    }
  } else {
    ledger.recordUnverified('budget:state_appropriations', { series: 'budget_state_appropriations.json appropriated_usd/actual_usd', reason: 'statespending.nebraska.gov chart totals could not be parsed', best_source: 'statespending.nebraska.gov FiscalYearExpenditures.aspx; Nebraska Legislative Fiscal Office Appropriations Report PDFs', credential: 'none (ASP.NET WebForms pages, no JSON API)' });
  }
  ledger.recordUnverified('budget:state_appropriations_domain_split', { series: 'budget_state_appropriations.json domain x year rows (appropriated_usd, actual_usd, amount_usd)', reason: 'Own metadata: modeled estimate, FY2024 baseline from DOMAIN_BASE_2024 and FY2015-FY2023 extrapolated with assumed growth factors and one fixed unsourced variance per domain. Not a historical record. statespending.nebraska.gov offers agency-by-account tables only through ASP.NET postbacks; there is no domain taxonomy to map to the Atlas domains.', best_source: 'Nebraska Legislative Fiscal Office Biennial Budget (PDF), statespending.nebraska.gov FiscalYearExpenditures.aspx', credential: 'none (not API accessible)' });
  ledger.recordUnverified('budget:state_equity_estimates', { series: 'budget_state_appropriations.json equity_estimates (per_capita_usd by race x domain x FY)', reason: 'Own metadata: race x domain multipliers (RACE_DOMAIN_MULTIPLIERS) are internally authored illustrations; no agency publishes spending by recipient race. Cannot be verified by any source.', best_source: 'none exists', credential: 'none' });
  ledger.recordUnverified('budget:state_contracting', { series: 'budget_state_contracting.json contracts (amount_usd, vendor_count by owner_race x domain x FY)', reason: 'Own metadata: illustrative / model-based; no generating script or source file. Nebraska DAS State Contracts Database (das.nebraska.gov/materiel/contracts.html) lists contracts without owner race; certified MBE/WBE vendor data is held by NDOT (DBE) and DAS, not published as spend by race.', best_source: 'das.nebraska.gov/materiel/contracts.html (contracts list, no race), NDOT DBE directory', credential: 'none (not API accessible)' });

  // flagged-on-site check: disclosure present for modeled files
  const bc = fs.readFileSync(path.join(ROOT, 'components', 'budget-client.tsx'), 'utf8');
  const disclosed = (re) => re.test(bc);
  const checks = [
    ['contracting placeholder banner uses isPlaceholderData(contracting.metadata)', /isPlaceholderData\(contracting\?\.metadata\)/],
    ['appropriations disclosed as modeled', /internally modeled/],
    ['federal-synthetic banner wired to metadata.is_synthetic', /setFederalIsSynthetic\(Boolean\(fedMeta\?\.is_synthetic\)\)/],
  ];
  for (const [name, re] of checks) {
    const ok = disclosed(re);
    ledger.record({ family: 'budget:site_disclosure_of_modeled_data', series_id: 'budget_client.disclosure', indicator_id: `budget_client.${name}`, source: 'components/budget-client.tsx source scan', geo_level: 'state', geo_id: '31', race: 'all', year: '', unit: 'count', served: ok ? 1 : 0, source_value: 1,
      pipeline_step: 'components/budget-client.tsx', proposed_fix: 'Keep the disclosure; a modeled file must never render without it' });
  }
  // county x domain allocation disclosure
  const allocDisclosed = /proportion|allocat|share of (the )?state/i.test(bc);
  ledger.record({ family: 'budget:site_disclosure_of_modeled_data', series_id: 'budget_client.disclosure', indicator_id: 'budget_client.county_domain_allocation_disclosed', source: 'components/budget-client.tsx source scan', geo_level: 'state', geo_id: '31', race: 'all', year: '', unit: 'count', served: allocDisclosed ? 1 : 0, source_value: 1,
    pipeline_step: 'components/budget-client.tsx: county x domain figures are a proportional allocation, not county data', proposed_fix: 'Add a methodology note on the county x domain views or remove them' });
};
