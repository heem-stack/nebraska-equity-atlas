// Parallel (limited) cached fetch of Urban Education Data Portal routes. Usage: node fetch_queue.mjs <routes-file> [workers=3]
// routes-file: one route per line (relative to /api/v1/), lines starting with # ignored.
import fs from 'node:fs';
import { urbanAll } from './_lib.mjs';
const file = process.argv[2]; const W = Number(process.argv[3] || 3);
const routes = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
let i = 0, ok = 0, bad = 0;
async function worker(id) {
  while (i < routes.length) {
    const r = routes[i++]; const t0 = Date.now();
    try {
      const x = await urbanAll(r, { tries: 6, timeout: 170000 });
      console.log(`${new Date().toISOString().slice(11, 19)} w${id} ${x.status} rows=${x.results?.length ?? '-'}/${x.count ?? '-'} pages=${x.pages} ${Math.round((Date.now() - t0) / 1000)}s ${r}`);
      if (x.status === 200) ok++; else bad++;
    } catch (e) { bad++; console.log(`${new Date().toISOString().slice(11, 19)} w${id} ERR ${String(e.message).slice(0, 60)} ${r}`); }
  }
}
await Promise.all(Array.from({ length: W }, (_, k) => worker(k + 1)));
console.log(`done ok=${ok} bad=${bad} of ${routes.length}`);
