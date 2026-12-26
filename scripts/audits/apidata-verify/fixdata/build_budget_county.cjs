'use strict';
/**
 * Generator for the corrected public/data/budget_federal_spending.json county layer.
 * Output (NOT written to public/data): <OUT_DIR>/records.json  (delivered to stat-datawriter)
 *
 * Source: USAspending.gov API v2 (open, no key). Same filters, fiscal-year window (Oct 1 - Sep 30), award type codes and
 * CFDA -> domain map as scripts/fetch_budget_data.py (the map is parsed from that file's text, so it cannot drift).
 *
 *   STATE   : search/spending_by_geography (geo_layer=state, all codes)        -> state total
 *             search/spending_by_category/cfda (grants 02-05, NE)               -> state x domain (+ contracts into 'other')
 *   COUNTY  : search/spending_by_geography (geo_layer=county, all / A-D / 02-05) -> county totals, unscaled
 *             search/spending_by_category/cfda per county (county filter)       -> county x domain (+ county contracts into 'other')
 *   COUNTS  : search/spending_by_award_count (state, county, and per-domain via program_numbers) -> real award counts
 *   REMAINDER: state - sum(counties), per FY and per domain -> geo_type 'statewide_unattributed'
 *
 * Usage: node build_budget_county.cjs [--no-counts] [--fy 2024] ; resumable (all responses cached key-free by lib/http.cjs).
 * Rate: lib/http.cjs enforces a 260 ms gap (<= 4 requests/second) and retries 429/5xx with backoff.
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');

const ROOT = http.ROOT;
const OUT_DIR = process.env.FIXDATA_OUT || 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports\\stat-apidata-fixdata\\budget_federal_county';
const US = 'https://api.usaspending.gov/api/v2';
const argv = process.argv.slice(2);
const NO_COUNTS = argv.includes('--no-counts');
const onlyFy = argv.includes('--fy') ? Number(argv[argv.indexOf('--fy') + 1]) : null;
const FYS = onlyFy ? [onlyFy] : Array.from({ length: 18 }, (_, i) => 2008 + i);
const GRANT = ['02', '03', '04', '05'];
const CONTRACT = ['A', 'B', 'C', 'D'];
const ALL = [...CONTRACT, ...GRANT];
const DOMAINS = ['child_family_welfare', 'criminal_justice', 'education', 'health', 'housing', 'infrastructure', 'other', 'social_services', 'workforce'];
const NE = [{ country: 'USA', state: 'NE' }];
const loc = (fips) => [{ country: 'USA', state: 'NE', county: fips.slice(2) }];
const dates = (fy) => ({ start_date: `${fy - 1}-10-01`, end_date: `${fy}-09-30` });
const r2 = (x) => Math.round(x * 100) / 100;

const missing = []; // every call that could not be completed
const log = (...a) => { const s = a.join(' '); console.log(s); try { fs.appendFileSync(path.join(OUT_DIR, 'build.log'), s + '\n'); } catch (e) { /* ignore */ } };

// ---- CFDA map: parsed from the pipeline script ------------------------------------------------------------------
const py = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch_budget_data.py'), 'utf8');
const exact = {}; for (const m of py.slice(py.indexOf('CFDA_DOMAIN_MAP = {'), py.indexOf('# Prefix fallback mapping')).matchAll(/"(\d+\.\d+)":\s*"([a-z_]+)"/g)) exact[m[1]] = m[2];
const pref = {}; for (const m of py.slice(py.indexOf('CFDA_PREFIX_MAP = {'), py.indexOf('DOMAIN_LABELS')).matchAll(/"(\d+)":\s*"([a-z_]+)"/g)) pref[m[1]] = m[2];
const domainOf = (c) => (!c ? 'other' : exact[c] || pref[String(c).split('.')[0]] || 'other');

// Cached POST helper (same cache dir and file naming as lib/http.cjs, so the audit's cached responses are reused).
// Network requests are started through ONE gate with a 270 ms gap (<= 3.7 requests/second overall, charter limit 4/s);
// up to CONC requests may be in flight at once because the API latency (seconds) dominates.
const crypto = require('crypto');
const CONC = 24;
let nextSlot = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function slot() { const now = Date.now(); const t = Math.max(now, nextSlot); nextSlot = t + 270; if (t > now) await sleep(t - now); }
function cacheFile(url, body) {
  const h = crypto.createHash('sha1').update(new URL(url).toString() + '\n' + body).digest('hex');
  return path.join(http.CACHE_DIR, `${new URL(url).host.replace(/[^a-z0-9]+/gi, '_')}_${h}.json`);
}
async function post(ep, payload, opts = {}) {
  const url = US + ep; const body = JSON.stringify(payload); const cp = cacheFile(url, body);
  if (!opts.noCache && fs.existsSync(cp)) { try { return JSON.parse(fs.readFileSync(cp, 'utf8')); } catch (e) { /* refetch */ } }
  let last = '';
  for (let a = 0; a < 5; a++) {
    await slot();
    try {
      const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 120000);
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'stat-accuracy-audit/1.0 (research)' }, body, signal: ctrl.signal });
      clearTimeout(to); const text = await res.text();
      if (res.status === 200) { if (!opts.noCache) { fs.mkdirSync(http.CACHE_DIR, { recursive: true }); fs.writeFileSync(cp + '.tmp', text); fs.renameSync(cp + '.tmp', cp); } return JSON.parse(text); }
      last = `HTTP ${res.status}: ${text.slice(0, 160)}`;
      if ([400, 401, 403, 404].includes(res.status)) throw Object.assign(new Error(last), { fatal: true });
    } catch (e) { if (e.fatal) throw e; last = String((e && e.message) || e); }
    await sleep(2000 * (a + 1));
  }
  throw new Error('POST failed ' + ep + ' :: ' + last);
}
async function pool(items, fn, conc = CONC) {
  let i = 0; const workers = Array.from({ length: conc }, async () => { for (;;) { const k = i++; if (k >= items.length) return; await fn(items[k], k); } });
  await Promise.all(workers);
}
async function safe(tag, fn) { try { return await fn(); } catch (e) { missing.push({ call: tag, error: String(e.message || e).slice(0, 160) }); log('  MISSING', tag, String(e.message || e).slice(0, 100)); return null; } }

async function cfdaPages(fy, locations, label) {
  const rows = [];
  for (let page = 1; page < 60; page++) {
    const r = await post('/search/spending_by_category/cfda/', { filters: { time_period: [dates(fy)], place_of_performance_locations: locations, award_type_codes: GRANT }, scope: 'place_of_performance', limit: 100, page });
    for (const it of r.results || []) rows.push({ code: String(it.code || ''), amount: Number(it.amount || 0) });
    if (!(r.page_metadata && r.page_metadata.hasNext) || (r.results || []).length < 100) return rows;
  }
  throw new Error('too many pages ' + label);
}
async function geo(fy, layer, codes, locations = NE) {
  const r = await post('/search/spending_by_geography/', { filters: { time_period: [dates(fy)], place_of_performance_locations: locations, award_type_codes: codes }, geo_layer: layer, scope: 'place_of_performance' });
  return r.results || [];
}
async function awardCount(fy, locations, codes, programs) {
  const filters = { time_period: [dates(fy)], place_of_performance_locations: locations, award_type_codes: codes };
  if (programs) filters.program_numbers = programs;
  const r = await post('/search/spending_by_award_count/', { filters });
  const x = r.results || {};
  return { contracts: (x.contracts || 0) + (x.idvs || 0), grants: (x.grants || 0), other_types: (x.direct_payments || 0) + (x.loans || 0) + (x.other || 0) };
}

function domainsFrom(cfdaRows) {
  const dom = {}; const codes = {};
  for (const r of cfdaRows) { const d = domainOf(r.code); dom[d] = (dom[d] || 0) + r.amount; (codes[d] = codes[d] || new Set()).add(r.code); }
  return { dom, codes };
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'build.log'), `build start ${new Date().toISOString()} fys=${FYS.join(',')} counts=${!NO_COUNTS}\n`);

  // county names/fips: the 93 Nebraska counties as already served
  const served = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'budget_federal_spending.json'), 'utf8'));
  const names = {}; for (const r of served.records) if (r.geo_type === 'county') names[r.geo_fips] = r.geo_name;
  const fipsList = Object.keys(names).sort();
  if (fipsList.length !== 93) throw new Error('expected 93 counties, got ' + fipsList.length);

  const records = []; const countyYear = []; const recon = []; const stateAward = {};
  for (const fy of FYS) {
    log(`FY${fy}: state + county layers`);
    // ---- STATE ------------------------------------------------------------------------------------------------
    const stAll = await safe(`state_layer_all FY${fy}`, () => geo(fy, 'state', ALL));
    const stateTotal = (stAll || []).reduce((s, x) => s + (x.aggregated_amount || 0), 0);
    const ctState = await safe(`state_layer_contracts FY${fy}`, () => geo(fy, 'state', CONTRACT));
    const stateContracts = ((ctState || [])[0] || {}).aggregated_amount || 0;
    const stCfda = await safe(`state_cfda FY${fy}`, () => cfdaPages(fy, NE, 'state'));
    const sd = domainsFrom(stCfda || []);
    const stateDom = { ...sd.dom }; if (stateContracts) stateDom.other = (stateDom.other || 0) + stateContracts;
    // ---- COUNTY LAYERS (unscaled) -----------------------------------------------------------------------------------
    const cAll = await safe(`county_layer_all FY${fy}`, () => geo(fy, 'county', ALL)) || [];
    const cCon = await safe(`county_layer_contracts FY${fy}`, () => geo(fy, 'county', CONTRACT)) || [];
    const cGra = await safe(`county_layer_grants FY${fy}`, () => geo(fy, 'county', GRANT)) || [];
    const byF = (arr) => Object.fromEntries(arr.filter((x) => String(x.shape_code).padStart(5, '0').startsWith('31')).map((x) => [String(x.shape_code).padStart(5, '0'), x.aggregated_amount || 0]));
    const layerAll = byF(cAll), layerCon = byF(cCon), layerGra = byF(cGra);
    const sumCountyLayer = Object.values(layerAll).reduce((s, v) => s + v, 0);

    // state award counts
    let stCounts = null; const stDomCounts = {};
    if (!NO_COUNTS) {
      stCounts = await safe(`state_award_count FY${fy}`, () => awardCount(fy, NE, ALL));
      for (const d of DOMAINS) {
        const codes = sd.codes[d] ? [...sd.codes[d]].filter(Boolean) : [];
        stDomCounts[d] = codes.length ? await safe(`state_award_count ${d} FY${fy}`, () => awardCount(fy, NE, GRANT, codes)) : { contracts: 0, grants: 0, other_types: 0 };
      }
    }
    stateAward[fy] = { total: stCounts, byDomain: stDomCounts };

    // ---- COUNTY x DOMAIN (per-county CFDA pulls) --------------------------------------------------------------------
    const countyDomSum = {}; // domain -> sum over counties
    let cAllCounts = NO_COUNTS ? null : 0;
    const countyCodes = {};
    let done = 0;
    await pool(fipsList, async (fips) => {
      const cfda = await safe(`county_cfda ${fips} FY${fy}`, () => cfdaPages(fy, loc(fips), fips));
      if (cfda === null) { countyYear.push({ geo_fips: fips, geo_name: names[fips], fiscal_year: fy, amount_usd: r2(layerAll[fips] || 0), grants_usd: r2(layerGra[fips] || 0), contracts_usd: r2(layerCon[fips] || 0), award_count: null, domain_amounts_complete: false }); return; }
      const cd = domainsFrom(cfda); const dom = { ...cd.dom };
      const con = layerCon[fips] || 0; if (con) dom.other = (dom.other || 0) + con;
      countyCodes[fips] = cd.codes;
      let cnt = null; const domCnt = {};
      if (!NO_COUNTS) {
        cnt = await safe(`county_award_count ${fips} FY${fy}`, () => awardCount(fy, loc(fips), ALL));
      }
      if (cAllCounts !== null) cAllCounts = cnt ? cAllCounts + cnt.contracts + cnt.grants + cnt.other_types : null;
      const domSum = Object.values(dom).reduce((s, v) => s + v, 0);
      countyYear.push({ geo_fips: fips, geo_name: names[fips], fiscal_year: fy, amount_usd: r2(layerAll[fips] || 0), grants_usd: r2(layerGra[fips] || 0), contracts_usd: r2(con),
        award_count: cnt ? cnt.contracts + cnt.grants + cnt.other_types : null, award_count_contracts: cnt ? cnt.contracts : null, award_count_grants: cnt ? cnt.grants : null,
        domain_sum_usd: r2(domSum), domain_sum_minus_layer_usd: r2(domSum - (layerAll[fips] || 0)), domain_amounts_complete: true });
      for (const d of Object.keys(dom)) {
        if (Math.abs(dom[d]) < 0.005) continue;
        countyDomSum[d] = (countyDomSum[d] || 0) + dom[d];
        records.push({ geo_fips: fips, geo_name: names[fips], geo_type: 'county', domain: d, fiscal_year: fy, amount_usd: r2(dom[d]), award_count: null, estimate_basis: 'usaspending_county_layer', _codes: [...(cd.codes[d] || [])] });
      }
      if (++done % 31 === 0) log(`  FY${fy}: ${done}/93 counties`);
    });

    // ---- STATE rows ----------------------------------------------------------------------------------------------------
    for (const d of Object.keys(stateDom)) {
      if (Math.abs(stateDom[d]) < 0.005) continue;
      const c = stDomCounts[d]; let n = null;
      if (c) n = c.grants + (d === 'other' && stCounts ? stCounts.contracts : 0);
      records.push({ geo_fips: '31', geo_name: 'Nebraska', geo_type: 'state', domain: d, fiscal_year: fy, amount_usd: r2(stateDom[d]), award_count: n, estimate_basis: 'usaspending_state_layer' });
    }
    // ---- REMAINDER (statewide / multiple counties / no county of performance) ------------------------------------------
    for (const d of DOMAINS) {
      const rem = (stateDom[d] || 0) - (countyDomSum[d] || 0);
      if (Math.abs(rem) < 0.005) continue;
      records.push({ geo_fips: '31', geo_name: 'Nebraska: statewide / multiple counties / no county of performance', geo_type: 'statewide_unattributed', domain: d, fiscal_year: fy, amount_usd: r2(rem), award_count: null, estimate_basis: 'usaspending_state_minus_county_layer', record_role: 'by_domain' });
    }
    records.push({ geo_fips: '31', geo_name: 'Nebraska: statewide / multiple counties / no county of performance', geo_type: 'statewide_unattributed', domain: 'all_domains', fiscal_year: fy, amount_usd: r2(stateTotal - sumCountyLayer), award_count: null, estimate_basis: 'usaspending_state_minus_county_layer', record_role: 'fiscal_year_total' });
    const stateDomTotal = Object.values(stateDom).reduce((s, v) => s + v, 0);
    const countyDomTotal = Object.values(countyDomSum).reduce((s, v) => s + v, 0);
    recon.push({ fiscal_year: fy, state_total_layer_usd: r2(stateTotal), state_total_domain_sum_usd: r2(stateDomTotal), county_layer_sum_usd: r2(sumCountyLayer), county_domain_sum_usd: r2(countyDomTotal),
      statewide_unattributed_usd: r2(stateTotal - sumCountyLayer), statewide_unattributed_share: stateTotal ? +((stateTotal - sumCountyLayer) / stateTotal).toFixed(6) : null,
      county_layer_counties: Object.keys(layerAll).length, state_award_count: stCounts ? stCounts.contracts + stCounts.grants + stCounts.other_types : null });
    log(`FY${fy}: state ${r2(stateTotal)} county_layer ${r2(sumCountyLayer)} unattributed ${r2(stateTotal - sumCountyLayer)} ; records so far ${records.length}; missing ${missing.length}`);
  }

  // ---- county x domain award counts (stage 2) --------------------------------------------------------------------------
  if (!NO_COUNTS) {
    log('stage 2: county x domain award counts');
    const cyIdx = {}; for (const c of countyYear) cyIdx[c.geo_fips + '|' + c.fiscal_year] = c;
    let n = 0;
    await pool(records.filter((r) => r.geo_type === 'county'), async (r) => {
      const cy = cyIdx[r.geo_fips + '|' + r.fiscal_year];
      const codes = r._codes.filter(Boolean);
      let g = 0;
      if (codes.length) {
        const c = await safe(`county_domain_count ${r.geo_fips} ${r.domain} FY${r.fiscal_year}`, () => awardCount(r.fiscal_year, loc(r.geo_fips), GRANT, codes));
        if (c === null) { r.award_count = null; return; }
        g = c.grants;
      }
      r.award_count = g + (r.domain === 'other' && cy ? (cy.award_count_contracts || 0) : 0);
      if (++n % 500 === 0) log(`  county-domain counts: ${n}`);
    });
  }
  for (const r of records) delete r._codes;
  if (!NO_COUNTS) { // awards the USAspending total counts but no domain's program filter matches (older awards with only zero-dollar actions in the window)
    const sumBy = {}; for (const r of records) if (r.geo_type === 'county' && r.award_count !== null) sumBy[r.geo_fips + '|' + r.fiscal_year] = (sumBy[r.geo_fips + '|' + r.fiscal_year] || 0) + r.award_count;
    for (const c of countyYear) if (c.award_count !== null) c.award_count_not_in_any_domain = c.award_count - (sumBy[c.geo_fips + '|' + c.fiscal_year] || 0);
    for (const x of recon) { const sd = records.filter((r) => r.geo_type === 'state' && r.fiscal_year === x.fiscal_year && r.award_count !== null).reduce((q, r) => q + r.award_count, 0); if (x.state_award_count !== null) x.state_award_count_not_in_any_domain = x.state_award_count - sd; }
  }

  countyYear.sort((x, y) => x.fiscal_year - y.fiscal_year || x.geo_fips.localeCompare(y.geo_fips));
  const order = { state: 0, statewide_unattributed: 1, county: 2 };
  records.sort((a, b) => a.fiscal_year - b.fiscal_year || order[a.geo_type] - order[b.geo_type] || a.geo_fips.localeCompare(b.geo_fips) || a.domain.localeCompare(b.domain));
  const out = {
    metadata: {
      source: 'USASpending.gov API v2 (search/spending_by_geography, search/spending_by_category/cfda, search/spending_by_award_count)',
      is_synthetic: false,
      generated: new Date().toISOString(),
      fiscal_year_window: 'Oct 1 (FY-1) to Sep 30 (FY); FY2008-FY2025',
      award_type_codes: { contracts: CONTRACT, grants: GRANT },
      amount_definition: 'obligations (USAspending aggregated_amount / CFDA category amount), US dollars, place_of_performance scope',
      county_rows: "estimate_basis='usaspending_county_layer': real per-county pulls, never scaled or allocated. County x domain = per-county CFDA breakdown mapped with the pipeline's CFDA map, county contracts folded into 'other'.",
      statewide_unattributed_rows: "geo_type='statewide_unattributed': state value minus sum of the 93 county values per domain (awards with no single county of performance). Consumers that filter geo_type county/state ignore them. state = sum(county) + statewide_unattributed, per FY and domain.",
      award_count: 'number of awards (USAspending spending_by_award_count) with a transaction in the FY window for the same filters; per-domain counts use program_numbers (CFDA); contracts counted in other. null = not obtained. State/county TOTAL award_count (county_year_totals, reconciliation) is USAspending\'s count of awards with any transaction in the window; domain-row counts only include awards whose CFDA program is in that domain (contracts in other), so they sum to LESS than the total: the difference is published as award_count_not_in_any_domain (older awards with no obligation transaction in the window).',
      negative_amounts: 'net deobligations are kept (not clipped); county x domain cells below 0.5 cent are omitted.',
      counties_expected: 93,
    },
    records, county_year_totals: countyYear, fiscal_year_reconciliation: recon, missing_calls: missing,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'records.json'), JSON.stringify(out));
  log(`done: records=${records.length} county_year_totals=${countyYear.length} missing_calls=${missing.length} ${new Date().toISOString()}`);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
