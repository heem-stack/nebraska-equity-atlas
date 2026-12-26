#!/usr/bin/env node
// zcta_black_population_concentration.json vs the Census API (ACS 2024 B02001 / B01001B) and an independent recomputation of the percentile.
import './lib/boot.mjs';
import fs from 'node:fs';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { Ledger, near } from './lib/engine.mjs';
const led = new Ledger('zcta-concentration');
const F = JSON.parse(fs.readFileSync('public/data/zcta_black_population_concentration.json', 'utf8').replace(/^\uFEFF/, ''));
const B = await pullGroup(2024, 'acs5', 'B02001', 'zcta');
const Bi = await pullGroup(2024, 'acs5', 'B01001B', 'zcta');
const share = {};
for (const [z, r] of Object.entries(F.zctas)) {
  const a = B.rows.get(z)?.vars; const b = Bi.rows.get(z)?.vars;
  const blk = a?.[3]?.E ?? null, tot = a?.[1]?.E ?? null, moe = a?.[3]?.M ?? null;
  const base = { screen: 'zcta_black_population_concentration.json (Grant Builder ZIP panel)', geography_level: 'zcta', geography_id: z, race: 'black', year: 2024 };
  if (blk === null) { led.count('conc', r.black_population == null ? 'both_null' : 'served_without_api'); if (r.black_population != null) led.row({ ...base, displayed: r.black_population, authoritative: null, cause: 'file has a value but the API has no estimate for this ZCTA', severity: 'high', status: 'open' }); continue; }
  const zeroPop = tot === 0 && r.total_population == null && r.black_population == null;
  const ok = zeroPop || r.black_population === blk && r.total_population === tot && (b?.[1]?.E === blk);
  led.count('conc', ok ? 'match' : 'mismatch');
  if (!ok) led.row({ ...base, displayed: r.black_population, authoritative: blk, difference: (r.black_population ?? 0) - blk, cause: `population mismatch (file total ${r.total_population} vs API ${tot})`, severity: 'high', status: 'open' });
  if (tot > 0 && r.black_population != null) share[z] = blk / tot;
  if (blk === 0 && moe > 0) { led.count('conc', 'zero_with_moe'); }
}
// independent percentile: share of ZIPs with a strictly smaller Black share
const vals = Object.values(share);
for (const [z, r] of Object.entries(F.zctas)) {
  if (!(z in share)) continue;
  const p = (100 * vals.filter((v) => v < share[z]).length) / vals.length;
  const ok = near(r.percentile, p, 0.002);
  led.count('conc_pct', ok ? 'match' : 'mismatch');
  if (!ok) led.row({ screen: 'zcta_black_population_concentration.json percentile', geography_level: 'zcta', geography_id: z, race: 'black', year: 2024, displayed: r.percentile, authoritative: p, difference: r.percentile - p, cause: 'percentile differs from an independent recomputation over API shares', severity: 'medium', status: 'open' });
}
led.close();
console.log(JSON.stringify(led.counts));
