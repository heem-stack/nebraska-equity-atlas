// Pull (cache-fill) every ACS group the catalog needs. Single stream (<= 2 req/s via census_client). Idempotent (shared cache).
// usage: node pull.mjs <stage>   stage: sc (state+county, acs5) | fine (place,tract,zcta, acs5) | acs1 (state,county,place) | sd (school districts) | all
import fs from 'node:fs';
import { CATALOG, CATALOG_1YR, CATALOG_SD } from './catalog.mjs';
import { groupUrl, fetchGroup, checkAssert, yearsFor, letters, OPTS } from './lib.mjs';
import { STATS, censusGet, API } from '../census_client.mjs';

const stage = process.argv[2] ?? 'all';
const OUT = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/acs_pull_log.json';
const log = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { layoutFail: {}, missing: {}, stages: {} };
const t0 = Date.now(); const cpu0 = process.cpuUsage();
let n = 0, missing = 0;
async function run(catalog, geos, survey) {
  for (const spec of catalog) for (const v of spec.variants) for (const geo of geos) for (const y of yearsFor(survey, geo, v.years, !!spec.existingIds)) {
    const chk = await checkAssert(survey, y, v.table + (spec.race ? 'A' : ''), v.assert);
    if (!chk.ok) { log.layoutFail[`${survey}|${spec.key}|${v.k}|${y}`] = chk.bad; continue; }
    const groups = [...letters(spec).map((L) => v.table + (L ?? ''))]; if (spec.race && !v.noBase) groups.push(v.table);
    for (const g of groups) {
      const r = await fetchGroup(survey, y, geo, g); n++;
      if (!r) { missing++; (log.missing[`${survey}|${v.table}|${g}|${geo}`] ??= []).push(y); }
      if (n % 100 === 0) console.log(`[${new Date().toISOString().slice(11, 19)}] ${n} groups, stats ${JSON.stringify(STATS)}`);
    }
  }
}
const stages = { sc: () => run(CATALOG, ['state', 'county'], 'acs5'), fine: () => run(CATALOG, ['place', 'tract', 'zcta'], 'acs5'), acs1: () => run(CATALOG_1YR, ['state', 'county', 'place'], 'acs1'), sd: () => run(CATALOG_SD, ['sd_unified'], 'acs5') };
for (const s of stage === 'all' ? ['sc', 'fine', 'acs1', 'sd'] : [stage]) {
  const a = Date.now(); const c = process.cpuUsage();
  await stages[s]();
  log.stages[s] = { wall_s: +((Date.now() - a) / 1000).toFixed(1), cpu_s: +(((process.cpuUsage(c).user + process.cpuUsage(c).system) / 1e6)).toFixed(1), stats: { ...STATS }, rss_mb: Math.round(process.memoryUsage().rss / 1048576), groups: n, missing };
  fs.writeFileSync(OUT, JSON.stringify(log, null, 1));
  console.log('stage done', s, JSON.stringify(log.stages[s]));
}
// probe elementary / secondary school district geographies (Nebraska) at anchor vintages
for (const g of ['sd_elementary', 'sd_secondary']) for (const y of [2010, 2014, 2019, 2024]) {
  const r = await fetchGroup('acs5', y, g, 'B01001'); log.missing[`probe|${g}`] = (log.missing[`probe|${g}`] ?? []); log.probe = log.probe ?? {}; log.probe[`${g}|${y}`] = r ? r.size : 0;
}
fs.writeFileSync(OUT, JSON.stringify(log, null, 1));
console.log('DONE', ((Date.now() - t0) / 1000).toFixed(0) + 's', JSON.stringify(STATS));
