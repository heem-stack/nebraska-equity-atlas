// Probe Urban Institute Education Data Portal routes for Nebraska (fips=31): status, count, fields, sample row. Output summary only.
import { getCached, URBAN, EVID } from './_lib.mjs';
import fs from 'node:fs';
const routes = process.argv.slice(2);
const out = [];
for (const r of routes) {
  const url = `${URBAN}/${r}`;
  try {
    const t0 = Date.now(); const x = await getCached(url, { tries: 2, timeout: 170000 });
    const b = x.body;
    const row = b?.results?.[0];
    const line = { route: r, status: x.status, count: b?.count, got: b?.results?.length, next: !!b?.next, ms: Date.now() - t0, fields: row ? Object.keys(row).join(',') : x.snippet };
    console.log(JSON.stringify(line)); out.push(line);
    if (row) console.log('   sample:', JSON.stringify(row).slice(0, 600));
  } catch (e) { console.log(JSON.stringify({ route: r, error: String(e.message) })); }
}
fs.appendFileSync(EVID + '/probe-log.jsonl', out.map((o) => JSON.stringify(o)).join('\n') + '\n');
