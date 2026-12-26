#!/usr/bin/env node
/**
 * census-verify / race-equality-screen.mjs - FORMULA-FREE screen for "one race served with another race's numbers" over EVERY served series.
 *
 * The race-letter scan (race-letter-scan.mjs) needs a verified formula, so it cannot see the ~210 Census-sourced series that have none. This screen needs
 * nothing but the shard tree: for every (indicator, geography, year, measure) it compares the value served for race X with the value served for race
 * 'white' and for 'all' at the SAME geography. Two independent Census estimates are almost never identical to the served precision (unless both are
 * 0 or 100), so a series where race X equals 'white' (or 'all') far more often than the other races do is serving one race's numbers under two labels -
 * exactly how stat-census-5 looked (aian served = iteration A = White alone, which equals the 'white' cell wherever no Hispanic White residents live).
 *
 *   node scripts/audits/census-verify/race-equality-screen.mjs [--levels=state,county,place,zcta,tract] [--min-n=15] [--rate=0.15]
 * Output: <scratch>/out/race-scan/equality-screen.json + equality-screen.csv (every series x race with its equality rates), top offenders printed.
 * Streams one shard at a time (peak RSS ~ one shard + counters). Integer values (counts, 0, 100) and suppressed cells are excluded: they coincide by chance.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './lib/census-client.mjs';
import { shardIds, readShard } from './lib/served.mjs';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const LVLS = arg('levels', 'state,county,place,zcta,tract').split(',');
const MIN_N = Number(arg('min-n', 15)); const RATE = Number(arg('rate', 0.15));
const OUT = path.join(SCRATCH, 'out', 'race-scan'); fs.mkdirSync(OUT, { recursive: true });
const C = new Map();   // `${ind}|${level}|${race}` -> { n, eqWhite, eqAll, nAll, srcs:Set }
const t0 = Date.now(); let shards = 0, rows = 0;
for (const level of LVLS) {
  for (const sid of shardIds(level)) {
    const sh = readShard(level, sid); shards++;   // core + parts
    const g = new Map();   // `${indicator}|${year}|${measure}` -> { race: value }
    for (const r of sh.rows) {
      rows++;
      if (r.s !== 0 || r.value === null || r.value === undefined || typeof r.value !== 'number') continue;
      const k = `${r.id}|${r.year}|${r.meas}`;
      let m = g.get(k); if (!m) { m = {}; g.set(k, m); }
      m[r.race] = r.value;
    }
    const srcOf = new Map(sh.rows.map((r) => [r.id, r.src]));
    for (const [k, m] of g) {
      const id = k.split('|')[0]; const ind = [id, null, null, null, null];
      const w = m.white, a = m.all;
      for (const [race, v] of Object.entries(m)) {
        if (race === 'white' || race === 'all' || v === 0 || v === 100 || Number.isInteger(v)) continue;   // integer values (counts, 0/100) coincide by chance: only non-integer rates / medians are informative
        const key = `${id}|${level}|${race}`;
        let o = C.get(key); if (!o) { o = { n: 0, eqWhite: 0, nAll: 0, eqAll: 0, src: srcOf.get(id) || '' }; C.set(key, o); }
        if (w !== undefined && !Number.isInteger(w)) { o.n++; if (v === w) o.eqWhite++; }
        if (a !== undefined && !Number.isInteger(a)) { o.nAll++; if (v === a) o.eqAll++; }
      }
    }
  }
}
const res = [...C.entries()].map(([k, o]) => { const [id, level, race] = k.split('|'); return { indicator: id, level, race, n: o.n, eqWhite: o.eqWhite, rateWhite: o.n ? o.eqWhite / o.n : 0, nAll: o.nAll, eqAll: o.eqAll, rateAll: o.nAll ? o.eqAll / o.nAll : 0, source: o.src }; });
// baseline: median rate per (race) over series with enough n
const med = (a) => { a = a.slice().sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };
const baseW = {}, baseA = {};
for (const race of new Set(res.map((r) => r.race))) { baseW[race] = med(res.filter((r) => r.race === race && r.n >= MIN_N).map((r) => r.rateWhite)); baseA[race] = med(res.filter((r) => r.race === race && r.nAll >= MIN_N).map((r) => r.rateAll)); }
const flagged = res.filter((r) => (r.n >= MIN_N && r.rateWhite >= RATE) || (r.nAll >= MIN_N && r.rateAll >= RATE)).sort((a, b) => Math.max(b.rateWhite, b.rateAll) - Math.max(a.rateWhite, a.rateAll));
fs.writeFileSync(path.join(OUT, 'equality-screen.json'), JSON.stringify({ generatedAt: new Date().toISOString(), levels: LVLS, shards, rows, minN: MIN_N, rate: RATE, baselineMedianRateWhite: baseW, baselineMedianRateAll: baseA, flagged, series: res.length }, null, 1));
fs.writeFileSync(path.join(OUT, 'equality-screen.csv'), ['indicator,level,race,n_vs_white,eq_white,rate_white,n_vs_all,eq_all,rate_all,source', ...res.filter((r) => r.n >= MIN_N || r.nAll >= MIN_N).map((r) => [r.indicator, r.level, r.race, r.n, r.eqWhite, r.rateWhite.toFixed(3), r.nAll, r.eqAll, r.rateAll.toFixed(3), r.source].join(','))].join('\n') + '\n');
console.log(`screened ${shards} shards, ${rows} rows, ${res.length} (series, level, race) in ${Math.round((Date.now() - t0) / 1000)}s; baseline median rate vs white ${JSON.stringify(baseW)}`);
console.log(`FLAGGED (n>=${MIN_N}, equality rate >= ${RATE}): ${flagged.length}`);
for (const r of flagged.slice(0, Number(arg('top', 40)))) console.log(`${r.indicator.padEnd(46)} ${r.level.padEnd(7)} ${r.race.padEnd(11)} vs white ${r.eqWhite}/${r.n} (${(r.rateWhite * 100).toFixed(0)}%)  vs all ${r.eqAll}/${r.nAll} (${(r.rateAll * 100).toFixed(0)}%)  ${r.source}`);
