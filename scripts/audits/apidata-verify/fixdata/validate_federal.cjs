'use strict';
/**
 * Package 1 step C: independent live re-check (cache bypassed, fresh GET) of a seeded sample of corrections against Congress.gov.
 * Usage: node validate_federal.cjs <pkgDir> [n=30]
 * Checks per sample: status-correction -> (laws[] non-empty or latestAction text) still supports new_value; sponsor-correction -> sponsors[0] last name == new_value last name.
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const PKG = process.argv[2], N = Number(process.argv[3] || 30);
const CG = 'https://api.congress.gov/v3/bill';
const TYPE = { HB: 'hr', SB: 's', HR: 'hres', SR: 'sres', HCR: 'hconres', SCR: 'sconres', HJR: 'hjres', SJR: 'sjres' };
const rd = (f) => JSON.parse(fs.readFileSync(path.join(PKG, f), 'utf8'));
let seed = 20261223; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
function pick(arr, n) { const a = [...arr]; const out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; }
(async () => {
  const A = rd('corrections.json'), B = rd('corrections_stale_or_unflagged_status.json'), S = rd('corrections_sponsor.json');
  // stratified: all 4 law bills of tier A + random others
  const lawA = A.filter((c) => /Became Public Law/i.test(c.evidence));
  const sample = [...lawA, ...pick(A.filter((c) => !lawA.includes(c)), 8), ...pick(B, 6), ...pick(S.filter((c) => /filled blank/.test(c.evidence)), 6), ...pick(S.filter((c) => /kept the served/.test(c.evidence)), 6)];
  const res = [];
  for (const c of sample) {
    const prefix = c.bill_number.replace(/\d+/g, ''), num = c.bill_number.replace(/\D+/g, ''), cg = Number(c.session.match(/^(\d+)/)[1]);
    const r = await http.get(`${CG}/${cg}/${TYPE[prefix]}/${num}`, { params: { format: 'json' }, secretParam: ['api_key', 'DATA_GOV_API_KEY'], noCache: true });
    const b = r.bill; const la = b.latestAction || {};
    let ok, detail;
    if (c.field === 'status') {
      const law = (b.laws || []).length > 0;
      let acts = [];
      if (!law) { const ra = await http.get(`${CG}/${cg}/${TYPE[prefix]}/${num}/actions`, { params: { format: 'json', limit: 250 }, secretParam: ['api_key', 'DATA_GOV_API_KEY'], noCache: true }); acts = (ra.actions || []).map((a) => String(a.text)); }
      const has = (rx) => acts.some((t) => rx.test(t)) || rx.test(String(la.text));
      if (c.new_value === 'Passed') ok = law || has(/agreed to|passed|adopted/i);
      else if (c.new_value === 'Enrolled') ok = !law && has(/presented to president/i);
      else if (c.new_value === 'Engrossed') ok = !law && has(/passed|agreed to|received in the (senate|house)/i);
      else ok = false;
      detail = `laws=${(b.laws || []).map((l) => l.number).join(',') || '-'} latestAction ${la.actionDate} "${String(la.text).slice(0, 60)}" actions=${acts.length}`;
    } else {
      const s = (b.sponsors || [])[0];
      ok = !!s && c.new_value.toLowerCase().split(' ').slice(-1)[0] === String(s.lastName).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(' ').slice(-1)[0];
      detail = s ? `sponsors[0]=${s.fullName}` : 'no sponsors';
    }
    res.push({ bill_number: c.bill_number, session: c.session.slice(0, 4), field: c.field, old: c.old_value, new: c.new_value, live: detail, ok });
  }
  fs.writeFileSync(path.join(PKG, 'validation.json'), JSON.stringify(res, null, 1));
  console.log('validated', res.length, 'ok', res.filter((x) => x.ok).length);
})().catch((e) => { console.error(http.redact(e.stack || e.message)); process.exit(1); });
