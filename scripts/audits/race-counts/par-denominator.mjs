#!/usr/bin/env node
// Offline: results-client computePopulationShareByRace() divides each race count by the SUM of 7 group counts (white NH, black, hispanic, asian, aian, nhpi, multiracial).
// Those groups overlap (Hispanic of any race; Black/AIAN/Asian/NHPI/multiracial alone-any-origin), so the denominator exceeds the real total population. Quantify per level.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { servedRows, OUT } from './lib/engine.mjs';
const G7 = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
const out = {};
for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
  const m = new Map();
  for await (const r of servedRows(level, '2024', new Set(['acs5_b01001_population']))) { if (r.value === null) continue; const o = m.get(r.gid) ?? m.set(r.gid, {}).get(r.gid); o[r.race] = r.value; }
  const rows = [];
  for (const [gid, o] of m) {
    if (!o.all || G7.some((g) => o[g] === undefined)) continue;
    const sum = G7.reduce((s, g) => s + o[g], 0);
    const exclusive8 = o.white + o.black + o.aian + o.asian + o.nhpi + o.other + o.multiracial; // alone groups except white is NH -> overlaps only via Hispanic
    rows.push({ gid, all: o.all, sum7: sum, over: sum / o.all - 1, blackShareApp: o.black / sum, blackShareTrue: o.black / o.all, exclusive: (o.white + o.black + o.aian + o.asian + o.nhpi + o.other + o.multiracial + o.hispanic) });
  }
  const ov = rows.map((r) => r.over).sort((a, b) => a - b);
  const q = (p) => ov[Math.min(ov.length - 1, Math.floor(p * ov.length))];
  const dBlack = rows.filter((r) => r.blackShareTrue > 0).map((r) => (r.blackShareApp - r.blackShareTrue) / r.blackShareTrue).sort((a, b) => a - b);
  out[level] = { n: rows.length, denominator_overstatement_median: ov.length ? +q(0.5).toFixed(4) : null, p90: ov.length ? +q(0.9).toFixed(4) : null, max: ov.length ? +ov.at(-1).toFixed(4) : null,
    black_share_understated_median_rel: dBlack.length ? +dBlack[Math.floor(dBlack.length / 2)].toFixed(4) : null, example: rows.find((r) => r.gid === (level === 'county' ? '31055' : level === 'state' ? '31' : rows[0]?.gid)) };
}
fs.writeFileSync(path.join(OUT, 'par-denominator.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
