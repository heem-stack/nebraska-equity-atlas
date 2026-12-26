'use strict';
/**
 * Package 2 step A: LegiScan bulk dataset (op=getDatasetList / op=getDataset) for the Nebraska 109th Legislature.
 * Unzips in memory, keeps per-bill {bill_id, bill_number, session, status, status_date, history[0..], progress[0]} only.
 * Output (key-free): <outDir>/legiscan_ne_<session_id>_introduced.json
 * Uses 2 LegiScan calls total (cached afterwards). Key via lib/http.cjs only.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('../lib/http.cjs');
const LS = 'https://api.legiscan.com/';
const OUT = process.argv[2] || '.';
const SESSION = Number(process.argv[3] || 2185);

// Minimal zip reader (central directory), deflate only.
function unzip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const n = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  const files = [];
  let p = cdOff;
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const ln = buf.readUInt16LE(lho + 26), le = buf.readUInt16LE(lho + 28), ds = lho + 30 + ln + le;
    const raw = buf.slice(ds, ds + csize);
    files.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
    p += 46 + nlen + elen + clen;
  }
  return files;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const dl = await http.get(LS, { params: { op: 'getDatasetList', state: 'NE' }, secretParam: ['key', 'LEGISCAN_API_KEY'] });
  const ds = dl.datasetlist.find((d) => d.session_id === SESSION);
  if (!ds) throw new Error('session not in dataset list');
  const r = await http.get(LS, { params: { op: 'getDataset', id: SESSION, access_key: ds.access_key }, secretParam: ['key', 'LEGISCAN_API_KEY'] });
  if (r.status !== 'OK') throw new Error('getDataset status ' + r.status);
  const zip = Buffer.from(r.dataset.zip, 'base64');
  const files = unzip(zip);
  const bills = {};
  let nb = 0;
  for (const f of files) {
    if (!/\/bill\/[^/]+\.json$/.test(f.name)) continue;
    const b = JSON.parse(f.data.toString('utf8')).bill;
    nb++;
    bills[b.bill_id] = {
      bill_id: String(b.bill_id), bill_number: b.bill_number, session_id: b.session_id, status: b.status, status_date: (b.progress || []).slice(-1)[0] && (b.progress || []).slice(-1)[0].date,
      progress0: (b.progress || [])[0] || null,
      history: (b.history || []).slice(0, 3).map((h) => ({ date: h.date, action: h.action, chamber: h.chamber })),
      history_n: (b.history || []).length,
      history_min_date: (b.history || []).reduce((m, h) => (!m || h.date < m ? h.date : m), null),
      url: b.url,
    };
  }
  fs.writeFileSync(path.join(OUT, `legiscan_ne_${SESSION}_introduced.json`), JSON.stringify({ session: ds.session_name, dataset_date: ds.dataset_date, dataset_hash: ds.dataset_hash, bills }));
  console.log('files in zip', files.length, 'bills', nb, 'dataset_date', ds.dataset_date);
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
