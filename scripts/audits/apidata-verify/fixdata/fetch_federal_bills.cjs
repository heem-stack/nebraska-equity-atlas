'use strict';
/**
 * Package 1 step A: pull Congress.gov bill detail for EVERY bill in public/data/legislation_federal_bills.json.
 * Output (key-free): <OUT>/federal_bill_detail.json  { "<bill_id>": { ok, congress, type, number, latestAction, laws, sponsors, title, introducedDate, originChamber, updateDate } }
 * Keys: only through lib/http.cjs (secretParam). Raw responses are cached key-free by http.cjs, so reruns are free.
 * Usage: node fetch_federal_bills.cjs [outDir]   (env FETCH_CONC = in-flight requests, default 8; request starts are gated to 3.3/s overall)
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');

const OUT = process.argv[2] || 'C:\\Users\\meeha\\gate-scratch\\stat-verify\\stat-apidata-fixdata';
fs.mkdirSync(OUT, { recursive: true });
const TYPE = { HB: 'hr', SB: 's', HR: 'hres', SR: 'sres', HCR: 'hconres', SCR: 'sconres', HJR: 'hjres', SJR: 'sjres' };
const CG = 'https://api.congress.gov/v3/bill';
const fed = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'legislation_federal_bills.json'), 'utf8'));

(async () => {
  const outFile = path.join(OUT, 'federal_bill_detail.json');
  // merge any part files written by earlier partial runs
  const res = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : {};
  for (const f of fs.readdirSync(OUT).filter((x) => /^federal_bill_detail_.+\.json$/.test(x))) {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')))) if (v.ok && !(res[k] && res[k].ok)) res[k] = v;
  }
  const todo = fed.filter((b) => !(res[b.bill_id] && res[b.bill_id].ok));
  console.log('todo', todo.length);
  // Rate gate: one request START every GATE_MS (3.3 req/s overall, under the 4/s ceiling) while up to CONC requests are in flight (API latency is 1-8 s).
  const GATE_MS = 300, CONC = Number(process.env.FETCH_CONC || 8);
  let nextStart = 0, idx = 0, done = 0, fail = 0;
  const gate = async () => { const now = Date.now(); const at = Math.max(now, nextStart); nextStart = at + GATE_MS; if (at > now) await new Promise((r) => setTimeout(r, at - now)); };
    async function worker() {
    while (idx < todo.length) {
      const b = todo[idx++];
      const prefix = b.bill_number.replace(/\d+/g, '');
      const num = b.bill_number.replace(/\D+/g, '');
      const congress = Number(String(b.session).match(/^(\d+)/)[1]);
      try {
        await gate();
        const r = await http.get(`${CG}/${congress}/${TYPE[prefix]}/${num}`, { params: { format: 'json' }, secretParam: ['api_key', 'DATA_GOV_API_KEY'], retries: 5 });
        const x = r.bill;
        res[b.bill_id] = {
          ok: true, congress, type: x.type, number: x.number, title: x.title, introducedDate: x.introducedDate,
          originChamber: x.originChamber, latestAction: x.latestAction || null, laws: x.laws || [],
          sponsors: (x.sponsors || []).map((s) => ({ bioguideId: s.bioguideId, firstName: s.firstName, middleName: s.middleName, lastName: s.lastName, fullName: s.fullName, party: s.party, state: s.state, district: s.district })),
          updateDate: x.updateDate,
        };
      } catch (e) {
        fail++;
        res[b.bill_id] = { ok: false, error: http.redact(e.message).slice(0, 160), congress, bill_number: b.bill_number };
      }
      if (++done % 100 === 0) { fs.writeFileSync(outFile, JSON.stringify(res)); console.log(`progress ${done}/${todo.length} fetched, ${fail} failed`); }
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  fs.writeFileSync(outFile, JSON.stringify(res));
  console.log(`done: ${Object.keys(res).length} records, ${Object.values(res).filter((x) => !x.ok).length} failed`);
})();
