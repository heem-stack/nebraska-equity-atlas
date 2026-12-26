// Cached, atomic, polite download of an NCES file into the shared source cache: node download.mjs <url> [subdir]
// Dest = C:/Users/meeha/gate-scratch/source-cache/ccd/<subdir>/<file name>; skipped if already there; temp-then-rename; one retry round with backoff on 5xx.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { SRC, PULL_LOG, sleep } from './_lib.mjs';
export async function download(url, sub = 'nces-raw') {
  const dir = path.join(SRC, sub); fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, decodeURIComponent(url.split('/').pop())); if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return { dest, cached: true };
  let err;
  for (let a = 0; a < 4; a++) {
    const t0 = Date.now(); const tmp = dest + '.part' + process.pid;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'nea-data-pull/1.0 (education ccd)' } });
      fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: url, status: res.status, attempt: a }) + '\n');
      if (res.status === 200) {
        const buf = Buffer.from(await res.arrayBuffer()); fs.writeFileSync(tmp, buf); fs.renameSync(tmp, dest);
        const sha = crypto.createHash('sha256').update(buf).digest('hex');
        fs.appendFileSync(path.join(SRC, 'downloads.jsonl'), JSON.stringify({ ts: new Date().toISOString(), url, file: dest, bytes: buf.length, sha256: sha, ms: Date.now() - t0 }) + '\n');
        return { dest, cached: false, bytes: buf.length };
      }
      if (res.status === 403 || res.status === 401 || res.status === 404) { fs.appendFileSync(path.join(SRC, 'downloads.jsonl'), JSON.stringify({ ts: new Date().toISOString(), url, status: res.status, evidence: 'not retried' }) + '\n'); return { dest: null, status: res.status }; }
      err = new Error('HTTP ' + res.status);
    } catch (e) { err = e; }
    await sleep(3000 * 2 ** a);
  }
  throw err;
}
if (process.argv[1].endsWith('download.mjs') && process.argv[2]) { const r = await download(process.argv[2], process.argv[3]); console.log(JSON.stringify(r)); }
