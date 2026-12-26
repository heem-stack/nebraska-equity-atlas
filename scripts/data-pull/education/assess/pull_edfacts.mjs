// Pull EDFacts (Urban Institute Education Data Portal) raw responses for Nebraska into the shared source cache.
// API-bound only; one process; <= 2 req/s; first call of an uncached query often returns Cloudflare 524/500 after ~2 min while the backend
// builds the result: the retry then answers in seconds (lib.mjs retries with backoff). Usage: node pull_edfacts.mjs [districts|schools|all]
import fs from 'node:fs';
import { getJson, EVID } from './lib.mjs';
const B = 'https://educationdata.urban.org/api/v1';
const ASSESS_YEARS = [2018, 2017, 2016, 2015, 2014, 2013, 2012, 2011, 2010, 2009, 2020];
const GRAD_YEARS = [2019, 2018, 2017, 2016, 2015, 2014, 2013, 2012, 2011, 2010];
const GRADES = [99, 3, 4, 5, 6, 7, 8, 9];
const DISAGG = ['race', 'sex', 'special-populations'];
const which = process.argv[2] ?? 'all';
const jobs = [];
for (const lvl of ['school-districts', 'schools']) {
  if (which !== 'all' && which !== (lvl === 'schools' ? 'schools' : 'districts')) continue;
  for (const y of GRAD_YEARS) jobs.push([lvl, `${lvl}/edfacts/grad-rates/${y}/`]);
  for (const y of ASSESS_YEARS) for (const g of GRADES) for (const d of DISAGG) jobs.push([lvl, `${lvl}/edfacts/assessments/${y}/grade-${g}/${d}/`]);
}
const prog = `${EVID}/pull_edfacts.progress.jsonl`;
let done = 0;
for (const [lvl, route] of jobs) {
  const t0 = Date.now();
  try {
    const r = await getJson(`${B}/${route}?fips=31`, { tries: 7, timeoutMs: 175000 });
    fs.appendFileSync(prog, JSON.stringify({ route, status: r.status, count: r.json?.count ?? null, got: r.json?.results?.length ?? null, next: r.json?.next ?? null, cached: r.cached, ms: Date.now() - t0 }) + '\n');
  } catch (e) { fs.appendFileSync(prog, JSON.stringify({ route, error: String(e.message), ms: Date.now() - t0 }) + '\n'); }
  done++;
}
fs.appendFileSync(prog, JSON.stringify({ finished: which, jobs: jobs.length, done }) + '\n');
