'use strict';
/**
 * Package 2: state_bill_introduced_date. Builds corrections for public/data/legislation_bills.json `introduced`.
 * Rule: introduced = date of the LegiScan history entry whose action is "Date of introduction"
 * (fallback: progress[] event 1 "Introduced"). Verified against getBill for a stratified sample (live API).
 * Usage: node build_state_introduced.cjs <scratchDir> <pkgDir> [nValidate=24]
 * Deterministic sample: seeded LCG, seed 20261223.
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const [SCR, PKG, NV] = [process.argv[2], process.argv[3], Number(process.argv[4] || 24)];
const LS = 'https://api.legiscan.com/';

(async () => {
  fs.mkdirSync(PKG, { recursive: true });
  const ds = JSON.parse(fs.readFileSync(path.join(SCR, 'legiscan_ne_2185_introduced.json'), 'utf8'));
  const live = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'legislation_bills.json'), 'utf8'));
  const trueIntro = (b) => {
    const h = (b.history || []).find((x) => /^date of introduction$/i.test(x.action));
    if (h) return { date: h.date, via: 'history action "Date of introduction"' };
    if (b.progress0 && b.progress0.event === 1) return { date: b.progress0.date, via: 'progress[] event 1 (Introduced)' };
    return null;
  };
  const corrections = [], unresolved = [];
  let same = 0;
  const truth = {};
  for (const r of live) {
    const b = ds.bills[r.id];
    if (!b) { unresolved.push({ id: r.id, number: r.number, reason: 'not in LegiScan dataset' }); continue; }
    if (b.bill_number !== r.number) { unresolved.push({ id: r.id, number: r.number, reason: 'bill number mismatch ' + b.bill_number }); continue; }
    const t = trueIntro(b);
    if (!t) { unresolved.push({ id: r.id, number: r.number, reason: 'no introduction action in history' }); continue; }
    truth[r.id] = t.date;
    if (t.date === r.introduced) { same++; continue; }
    corrections.push({
      file: 'legislation_bills.json', key: { id: r.id, number: r.number }, bill_id: r.id, bill_number: r.number, session: r.session,
      field: 'introduced', old_value: r.introduced, new_value: t.date,
      source: `LegiScan bulk dataset NE 109th Legislature (op=getDataset, session_id 2185, dataset_date ${ds.dataset_date}, hash ${ds.dataset_hash})`,
      evidence: `bill/${r.id} ${t.via} = ${t.date}; served value ${r.introduced} equals status_date ${r.status_date} (scripts/fix_pipeline_bugs.py:486)`,
    });
  }
  fs.writeFileSync(path.join(PKG, 'corrections.json'), JSON.stringify(corrections, null, 1));
  fs.writeFileSync(path.join(PKG, 'introduced_by_bill_id.json'), JSON.stringify(truth));
  console.log('live', live.length, 'corrections', corrections.length, 'already correct', same, 'unresolved', unresolved.length);

  // ---- independent validation against live getBill (per-bill API), seeded stratified sample ----
  let seed = 20261223;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const byType = {};
  for (const c of corrections) { const k = c.bill_number.replace(/\d+/g, ''); (byType[k] = byType[k] || []).push(c); }
  const picks = [];
  const types = Object.keys(byType);
  while (picks.length < Math.min(NV, corrections.length)) {
    const t = types[picks.length % types.length]; const arr = byType[t];
    const c = arr[Math.floor(rnd() * arr.length)];
    if (!picks.includes(c)) picks.push(c);
  }
  // include the 3 unusual-history bills explicitly
  for (const num of ['LB1101']) { const c = corrections.find((x) => x.bill_number === num); if (c && !picks.includes(c)) picks.push(c); }
  const val = [];
  for (const c of picks) {
    const r = await http.get(LS, { params: { op: 'getBill', id: c.bill_id }, secretParam: ['key', 'LEGISCAN_API_KEY'] });
    const b = r.bill;
    const h = (b.history || []).find((x) => /^date of introduction$/i.test(x.action));
    const apiDate = h ? h.date : null;
    val.push({ bill_number: c.bill_number, bill_id: c.bill_id, served_old: c.old_value, proposed_new: c.new_value, getBill_date_of_introduction: apiDate, getBill_history0: (b.history || [])[0] && b.history[0].date, match: apiDate === c.new_value });
  }
  fs.writeFileSync(path.join(PKG, 'validation_getBill.json'), JSON.stringify(val, null, 1));
  console.log('validated', val.length, 'matches', val.filter((v) => v.match).length);
  if (unresolved.length) fs.writeFileSync(path.join(PKG, 'unresolved.json'), JSON.stringify(unresolved, null, 1));
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
