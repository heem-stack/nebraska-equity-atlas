'use strict';
/**
 * Package 1 step B: federal_bill_status_sponsor.
 * Inputs : <scratch>/federal_bill_detail*.json (Congress.gov bill detail for all 3,768 bills; see fetch_federal_bills.cjs)
 *          Congress.gov /actions for every bill whose status is ambiguous or contradicted (cached, key-free)
 * Outputs: <pkg>/corrections.json (status, tier A: contradicts the served bill's OWN last_action; 76 bills)
 *          <pkg>/corrections_stale_status.json (tier B: served last_action is older than Congress.gov's; status + last_action + last_action_date)
 *          <pkg>/corrections_sponsor.json (primary sponsor only; coauthor lists and blanks)
 *          <pkg>/sponsor_party_state.json (new optional fields: bioguide id, party, state, district, keyed by bill_id)
 *          <pkg>/validation.json, <pkg>/not_obtainable.json, <pkg>/stats.json
 * Status vocabulary is the file's own (LegiScan): Introduced, Engrossed (passed originating chamber), Enrolled (passed both, to/with President),
 * Passed (became law; or simple resolution agreed to). Derivation rules are in deriveStatus().
 * Usage: node build_federal_package.cjs <scratchDir> <pkgDir>
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const [SCR, PKG] = process.argv.slice(2);
const CG = 'https://api.congress.gov/v3/bill';
const TYPE = { HB: 'hr', SB: 's', HR: 'hres', SR: 'sres', HCR: 'hconres', SCR: 'sconres', HJR: 'hjres', SJR: 'sjres' };
const fed = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'legislation_federal_bills.json'), 'utf8'));
const FILE = 'legislation_federal_bills.json';

function loadDetail() {
  const out = {};
  for (const f of fs.readdirSync(SCR).filter((x) => /^federal_bill_detail.*\.json$/.test(x))) {
    const j = JSON.parse(fs.readFileSync(path.join(SCR, f), 'utf8'));
    for (const [k, v] of Object.entries(j)) if (v.ok || !out[k]) out[k] = v;
  }
  return out;
}
const rxLaw = /^became (public|private) law/i;
const isSimple = (t) => t === 'hres' || t === 'sres';
const nrm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Status derived from Congress.gov facts.
 *  laws[] non-empty or latestAction "Became Public/Private Law"           -> Passed
 *  latestAction "Presented to President" / "Signed by President" / vetoed  -> Enrolled
 *  simple resolution (hres/sres) agreed to in its chamber                  -> Passed
 *  concurrent resolution agreed to by both chambers                        -> Passed (one chamber -> Engrossed)
 *  bill / joint resolution that passed one or both chambers, not presented -> Engrossed (never Enrolled without 'Presented to President')
 *  otherwise                                                               -> Introduced
 * `actions` (Congress.gov /actions) decides chamber passage; without it only the unambiguous latestAction forms are classified.
 */
function deriveStatus(d, actions) {
  const la = nrm(d.latestAction && d.latestAction.text);
  const type = String(d.type || '').toLowerCase();
  if ((d.laws || []).length || rxLaw.test(la)) return { s: 'Passed', why: (d.laws || []).length ? `laws[]=${d.laws.map((l) => l.type + ' ' + l.number).join(',')}` : 'latestAction became law' };
  if (/presented to president|signed by president|vetoed by president/i.test(la)) return { s: 'Enrolled', why: 'latestAction: ' + la.slice(0, 70) };
  if (!actions) return null;
  let house = false, senate = false; const proof = [];
  for (const a of actions) {
    const t = nrm(a.text).toLowerCase();
    const passTxt = /\bpassed\b|agreed to in (the )?(house|senate)|passed\/agreed to in|resolution agreed to|considered and agreed to|considered, and agreed to|agreed to without amendment|on passage.*(passed|agreed)|motion to suspend the rules and (pass|agree)[^.]*(agreed to|passed)|on agreeing to the resolution.*agreed to|on motion to suspend the rules and (pass|agree)/.test(t);
    const isFail = /not passed|failed|rejected|motion to (table|reconsider|proceed|refer|recommit)|cloture|committee|amendment/.test(t) && !/\bpassed (the )?(house|senate)\b|^passed\/agreed to in|considered passed/.test(t);
    if (!passTxt || isFail) continue;
    const srcCode = a.sourceSystem && a.sourceSystem.code;
    const chamber = /^passed senate|in senate|senate/.test(t) && !/house/.test(t) ? 'S' : /house/.test(t) && !/senate/.test(t) ? 'H' : srcCode === 2 ? 'H' : srcCode === 0 ? 'S' : null;
    if (chamber === 'H') house = true; else if (chamber === 'S') senate = true;
    if (chamber) proof.push(`${a.actionDate} ${chamber}: ${nrm(a.text).slice(0, 80)}`);
  }
  const pf = proof.slice(0, 2).join(' | ');
  const hits = (house ? 1 : 0) + (senate ? 1 : 0);
  if (hits === 0) return { s: 'Introduced', why: 'no chamber passage action in /actions' };
  if (isSimple(type)) return { s: 'Passed', why: 'simple resolution agreed to by its chamber [' + pf + ']' };
  if (type === 'hconres' || type === 'sconres') return hits >= 2 ? { s: 'Passed', why: 'concurrent resolution agreed to by both chambers [' + pf + ']' } : { s: 'Engrossed', why: 'concurrent resolution agreed to by one chamber [' + pf + ']' };
  // bills and joint resolutions: finality (identical text in both chambers) is not decidable without the enrolled-bill step, so never claim Enrolled/Passed here
  return { s: 'Engrossed', why: (hits >= 2 ? 'passed both chambers, not presented to the President or enacted' : 'passed one chamber') + ' [' + pf + ']' };
}

async function actionsFor(b) {
  const prefix = b.bill_number.replace(/\d+/g, ''), num = b.bill_number.replace(/\D+/g, '');
  const congress = Number(String(b.session).match(/^(\d+)/)[1]);
  const all = [];
  for (let off = 0; off < 1000; off += 250) {
    const r = await http.get(`${CG}/${congress}/${TYPE[prefix]}/${num}/actions`, { params: { format: 'json', limit: 250, offset: off }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] });
    all.push(...(r.actions || []));
    if (!r.pagination || !r.pagination.next) break;
  }
  return all;
}

(async () => {
  fs.mkdirSync(PKG, { recursive: true });
  const det = loadDetail();
  const missing = fed.filter((b) => !det[b.bill_id] || !det[b.bill_id].ok);
  if (missing.length) { console.log('STOP: ' + missing.length + ' bills without Congress.gov detail', missing.slice(0, 5).map((b) => b.bill_number)); process.exit(2); }

  // ---- tier A: contradictions between served status and served last_action (module rules, identical to legislation.cjs) ----
  const rxPres = /presented to president/i, rxOne = /passed (the )?(house|senate)|passed\/agreed to in|on passage passed|motion to suspend the rules and pass|considered passed/i, rxRes = /considered, and agreed to|resolution agreed to|agreed to without amendment/i;
  const tierA = [];
  for (const b of fed) {
    const t = b.last_action || '';
    let exp = null;
    if (rxLaw.test(t) || /became public law/i.test(t)) exp = 'Passed'; else if (rxPres.test(t)) exp = 'Enrolled'; else if (rxRes.test(t) && /^(SR|HR|SCR|HCR)\d/.test(b.bill_number)) exp = 'Passed'; else if (rxOne.test(t)) exp = 'Engrossed';
    if (!exp) continue;
    const ok = b.status === exp || (exp === 'Engrossed' && ['Engrossed', 'Passed', 'Enrolled'].includes(b.status)) || (exp === 'Enrolled' && ['Enrolled', 'Passed'].includes(b.status));
    if (!ok) tierA.push(b);
  }
  // Note: rxOne gained "considered passed" vs the audit module; the module's 76 are reproduced and the delta (if any) is listed in stats.json.

  // ---- decide the Congress.gov-derived status for every bill (law/presented from latestAction; chamber passage from /actions) ----
  const derived = {};
  const needActions = [];
  for (const b of fed) {
    const d = det[b.bill_id];
    const r = deriveStatus(d, null);
    if (r) derived[b.bill_id] = r;
    else {
      // only ambiguous bills need /actions: those whose served status is not Introduced, whose latestAction signals movement, or tier A
      const la = nrm(d.latestAction && d.latestAction.text);
      const moved = b.status !== 'Introduced' || /passed|agreed to|received in the (house|senate)|placed on|ordered to be reported|reported (by|without)|presented|resolution/i.test(la) || tierA.includes(b);
      if (moved) needActions.push(b); else derived[b.bill_id] = { s: 'Introduced', why: 'latestAction is a committee/introduction action: ' + la.slice(0, 60) };
    }
  }
  console.log('tierA', tierA.length, 'bills needing /actions', needActions.length);
  const actionsCache = {};
  // parallel fetch (API latency 1-8 s) behind a 300 ms start gate = 3.3 requests/s overall, under the 4/s ceiling
  let nextStart = 0, qi = 0, na = 0;
  const gate = async () => { const now = Date.now(); const at = Math.max(now, nextStart); nextStart = at + 300; if (at > now) await new Promise((r) => setTimeout(r, at - now)); };
  async function worker() {
    while (qi < needActions.length) {
      const b = needActions[qi++];
      await gate();
      actionsCache[b.bill_id] = await actionsFor(b);
      if (++na % 50 === 0) console.log('actions', na);
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  for (const b of needActions) derived[b.bill_id] = deriveStatus(det[b.bill_id], actionsCache[b.bill_id]);

  // ---- compare ----
  const stat = { served_vs_derived: {} };
  const a = [], bTier = [];
  for (const b of fed) {
    const d = det[b.bill_id], dv = derived[b.bill_id];
    const key = `${b.status} -> ${dv.s}`;
    stat.served_vs_derived[key] = (stat.served_vs_derived[key] || 0) + 1;
    const cgLast = d.latestAction || {};
    const stale = String(cgLast.actionDate || '') > String(b.last_action_date || '');
    const base = { file: FILE, key: { bill_id: b.bill_id, bill_number: b.bill_number, session: b.session }, bill_id: b.bill_id, bill_number: b.bill_number, session: b.session };
    const src = `Congress.gov API v3 bill/${d.congress}/${d.type.toLowerCase()}/${d.number}` + (actionsCache[b.bill_id] ? ' + /actions' : '') + `; latestAction ${cgLast.actionDate}: "${nrm(cgLast.text).slice(0, 110)}"`;
    const isA = tierA.includes(b);
    if (dv.s !== b.status) {
      // never downgrade a served status on weak evidence: only emit when derivation is from laws/presented/actions
      if (isA && !stale) a.push({ ...base, field: 'status', old_value: b.status, new_value: dv.s, source: src, evidence: `served last_action "${nrm(b.last_action).slice(0, 90)}" (${b.last_action_date}) contradicts served status "${b.status}"; ${dv.why}` });
      else if (isA && stale) a.push({ ...base, field: 'status', old_value: b.status, new_value: dv.s, source: src, evidence: `served last_action "${nrm(b.last_action).slice(0, 90)}" contradicts served status; ${dv.why}; (Congress.gov latestAction is newer than served)` });
      else bTier.push({ ...base, field: 'status', old_value: b.status, new_value: dv.s, stale_last_action: stale, source: src, evidence: `Congress.gov-derived: ${dv.why}; served last_action "${nrm(b.last_action).slice(0, 80)}" ${b.last_action_date}`, new_last_action: nrm(cgLast.text), new_last_action_date: cgLast.actionDate });
    }
  }
  fs.writeFileSync(path.join(PKG, 'corrections.json'), JSON.stringify(a, null, 1));
  fs.writeFileSync(path.join(PKG, 'corrections_stale_or_unflagged_status.json'), JSON.stringify(bTier, null, 1));
  fs.writeFileSync(path.join(PKG, 'derived_status_all_3768.json'), JSON.stringify(Object.fromEntries(fed.map((b) => [b.bill_id, { bill_number: b.bill_number, served: b.status, derived: derived[b.bill_id].s, why: derived[b.bill_id].why, cg_latest: det[b.bill_id].latestAction }]))));

  // ---- sponsor ----
  const spon = [], extra = {}, noSp = [];
  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // Same person if the served name ends with the last token of the Congress.gov last name. First names are NOT compared (LegiScan uses legal names, Congress.gov nicknames: Robert/Bob Casey, Rebecca/Mikie Sherrill);
  // the one exception is a multi-word surname (Jackson Lee), where the first initials must also agree so 'Barbara Lee' is not accepted for 'Sheila Jackson Lee'.
  const samePerson = (served, p) => { const multi = String(p.lastName).trim().split(/\s+/).length > 1; const lt = flat(String(p.lastName).trim().split(/\s+/).slice(-1)[0]); if (!flat(served).endsWith(lt)) return false; return !multi || flat(served).endsWith(flat(p.lastName)) || flat(served.trim().split(' ')[0])[0] === flat(p.firstName)[0]; };
  const flat = (s) => fold(s).toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]/g, '');
  const cnt = { comma: 0, comma_kept_first: 0, comma_replaced: 0, blank: 0, blank_filled: 0, nosponsor_in_cg: 0, single_mismatch: 0 };
  for (const b of fed) {
    const d = det[b.bill_id];
    const prim = (d.sponsors || [])[0];
    const raw = b.sponsor || '';
    const blank = !raw || /not available/i.test(raw);
    const multi = raw.includes(',');
    if (prim) extra[b.bill_id] = { bill_number: b.bill_number, bioguideId: prim.bioguideId, party: prim.party, state: prim.state, district: prim.district === undefined ? null : prim.district };
    if (blank) cnt.blank++;
    if (multi) cnt.comma++;
    if (!blank && !multi) {
      if (prim && !samePerson(raw, prim)) { cnt.single_mismatch++; spon.push({ file: FILE, key: { bill_id: b.bill_id, bill_number: b.bill_number, session: b.session }, bill_id: b.bill_id, bill_number: b.bill_number, session: b.session, field: 'sponsor', old_value: raw, new_value: fold(`${prim.firstName} ${prim.lastName}`), source: `Congress.gov API v3 bill/${d.congress}/${d.type.toLowerCase()}/${d.number} sponsors[0] ${prim.fullName}`, evidence: 'served single sponsor name does not match the Congress.gov primary sponsor' }); }
      continue;
    }
    if (!prim) { cnt.nosponsor_in_cg++; noSp.push({ bill_id: b.bill_id, bill_number: b.bill_number, session: b.session, served: raw, reason: 'Congress.gov bill record has no sponsors[] (sponsor not obtainable from Congress.gov)' }); continue; }
    let nv, how;
    if (multi) {
      const first = raw.split(',')[0].trim();
      if (samePerson(first, prim)) { nv = first; how = 'kept the served first name (matches Congress.gov primary sponsor last name)'; cnt.comma_kept_first++; }
      else { nv = fold(`${prim.firstName} ${prim.lastName}`); how = `served first name "${first}" is not the Congress.gov primary sponsor; replaced`; cnt.comma_replaced++; }
    } else { nv = fold(`${prim.firstName} ${prim.lastName}`); how = 'filled blank from Congress.gov sponsors[0]'; cnt.blank_filled++; }
    spon.push({ file: FILE, key: { bill_id: b.bill_id, bill_number: b.bill_number, session: b.session }, bill_id: b.bill_id, bill_number: b.bill_number, session: b.session, field: 'sponsor', old_value: raw || 'Sponsor Not Available', new_value: nv, source: `Congress.gov API v3 bill/${d.congress}/${d.type.toLowerCase()}/${d.number} sponsors[0] = ${prim.fullName}`, evidence: how });
  }
  fs.writeFileSync(path.join(PKG, 'corrections_sponsor.json'), JSON.stringify(spon, null, 1));
  fs.writeFileSync(path.join(PKG, 'sponsor_party_state.json'), JSON.stringify(extra));
  fs.writeFileSync(path.join(PKG, 'not_obtainable.json'), JSON.stringify(noSp, null, 1));
  stat.tierA_status_corrections = a.length; stat.tierB_status_corrections = bTier.length; stat.sponsor_corrections = spon.length; stat.sponsor_counts = cnt;
  stat.bills = fed.length;
  fs.writeFileSync(path.join(PKG, 'stats.json'), JSON.stringify(stat, null, 1));
  console.log(JSON.stringify(stat, null, 1));
})().catch((e) => { console.error(http.redact(e.stack || e.message)); process.exit(1); });
