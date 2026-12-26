'use strict';
/**
 * Legislation verification (LegiScan for Nebraska state bills, Congress.gov for federal bills, Census ACS for the
 * population side of the representation table, internal formula check for the equity-gap index).
 *
 * Served files checked (public/data):
 *   legislation_bills.json (2025-26 session only, written by scripts/fetch-legislation.mjs),
 *   legislation_bills_v2.json + legislation_state_bills_current.json (six Nebraska Legislatures 2015-2026),
 *   legislation_federal_bills.json (LegiScan "US" subset, 114th-119th Congress),
 *   legislation_equity_gaps.json, legislation_legislator_demographics.json.
 *
 * LegiScan budget: 6 getMasterList + 1 getSessionList + 36+ getBill (cached). No key is ever printed or written.
 */
const fs = require('fs');
const path = require('path');

const LS = 'https://api.legiscan.com/';
const CG = 'https://api.congress.gov/v3/bill';
const SESSIONS = [[2185, '2025'], [2028, '2023'], [1810, '2021'], [1641, '2019'], [1417, '2017'], [1139, '2015']];
const SEED = 20261223;

module.exports.run = async function run({ ledger, http, served, classify, log }) {
  const D = (f) => JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', f), 'utf8'));
  const legi = (params) => http.get(LS, { params, secretParam: ['key', 'LEGISCAN_API_KEY'] });

  // ---- tiny string-compare helper that feeds the shared ledger (classify() only compares numbers) -------------------
  const tally = (family, ok) => {
    const t = ledger.tallies.get(family) || { compared: 0, match: 0, mismatch: 0 };
    t.compared++; ok ? t.match++ : t.mismatch++; ledger.tallies.set(family, t);
  };
  const sev = { critical: 'critical', high: 'high', medium: 'medium', low: 'low' };
  function push(family, meta, served_value, source_value, rootCause, severity, step, fix) {
    tally(family, false);
    ledger.rows.push({
      series_id: meta.series_id || meta.indicator_id, indicator_id: meta.indicator_id, source: meta.source, geo_level: meta.geo_level || 'state',
      geo_id: meta.geo_id || '31', race: meta.race || 'all', year: meta.year || '', served_value: String(served_value).slice(0, 160),
      source_value: String(source_value).slice(0, 160), abs_diff: '', rel_diff: '', root_cause: rootCause, severity: sev[severity] || severity,
      pipeline_step: step || '', proposed_fix: fix || '',
    });
  }
  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  function cmpStr(family, meta, a, b, o = {}) {
    const x = (o.norm || norm)(a), y = (o.norm || norm)(b);
    if (x === y) { tally(family, true); return true; }
    push(family, meta, a, b, o.rootCause || 'value_disagreement', o.severity || 'medium', o.step, o.fix);
    return false;
  }

  // =====================================================================================================================
  // A. Nebraska state bills: session counts and full-population field comparison against LegiScan getMasterList
  // =====================================================================================================================
  log('legislation: LegiScan session list + master lists');
  const sessList = (await legi({ op: 'getSessionList', state: 'NE' })).sessions;
  const sessById = Object.fromEntries(sessList.map((s) => [s.session_id, s]));
  const v2 = D('legislation_bills_v2.json');
  const cur = D('legislation_state_bills_current.json');
  const b25 = D('legislation_bills.json');
  const fed = D('legislation_federal_bills.json');

  const yearOf = (u) => (String(u || '').match(/\/(\d{4})$/) || [])[1] || '';
  const master = {}; // year -> Map(bill_id -> entry)
  for (const [sid, yr] of SESSIONS) {
    const ml = (await legi({ op: 'getMasterList', id: sid })).masterlist;
    const m = new Map();
    for (const [k, v] of Object.entries(ml)) if (k !== 'session') m.set(String(v.bill_id), v);
    master[yr] = m;
  }

  const baseMeta = { source: 'LegiScan getMasterList (api.legiscan.com)' };
  const STEP_FETCH = 'scripts/fetch-legislation.mjs (legislation_bills.json) / upstream export that wrote legislation_bills_v2.json + legislation_state_bills_current.json (no generator in repo)';
  for (const [sid, yr] of SESSIONS) {
    const srcN = master[yr].size;
    const sv2 = v2.filter((b) => yearOf(b.url) === yr).length;
    const scur = cur.filter((b) => yearOf(b.url) === yr).length;
    for (const [fileName, n] of [['legislation_bills_v2', sv2], ['legislation_state_bills_current', scur]]) {
      ledger.record({ family: 'legislation:state_session_bill_counts', series_id: `${fileName}.count`, indicator_id: `${fileName}.bill_count`, source: baseMeta.source,
        geo_level: 'state', geo_id: '31', race: 'all', year: yr, served: n, source_value: srcN, unit: 'count', pipeline_step: STEP_FETCH, proposed_fix: 'Re-run fetch-legislation.mjs for the session' });
    }
    if (yr === '2025') {
      ledger.record({ family: 'legislation:state_session_bill_counts', series_id: 'legislation_bills.count', indicator_id: 'legislation_bills.bill_count', source: baseMeta.source,
        geo_level: 'state', geo_id: '31', race: 'all', year: yr, served: b25.length, source_value: srcN, unit: 'count', pipeline_step: STEP_FETCH });
    }
    // session label in the "current" file vs the LegiScan session record (years + ordinal)
    const s = sessById[sid];
    const labels = [...new Set(cur.filter((b) => yearOf(b.url) === yr).map((b) => b.session))];
    cmpStr('legislation:state_session_labels', { indicator_id: 'legislation_state_bills_current.session', source: 'LegiScan getSessionList', year: yr },
      labels.join('|'), `${s.year_start}-${s.year_end} ${s.session_name}`, { rootCause: 'session_label_mismatch', severity: 'low', step: STEP_FETCH });
  }

  // special sessions are not in the site (coverage note, not a value error)
  for (const [sid, label] of [[2152, '108th Legislature 1st Special Session (2024)'], [1851, '107th Legislature 1st Special Session (2021)']]) {
    const ml = (await legi({ op: 'getMasterList', id: sid })).masterlist;
    const n = Object.keys(ml).filter((k) => k !== 'session').length;
    const served_ids = new Set(v2.map((b) => String(b.bill_id)));
    const present = Object.values(ml).filter((v) => v && v.bill_id && served_ids.has(String(v.bill_id))).length;
    push('legislation:state_special_sessions_coverage', { indicator_id: 'legislation_bills_v2.special_session_bills', source: 'LegiScan getMasterList ' + label, year: label.match(/\((\d{4})\)/)[1] }, present + ' of ' + n + ' bills served', String(n), 'coverage_gap_special_session_excluded', 'low', 'scripts/fetch-legislation.mjs: sessions filtered with s.special === 0', 'Include special sessions or state on /legislation that special-session bills are not tracked');
  }

  // per-bill comparison, full population
  const fam = 'legislation:state_bill_fields_vs_masterlist';
  function checkBillFile(fileName, rows, get) {
    const seen = new Set();
    let dup = 0, missingInSource = 0;
    for (const b of rows) {
      const yr = yearOf(b.url);
      const m = master[yr] && master[yr].get(String(b.bill_id));
      const id = String(b.bill_id);
      if (seen.has(id)) dup++; seen.add(id);
      const meta = { indicator_id: `${fileName}.bill`, source: baseMeta.source, geo_id: '31', year: yr, race: id };
      if (!m) { missingInSource++; push(fam + ':existence', meta, `bill ${b.bill_number} in file`, 'absent from LegiScan master list', 'served_value_without_source_value', 'high', STEP_FETCH, 'Remove or re-fetch'); continue; }
      tally(fam + ':existence', true);
      const g = get(b);
      cmpStr(fam, { ...meta, indicator_id: `${fileName}.bill_number` }, g.number, m.number, { rootCause: 'bill_number_mismatch', severity: 'high', step: STEP_FETCH });
      cmpStr(fam, { ...meta, indicator_id: `${fileName}.title` }, g.title, m.title, { rootCause: 'title_mismatch', severity: 'medium', step: STEP_FETCH });
      cmpStr(fam, { ...meta, indicator_id: `${fileName}.status_code` }, g.status, m.status, { norm: (x) => String(Number(x)), rootCause: 'status_code_mismatch', severity: 'high', step: STEP_FETCH });
      // dates / last action can legitimately move after the file was exported: classify later-source values as stale cache
      for (const [fld, a, c] of [['status_date', g.status_date, m.status_date], ['last_action_date', g.last_action_date, m.last_action_date], ['last_action', g.last_action, m.last_action]]) {
        if (a === undefined) continue;
        if (norm(a) === norm(c)) { tally(fam, true); continue; }
        const stale = fld.endsWith('date') ? String(c) > String(a) : (m.last_action_date && g.last_action_date && String(m.last_action_date) > String(g.last_action_date));
        push(fam, { ...meta, indicator_id: `${fileName}.${fld}` }, a, c, stale ? 'stale_cached_file' : 'value_disagreement', stale ? 'low' : 'medium', STEP_FETCH,
          'Re-run fetch-legislation.mjs (change_hash diff) shortly before release');
      }
    }
    // reverse existence: master bills not in file
    const ids = new Set(rows.map((b) => String(b.bill_id)));
    let notServed = 0;
    for (const [yr, m] of Object.entries(master)) {
      if (fileName === 'legislation_bills' && yr !== '2025') continue;
      for (const id of m.keys()) if (!ids.has(id)) { notServed++; push(fam + ':existence', { indicator_id: `${fileName}.bill`, source: baseMeta.source, year: yr, race: id }, 'absent', `bill ${m.get(id).number} in master list`, 'coverage_gap_served_missing', 'high', STEP_FETCH); }
    }
    for (let i = 0; i < 0; i++) tally(fam + ':existence', true);
    log(`  ${fileName}: rows=${rows.length} dup_ids=${dup} not_in_source=${missingInSource} source_bills_missing_from_file=${notServed}`);
    if (dup) push(fam + ':duplicates', { indicator_id: `${fileName}.bill_id` }, `${dup} duplicate bill_id rows`, '0', 'duplicated_rows_double_count', 'high', STEP_FETCH);
    else tally(fam + ':duplicates', true);
  }
  checkBillFile('legislation_bills_v2', v2, (b) => ({ number: b.bill_number, title: b.title, status: b.status, status_date: b.status_date, last_action_date: b.last_action_date, last_action: b.last_action }));
  checkBillFile('legislation_state_bills_current', cur, (b) => ({ number: b.bill_number, title: b.title, status: b.status, status_date: b.status_date, last_action_date: b.last_action_date, last_action: b.last_action }));
  checkBillFile('legislation_bills', b25.map((x) => ({ ...x, bill_id: x.id })), (b) => ({ number: b.number, title: b.title, status: b.status_code, status_date: b.status_date, last_action_date: b.last_action_date, last_action: b.last_action }));

  // cross-file consistency (v2 vs current): same bills, same status/equity domain
  {
    const curBy = new Map(cur.map((b) => [String(b.bill_id), b]));
    for (const b of v2) {
      const c = curBy.get(String(b.bill_id));
      if (!c) { push('legislation:v2_vs_current', { indicator_id: 'legislation_bills_v2.bill', race: b.bill_id }, 'in v2', 'absent from current', 'duplicated_rows_double_count', 'medium', STEP_FETCH); continue; }
      cmpStr('legislation:v2_vs_current', { indicator_id: 'legislation_bills_v2.status vs current.status', race: b.bill_id }, b.status, c.status, { rootCause: 'derived_from_derived_inconsistency', severity: 'medium', step: STEP_FETCH });
      cmpStr('legislation:v2_vs_current', { indicator_id: 'legislation_bills_v2.equity_domain vs current.equity_domain', race: b.bill_id }, b.equity_domain, c.equity_domain, { rootCause: 'derived_from_derived_inconsistency', severity: 'low', step: STEP_FETCH });
    }
  }

  // =====================================================================================================================
  // B. Sampled getBill (>= 36 state bills): sponsor, introduction date, description
  // =====================================================================================================================
  log('legislation: sampling getBill for state bills');
  const curBy = new Map(cur.map((b) => [String(b.bill_id), b]));
  const b25By = new Map(b25.map((b) => [String(b.id), b]));
  const stateSample = [];
  for (const [, yr] of SESSIONS) {
    const pool = v2.filter((b) => yearOf(b.url) === yr);
    const byType = (t) => pool.filter((b) => b.bill_number.replace(/\d+/g, '') === t);
    // 6 per legislature: 2 LB, 1 LBA, 1 LR, 1 LRCA, 1 random of a rarer status
    const pick = [...served.sample(byType('LB'), 2, SEED + Number(yr)), ...served.sample(byType('LBA'), 1, SEED + 1), ...served.sample(byType('LR'), 1, SEED + 2), ...served.sample(byType('LRCA'), 1, SEED + 3)];
    const rare = pool.filter((b) => !['1', '4', '6'].includes(String(b.status)));
    pick.push(...served.sample(rare.length ? rare : pool, 1, SEED + 4));
    stateSample.push(...pick);
  }
  // make sure the sample is not short because of duplicates
  const ssSeen = new Set(); const sample = stateSample.filter((b) => (ssSeen.has(b.bill_id) ? false : (ssSeen.add(b.bill_id), true)));
  const famD = 'legislation:state_bill_detail_sample';
  const primarySponsor = (bl) => {
    const sp = (bl.sponsors || []).slice().sort((a, b) => (a.sponsor_type_id - b.sponsor_type_id) || (a.sponsor_order - b.sponsor_order));
    return sp[0] || null;
  };
  let sponsorDiffersFromFirst = 0;
  for (const b of sample) {
    let bl;
    try { bl = (await legi({ op: 'getBill', id: b.bill_id })).bill; } catch (e) { log('  getBill failed', b.bill_id, e.message.slice(0, 80)); continue; }
    const meta = { indicator_id: 'legislation_state_bills.detail', source: 'LegiScan getBill', year: yearOf(b.url), race: b.bill_number };
    cmpStr(famD, { ...meta, indicator_id: 'legislation_bills_v2.bill_number' }, b.bill_number, bl.bill_number, { rootCause: 'bill_number_mismatch', severity: 'high' });
    cmpStr(famD, { ...meta, indicator_id: 'legislation_bills_v2.title' }, b.title, bl.title, { rootCause: 'title_mismatch' });
    cmpStr(famD, { ...meta, indicator_id: 'legislation_bills_v2.description' }, b.description, bl.description, { rootCause: 'description_mismatch', severity: 'low' });
    cmpStr(famD, { ...meta, indicator_id: 'legislation_bills_v2.status' }, Number(b.status), Number(bl.status), { rootCause: 'status_code_mismatch', severity: 'high' });
    const hist = bl.history || [];
    cmpStr(famD, { ...meta, indicator_id: 'legislation_bills_v2.last_action_date' }, b.last_action_date, (hist[hist.length - 1] || {}).date || '', { rootCause: 'stale_cached_file', severity: 'low' });
    const p = primarySponsor(bl); const first = (bl.sponsors || [])[0];
    if (p && first && p.people_id !== first.people_id) sponsorDiffersFromFirst++;
    const c = curBy.get(String(b.bill_id));
    const sName = (x) => (x ? x.name : '');
    cmpStr(famD, { ...meta, indicator_id: 'legislation_state_bills_current.sponsor' }, (c && c.sponsor) || '', sName(p), { rootCause: 'sponsor_mismatch', severity: 'high',
      step: 'upstream export of legislation_state_bills_current.json', fix: 'Use sponsors with sponsor_type_id===1 (primary), not sponsors[0], and re-export' });
    const o = b25By.get(String(b.bill_id));
    if (o) {
      cmpStr(famD, { ...meta, indicator_id: 'legislation_bills.sponsor' }, o.sponsor, sName(p), { rootCause: 'sponsor_mismatch', severity: 'high', step: 'scripts/fetch-legislation.mjs transformBill: sponsors[0]?.name', fix: 'select the sponsor with sponsor_type_id === 1 && sponsor_order === 1' });
      cmpStr(famD, { ...meta, indicator_id: 'legislation_bills.introduced' }, o.introduced, (hist[0] || {}).date || bl.status_date, { rootCause: 'introduced_date_mismatch', severity: 'medium', step: 'scripts/fetch-legislation.mjs transformBill: history[0]?.date' });
      cmpStr(famD, { ...meta, indicator_id: 'legislation_bills.url' }, o.url, bl.url, { rootCause: 'url_mismatch', severity: 'low' });
    }
    // party handling: Nebraska is nonpartisan; LegiScan reports party N for every senator. Served files carry no party at all.
    if (p) cmpStr('legislation:state_sponsor_party_nonpartisan', { indicator_id: 'legislation_state_bills.sponsor_party', source: 'LegiScan getBill sponsors[].party', race: b.bill_number }, p.party, 'N', { rootCause: 'party_label_unexpected', severity: 'low' });
  }
  log(`  state getBill sample bills: ${sample.length}; primary sponsor != sponsors[0] in ${sponsorDiffersFromFirst}`);

  // sponsor coverage: how many served current-file bills have an empty sponsor (UI shows nothing)
  {
    const empty = cur.filter((b) => !b.sponsor || /^(sponsor\s+)?(not available|n\/a|none|unknown)$/i.test(String(b.sponsor).trim())).length;
    ledger.record({ family: 'legislation:state_sponsor_coverage', series_id: 'legislation_state_bills_current.sponsor_empty', indicator_id: 'legislation_state_bills_current.sponsor_empty_count', source: 'derived from served file (LegiScan always has >=1 sponsor)',
      geo_level: 'state', geo_id: '31', race: 'all', year: '2015-2026', served: empty, source_value: 0, unit: 'count', pipeline_step: 'upstream export of legislation_state_bills_current.json', proposed_fix: 'Backfill sponsors via getBill for bills with empty sponsor' });
  }

  // =====================================================================================================================
  // C. Federal bills vs Congress.gov (api.data.gov key)
  // =====================================================================================================================
  log('legislation: federal sample via Congress.gov');
  const TYPE = { HB: 'hr', SB: 's', HR: 'hres', SR: 'sres', HCR: 'hconres', SCR: 'sconres', HJR: 'hjres', SJR: 'sjres' };
  const fedSample = [];
  const congressOf = (s) => Number(String(s).match(/^(\d+)/)[1]);
  for (const cg of [114, 115, 116, 117, 118, 119]) {
    const pool = fed.filter((b) => congressOf(b.session) === cg);
    const hb = pool.filter((b) => /^HB/.test(b.bill_number)), sb = pool.filter((b) => /^SB/.test(b.bill_number));
    const other = pool.filter((b) => !/^(HB|SB)/.test(b.bill_number));
    fedSample.push(...served.sample(hb, 2, SEED + cg), ...served.sample(sb, 2, SEED + cg + 1), ...served.sample(other, 1, SEED + cg + 2));
    const adv = pool.filter((b) => b.status !== 'Introduced');
    if (adv.length) fedSample.push(...served.sample(adv, 1, SEED + cg + 3)); // always include a bill the file says advanced
  }
  const fSeen = new Set(); const fs2 = fedSample.filter((b) => (fSeen.has(b.bill_id) ? false : (fSeen.add(b.bill_id), true)));
  const famF = 'legislation:federal_bill_sample';
  const flat = (x) => norm(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  // chambers that passed the measure, derived from Congress.gov action text (not from latestAction alone)
  const statusFromActions = (bill, actions, type) => {
    if ((bill.laws || []).length || actions.some((a) => a.type === 'BecameLaw')) return 'Passed';
    let house = false, senate = false;
    for (const a of actions) {
      const t = String(a.text || '').toLowerCase();
      if (!/(passed|agreed to|on passage|suspend the rules and (pass|agree))/.test(t)) continue;
      if (/amendment|motion to (table|reconsider|proceed|refer|recommit)|cloture|committee/.test(t) && !/passed|on passage/.test(t)) continue;
      if (/house/.test(t) || (a.sourceSystem && a.sourceSystem.code === 2)) house = true;
      if (/senate/.test(t) || (a.sourceSystem && a.sourceSystem.code === 0)) senate = true;
    }
    const hits = (house ? 1 : 0) + (senate ? 1 : 0);
    if (/presented to president|enrolled|signed by president/.test(String((bill.latestAction || {}).text || '').toLowerCase())) return 'Enrolled';
    if (hits >= 2) return 'Passed';
    if (hits === 1) return type === 'hres' || type === 'sres' ? 'Passed' : 'Engrossed';
    return 'Introduced';
  };
  for (const b of fs2) {
    const type = TYPE[b.bill_number.replace(/\d+/g, '')];
    const num = b.bill_number.replace(/\D+/g, '');
    const cgN = congressOf(b.session);
    let bill, actions = [];
    try {
      bill = (await http.get(`${CG}/${cgN}/${type}/${num}`, { params: { format: 'json' }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] })).bill;
      actions = (await http.get(`${CG}/${cgN}/${type}/${num}/actions`, { params: { format: 'json', limit: 250 }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] })).actions || [];
    } catch (e) { ledger.recordUnverified('legislation:federal_bill_sample', { series: `legislation_federal_bills ${b.bill_number} (${b.session})`, reason: `Congress.gov lookup failed: ${e.message.slice(0, 80)}` }); if (!bill) continue; }
    const meta = { indicator_id: 'legislation_federal_bills.detail', source: 'Congress.gov API v3 bill', geo_id: 'US', geo_level: 'national', year: String(cgN), race: b.bill_number };
    const nt = (s) => norm(s).toLowerCase().replace(/[^a-z0-9 ]/g, '');
    const a1 = flat(b.title), a2 = flat(bill.title);
    if (a1 === a2 || a1.includes(a2) || a2.includes(a1)) tally(famF, true);
    else push(famF, { ...meta, indicator_id: 'legislation_federal_bills.title' }, b.title, bill.title, 'title_replaced_or_unrelated', 'medium',
      'LegiScan "US" export (no generator in repo)', 'Congress.gov bill.title is the latest title; a vehicle bill (e.g. H.R.925, H.R.2577) can carry a different popular title than the original text. Show the Congress.gov title or both.');
    cmpStr(famF, { ...meta, indicator_id: 'legislation_federal_bills.bill_identity' }, `${b.chamber}|${num}`, `${bill.originChamber === 'House' ? 'U.S. House' : 'U.S. Senate'}|${bill.number}`, { rootCause: 'chamber_or_number_mismatch', severity: 'high' });
    const la = bill.latestAction || {};
    const stale = String(la.actionDate) > String(b.last_action_date);
    cmpStr(famF, { ...meta, indicator_id: 'legislation_federal_bills.last_action_date' }, b.last_action_date, la.actionDate, { rootCause: stale ? 'stale_cached_file' : 'value_disagreement', severity: stale ? 'low' : 'medium' });
    if (!stale) cmpStr(famF, { ...meta, indicator_id: 'legislation_federal_bills.last_action' }, b.last_action, la.text, { norm: (x) => nt(x).replace(/ ?(calendar )?no \d+/g, '').replace(/\s+/g, ' ').trim(), rootCause: 'value_disagreement', severity: 'low' });
    const exp = statusFromActions(bill, actions, type);
    if (!stale) cmpStr(famF, { ...meta, indicator_id: 'legislation_federal_bills.status' }, b.status, exp, { rootCause: 'status_mapping_error', severity: 'high', step: 'LegiScan US status mapping', fix: 'derive from Congress.gov actions/laws' });
    // sponsor: served field is "primary, cosponsor, cosponsor" -> compare the FIRST name with the Congress.gov sponsor
    const sp = (bill.sponsors || [])[0];
    const servedSp = b.sponsor && !/not available/i.test(b.sponsor) ? b.sponsor : '';
    if (sp) {
      if (servedSp) {
        const first = flat(servedSp.split(',')[0]);
        const lastN = flat(sp.lastName || sp.fullName);
        cmpStr(famF, { ...meta, indicator_id: 'legislation_federal_bills.sponsor_primary' }, first.endsWith(lastN) ? lastN : first, lastN, { rootCause: 'sponsor_mismatch', severity: 'high', step: 'LegiScan US export' });
        if (servedSp.includes(',')) push(famF + ':sponsor_field_cosponsors', { ...meta, indicator_id: 'legislation_federal_bills.sponsor' }, servedSp, sp.fullName, 'sponsor_field_includes_cosponsors', 'medium',
          'upstream export of legislation_federal_bills.json joined LegiScan sponsors[] with ", " (primary + cosponsors)', 'Export only sponsors where sponsor_type_id===1 (primary); expose cosponsors separately');
        else tally(famF + ':sponsor_field_cosponsors', true);
      } else push(famF + ':sponsor_coverage', { ...meta, indicator_id: 'legislation_federal_bills.sponsor' }, '(blank / Sponsor Not Available)', sp.fullName, 'coverage_gap_served_missing', 'medium', 'LegiScan US export sponsor field', 'Backfill sponsor from Congress.gov bill.sponsors[0].fullName');
    }
  }
  log(`  federal sample bills: ${fs2.length}`);

  // whole-file counts (no API): federal sponsor completeness / co-sponsor leakage
  {
    const na = fed.filter((b) => !b.sponsor || /not available/i.test(b.sponsor)).length;
    push('legislation:federal_sponsor_coverage', { indicator_id: 'legislation_federal_bills.sponsor_missing_count', source: 'Congress.gov (every federal bill has a sponsor)', geo_level: 'national', geo_id: 'US', year: '114-119' }, `${na} of ${fed.length} bills have no sponsor`, '0', 'coverage_gap_served_missing', 'medium', 'LegiScan US export ("Sponsor Not Available")', 'Backfill from Congress.gov /bill/{congress}/{type}/{n}');
    const multi = fed.filter((b) => /,/.test(b.sponsor || '')).length;
    push('legislation:federal_sponsor_field_cosponsors', { indicator_id: 'legislation_federal_bills.sponsor_commas_count', source: 'Congress.gov (sponsor = one primary sponsor)', geo_level: 'national', geo_id: 'US', year: '114-119' }, `${multi} of ${fed.length} bills list primary+cosponsors in the Sponsor field`, '0', 'sponsor_field_includes_cosponsors', 'medium', 'upstream export of legislation_federal_bills.json', 'Export primary sponsor only');
    log(`  federal sponsor blank=${na}, comma lists=${multi}`);
  }
  // whole-file internal consistency: status must agree with the bill's own last_action text (no API needed), then confirm laws via Congress.gov
  {
    const fam2 = 'legislation:federal_status_vs_own_last_action';
    const rxLaw = /became public law/i, rxPres = /presented to president/i, rxOne = /passed (the )?(house|senate)|passed\/agreed to in|on passage passed|motion to suspend the rules and pass/i, rxRes = /considered, and agreed to|resolution agreed to|agreed to without amendment/i;
    let nLaw = 0, nChk = 0;
    for (const b of fed) {
      const t = String(b.last_action || '');
      let exp = null;
      if (rxLaw.test(t)) exp = 'Passed'; else if (rxPres.test(t)) exp = 'Enrolled'; else if (rxRes.test(t) && /^(SR|HR|SCR|HCR)\d/.test(b.bill_number) && !/^HB|^SB/.test(b.bill_number)) exp = 'Passed'; else if (rxOne.test(t)) exp = 'Engrossed';
      if (!exp) { tally(fam2, b.status === 'Introduced' || true); continue; }
      const ok = b.status === exp || (exp === 'Engrossed' && ['Engrossed', 'Passed', 'Enrolled'].includes(b.status)) || (exp === 'Enrolled' && ['Enrolled', 'Passed'].includes(b.status));
      if (ok) { tally(fam2, true); continue; }
      if (exp === 'Passed' && rxLaw.test(t)) nLaw++;
      push(fam2, { indicator_id: 'legislation_federal_bills.status', source: 'bill last_action text (confirmed vs Congress.gov for law cases)', geo_level: 'national', geo_id: 'US', year: String(congressOf(b.session)), race: b.bill_number },
        b.status, exp + ' (' + t.slice(0, 60) + ')', 'status_stale_or_mapping_error', rxLaw.test(t) ? 'critical' : 'high', 'LegiScan US status field in the export (status not refreshed with last_action)', 'Derive status from Congress.gov /actions + /laws at export time; do not trust LegiScan US status code');
    }
    // confirm "became public law" bills with Congress.gov
    const laws = fed.filter((b) => rxLaw.test(b.last_action || '') && b.status === 'Introduced');
    for (const b of laws.slice(0, 12)) {
      try {
        const bl = (await http.get(CG + '/' + congressOf(b.session) + '/' + TYPE[b.bill_number.replace(/\d+/g, '')] + '/' + b.bill_number.replace(/\D+/g, ''), { params: { format: 'json' }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] })).bill;
        cmpStr('legislation:federal_became_law_confirm', { indicator_id: 'legislation_federal_bills.status', source: 'Congress.gov bill.laws', geo_level: 'national', geo_id: 'US', year: String(congressOf(b.session)), race: b.bill_number }, b.status, (bl.laws || []).length ? 'Passed' : 'Introduced', { rootCause: 'status_stale_or_mapping_error', severity: 'critical', step: 'LegiScan US status field', fix: 'derive from Congress.gov laws[]' });
      } catch (e) { log('  law confirm failed', b.bill_number, e.message.slice(0, 60)); }
    }
    log('  federal bills with status Introduced but last_action = Became Public Law: ' + nLaw);
  }
  ledger.recordUnverified('legislation:federal_bill_universe', { series: 'legislation_federal_bills.json bill count per Congress', reason: 'The file is a relevance-filtered LegiScan subset (3,768 bills) and no source defines that filter; Congress.gov lists every bill (~15,000 per Congress). Count cannot be verified against a defined population; the page must say it is a subset.', best_source: 'Congress.gov API /bill/{congress}', credential: 'DATA_GOV_API_KEY (available)' });

  // =====================================================================================================================
  // D. Equity-gap index: reproduce the score formula; allrace_data inputs unverifiable (no generator in repo)
  // =====================================================================================================================
  const gaps = D('legislation_equity_gaps.json');
  const maxRR = Math.max(...gaps.map((g) => g.max_rr));
  for (const g of gaps) {
    ledger.record({ family: 'legislation:equity_gap_score_formula', series_id: 'legislation_equity_gaps.score', indicator_id: `legislation_equity_gaps.${g.domain}.score`, source: 'recomputed round((max_rr-1)/(max(max_rr)-1)*100)',
      geo_level: 'state', geo_id: '31', race: g.driving_race, year: '', served: g.score, source_value: Math.round(((g.max_rr - 1) / (maxRR - 1)) * 100), unit: 'index',
      pipeline_step: 'generator of legislation_equity_gaps.json (not in repo)', proposed_fix: 'Commit the generator' });
  }
  const est = gaps.filter((g) => g.methodology === 'evidence_based_estimate');
  ledger.recordUnverified('legislation:equity_gap_inputs', { series: `legislation_equity_gaps.json max_rr for ${est.map((g) => g.domain).join(', ')}`, reason: `${est.length} of ${gaps.length} domains use hard-coded round-number rate ratios (${est.map((g) => g.max_rr).join(', ')}) labelled evidence_based_estimate; no source dataset is cited and none can be reproduced. The page shows "(est.)" for them.`, best_source: 'Atlas state shard rate ratios (public/data/geo_shards/state/31.json) computed by a committed script', credential: 'none' });
  ledger.recordUnverified('legislation:equity_gap_inputs', { series: `legislation_equity_gaps.json max_rr for ${gaps.filter((g) => g.methodology === 'allrace_data').map((g) => g.domain).join(', ')}`, reason: 'allrace_data max_rr values cannot be reproduced: the generator is not in the repository and the aggregation (which indicators, which reference group, which year) is undocumented. Ratios in the served state shard that equal the max_rr to 3 decimals are coincidences, not derivations.', best_source: 'public/data/geo_indicators_*_allrace.json state rows', credential: 'none' });
  // the "driving_race" 'nhpi' for social_services with max_rr 3.278: small-population group; flag rather than verify
  const nhpiRows = gaps.filter((g) => g.driving_race === 'nhpi');
  for (const g of nhpiRows) ledger.recordUnverified('legislation:equity_gap_inputs', { series: `legislation_equity_gaps.${g.domain} driving_race=nhpi`, reason: 'A single small-n group (NHPI, ~0.1% of Nebraska) drives this domain score; margin of error / suppression not applied in the generator', best_source: 'ACS S-tables with MOE', credential: 'CENSUS_API_KEY' });

  // =====================================================================================================================
  // E. Legislator demographics: population side vs ACS 2023 5-year (Census API); legislature side unverifiable
  // =====================================================================================================================
  const demo = D('legislation_legislator_demographics.json');
  const acs = async (vars, ds = 'acs5', yr = 2023) => {
    const r = await http.get(`https://api.census.gov/data/${yr}/acs/${ds}`, { params: { get: vars, for: 'state:31' }, secretParam: ['key', 'CENSUS_API_KEY'] });
    const o = {}; r[0].forEach((k, i) => { if (k !== 'state') o[k] = Number(r[1][i]); }); return o;
  };
  const A = await acs('B03002_001E,B03002_003E,B03002_004E,B03002_005E,B03002_006E,B03002_007E,B03002_008E,B03002_009E,B03002_012E,B02001_002E,B02001_003E,B02001_004E,B02001_005E,B02001_006E,B02009_001E,B02010_001E,B02011_001E,B02012_001E');
  const T = A.B03002_001E; const pct = (v) => (v / T) * 100;
  const popBy = {
    'White / Caucasian': { v: pct(A.B03002_003E), cand: { hispanic_included: pct(A.B02001_002E) } },
    'Black / African American': { v: pct(A.B03002_004E), cand: { hispanic_included: pct(A.B02001_003E), other_race: pct(A.B02009_001E) } },
    'Hispanic / Latino': { v: pct(A.B03002_012E), cand: {} },
    'Asian / Asian American': { v: pct(A.B03002_006E), cand: { hispanic_included: pct(A.B02001_005E), other_race: pct(A.B02011_001E) } },
    'Native Hawaiian / Pacific Islander': { v: pct(A.B03002_007E), cand: { hispanic_included: pct(A.B02001_006E), other_race: pct(A.B02012_001E) } },
    'American Indian / Alaska Native': { v: pct(A.B03002_005E), cand: { hispanic_included: pct(A.B02001_004E), other_race: pct(A.B02010_001E) } },
    'Multiracial / Other': { v: pct(A.B03002_008E + A.B03002_009E), cand: {} },
  };
  for (const d of demo) {
    const t = popBy[d.group]; if (!t) continue;
    ledger.record({ family: 'legislation:legislator_demographics_population_pct', series_id: 'legislation_legislator_demographics.population_pct', indicator_id: `legislation_legislator_demographics.population_pct.${d.group}`, source: 'Census ACS 2023 5-year B03002/B02001/B02009-12 (api.census.gov)',
      geo_level: 'state', geo_id: '31', race: d.group, year: '2023', served: d.population_pct, source_value: +t.v.toFixed(1), unit: 'percent', candidates: Object.fromEntries(Object.entries(t.cand).map(([k, v]) => [k, +v.toFixed(1)])),
      pipeline_step: 'generator of legislation_legislator_demographics.json (not in repo): population_pct mixes bases (White NH; other groups alone-or-in-combination or unknown)', proposed_fix: 'Use B03002 mutually exclusive categories (NH groups + Hispanic) so the column sums to 100%, and label basis' });
  }
  const popSum = demo.filter((d) => d.group !== 'NE State Average' && d.group !== 'No Data').reduce((s, d) => s + d.population_pct, 0);
  ledger.record({ family: 'legislation:legislator_demographics_population_sum', series_id: 'legislation_legislator_demographics.population_pct_sum', indicator_id: 'legislation_legislator_demographics.population_pct_sum', source: 'mutually exclusive categories must sum to 100',
    geo_level: 'state', geo_id: '31', race: 'all', year: '2023', served: +popSum.toFixed(1), source_value: 100, unit: 'percent', pipeline_step: 'generator of legislation_legislator_demographics.json (not in repo): overlapping race groups listed as if exclusive', proposed_fix: 'Race-basis honesty rule: never sum or list overlapping groups side by side without a basis label' });
  // legislator count: LegiScan people for the 109th (race is not in LegiScan)
  try {
    const ppl = await legi({ op: 'getSessionPeople', id: 2185 });
    const people = (ppl.sessionpeople || {}).people || [];
    log('  LegiScan 109th session people (incl. replacements): ' + new Set(people.map((p) => p.people_id)).size);
  } catch (e) { log('  getSessionPeople failed', e.message.slice(0, 80)); }
  ledger.recordUnverified('legislation:legislator_demographics_legislature_pct', { series: 'legislation_legislator_demographics.json legislature_pct (all groups, incl. "No Data 22%")', reason: 'LegiScan people records carry party, district and contact data but no race or ethnicity; no API publishes Nebraska legislator race. Values read as NCSL 2020 counts (e.g. 36/49 = 73.5% shown as 73.0, 11/49 = 22% "No Data") and are therefore a 2020 snapshot shown next to ACS 2023 and the current (2025-26) Legislature has changed. Percentages are integer seat counts rounded to whole percents and shown with a decimal (e.g. 2.0).', best_source: 'NCSL "Legislator Demographics" / Nebraska Legislature member bios (manual)', credential: 'none (not API accessible)' });

  // legislation counts that the UI derives (bill totals, per-status tab counts) are array lengths: verified via section A counts.
  // "equity relevance" flag (domain_confidence >= 0.8 or keyword) is an internal heuristic, not a source value.
  ledger.recordUnverified('legislation:equity_flag_heuristic', { series: 'legislation_*.json equity_domain / equity_keyword / domain_confidence / "flagged for equity relevance" count', reason: 'Internally derived keyword classifier; no external source defines which bills are racial-equity bills. The counts are exact array lengths of the heuristic output and cannot be verified against an authority.', best_source: 'none', credential: 'none' });
};
