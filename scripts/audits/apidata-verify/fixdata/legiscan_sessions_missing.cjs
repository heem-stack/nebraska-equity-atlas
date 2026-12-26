'use strict';
/** Nebraska Legislature sessions not served: 101st (2009-10), 102nd (2011-12), 103rd (2013-14), 107th 1st Special (2021), 108th 1st Special (2024).
 *  LegiScan getDatasetList/getDataset (2 calls per session). Bill rows follow legislation_bills_v2.json fields plus session, introduced (history[0].date), primary sponsor.
 *  equity_* fields are NOT produced (the repo has no classifier script): left null, flagged. Key via lib/http.cjs only. */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const http = require('../lib/http.cjs'); const { writePackage } = require('./_common.cjs');
const LS = 'https://api.legiscan.com/';
const SESS = [69, 91, 1010, 1851, 2152];
function unzip(buf) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const files = [];
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8'); const ds = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    const raw = buf.slice(ds, ds + cs); files.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : raw }); p += 46 + nl + el + cl;
  } return files;
}
const bodyOf = (b) => (/^(LB|LR|LA|LRCA|LBA)/i.test(b.bill_number) ? 'L' : 'L');
(async () => {
  const dl = await http.get(LS, { params: { op: 'getDatasetList', state: 'NE' }, secretParam: ['key', 'LEGISCAN_API_KEY'] });
  const out = [], summary = [];
  for (const sid of SESS) {
    const ds = dl.datasetlist.find((d) => d.session_id === sid); if (!ds) { summary.push({ sid, error: 'not in dataset list' }); continue; }
    const r = await http.get(LS, { params: { op: 'getDataset', id: sid, access_key: ds.access_key }, secretParam: ['key', 'LEGISCAN_API_KEY'] });
    const files = unzip(Buffer.from(r.dataset.zip, 'base64')); let n = 0;
    for (const f of files) {
      if (!/\/bill\/[^/]+\.json$/.test(f.name)) continue;
      const b = JSON.parse(f.data.toString('utf8')).bill; n++;
      const hist = (b.history || []).slice().sort((x, y) => (x.date < y.date ? -1 : 1));
      const prim = (b.sponsors || []).find((s) => s.sponsor_type_id === 1) || (b.sponsors || [])[0] || null;
      const prog = (b.progress || []); const last = (b.history || []).slice(-1)[0] || {};
      out.push({
        bill_id: String(b.bill_id), bill_number: b.bill_number, bill_type: /^LR/.test(b.bill_number) ? 'R' : 'B', body: bodyOf(b),
        title: b.title, description: b.description, status: String(b.status), status_date: b.status_date || (prog.slice(-1)[0] && prog.slice(-1)[0].date) || null,
        last_action_date: last.date || null, last_action: last.action || null, url: b.url, session: ds.session_title, session_name: b.session && b.session.session_name, session_id: sid,
        introduced: hist[0] ? hist[0].date : null, sponsor: prim ? prim.name : null, sponsor_people_id: prim ? prim.people_id : null,
        equity_keyword: null, keywords: null, equity_domain: null, equity_domains: null, domain_confidence: null, quality_flag: 'equity_classification_not_applied',
      });
    }
    summary.push({ session_id: sid, title: ds.session_title, dataset_date: ds.dataset_date, bills: n });
  }
  const dir = writePackage('legislation_sessions_missing', { 'rows.json': out, 'sessions_summary.json': summary });
  console.log(dir, out.length, JSON.stringify(summary));
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
