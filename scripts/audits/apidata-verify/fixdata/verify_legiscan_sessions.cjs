'use strict';
const http = require('../lib/http.cjs'); const fs = require('fs'); const path = require('path'); const { OUT_ROOT, served } = require('./_common.cjs');
const PKG = path.join(OUT_ROOT, 'legislation_sessions_missing');
(async () => {
  const rows = JSON.parse(fs.readFileSync(path.join(PKG, 'rows.json'), 'utf8'));
  const pick = served.sample(rows, 24, 20261224);
  let ok = 0, tot = 0; const miss = [];
  for (const r of pick) {
    const d = await http.get('https://api.legiscan.com/', { params: { op: 'getBill', id: r.bill_id }, secretParam: ['key', 'LEGISCAN_API_KEY'] });
    const b = d.bill; const hist = (b.history || []).slice().sort((x, y) => (x.date < y.date ? -1 : 1)); const prim = (b.sponsors || []).find((s) => s.sponsor_type_id === 1) || (b.sponsors || [])[0];
    const chk = { number: b.bill_number === r.bill_number, title: b.title === r.title, status: String(b.status) === r.status, introduced: (hist[0] && hist[0].date) === r.introduced, sponsor: (prim ? prim.name : null) === r.sponsor, session: b.session_id === r.session_id };
    for (const [k, v] of Object.entries(chk)) { tot++; if (v) ok++; else miss.push({ bill: r.bill_number, session: r.session_id, field: k }); }
  }
  fs.writeFileSync(path.join(PKG, 'validation_getbill_recheck.json'), JSON.stringify({ method: 'live LegiScan op=getBill (separate endpoint from the dataset download), 24 seeded-random bills x 6 fields', bills: pick.length, fieldChecks: tot, match: ok, mismatches: miss }, null, 1));
  console.log('fields', tot, 'match', ok, JSON.stringify(miss));
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
