#!/usr/bin/env node
/**
 * Regenerates public/data/rei_scores.json from the PRISTINE snapshot (saved once to the originals dir) keeping only indicators that
 * may legally feed a disparity index: registry comparableAcrossRaces=true, not composition, unit not count/ratio/index.
 * Formula is unchanged (verified on all 209 geos, see rei_inputs.json): IoD_i = 100*mean_g|RR_g-1|, domain = mean IoD_i,
 * REI = 100 - mean domain IoD over the domains that still have indicators, clamped to [0,100].
 * Adds: n_domains_live, excluded_count_indicators (ids dropped), detail_available (false = city rows that carry no per-indicator
 * detail, so exclusions cannot be applied to them; flagged 'unverified' in rei_inputs.json).
 *   node scripts/data-quality/build-rei-scores.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, __dirname } from './lib.mjs';
const BACKUP = process.env.DQ_BACKUP_DIR ?? 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/dq-originals';
const cur = path.join(DATA_DIR, 'rei_scores.json');
const bak = path.join(BACKUP, 'rei_scores.json');
fs.mkdirSync(BACKUP, { recursive: true });
if (!fs.existsSync(bak)) fs.copyFileSync(cur, bak);
const src = JSON.parse(fs.readFileSync(bak, 'utf8'));
const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const r2 = (x) => Math.round(x * 100) / 100;
const eligible = (id) => { const m = reg[id]; return !!m && m.comparableAcrossRaces === true && !m.composition && !m.hidden && !['count', 'ratio', 'index', 'zscore', 'quintile', 'percentile', 'percent_change'].includes(m.unit); };
const out = [];
let dropped = 0;
for (const g of src) {
  const hasDetail = Object.values(g.domains ?? {}).some((d) => d.indicators?.length);
  if (!hasDetail) { out.push({ ...g, n_domains_live: g.n_domains, excluded_count_indicators: [], detail_available: false }); continue; }
  const domains = {}, excluded = [], rrByRace = {};
  for (const [dn, d] of Object.entries(g.domains)) {
    const kept = [];
    for (const i of d.indicators ?? []) {
      if (!eligible(i.indicator_id)) { excluded.push(`${dn}/${i.indicator_id}`); continue; }
      const rrs = Object.values(i.race_rrs);
      kept.push({ ...i, iod: r2(100 * mean(rrs.map((v) => Math.abs(v - 1)))) });
      for (const [r, v] of Object.entries(i.race_rrs)) (rrByRace[r] = rrByRace[r] ?? []).push(Math.abs(v - 1) * 100);
    }
    if (kept.length) domains[dn] = { iod: r2(mean(kept.map((k) => k.iod))), n_indicators: kept.length, indicators: kept };
  }
  const ds = Object.fromEntries(Object.entries(domains).map(([k, v]) => [k, v.iod]));
  const vals = Object.values(ds);
  dropped += excluded.length;
  out.push({
    ...g, rei: vals.length ? r2(Math.min(100, Math.max(0, 100 - mean(vals)))) : null, n_domains: vals.length, n_domains_live: vals.length,
    domain_scores: ds, domains, race_disparity: Object.fromEntries(Object.entries(rrByRace).map(([r, a]) => [r, r2(mean(a))])),
    excluded_count_indicators: [...new Set(excluded)], detail_available: true,
  });
}
fs.writeFileSync(cur, JSON.stringify(out));
const st = out.find((g) => g.geo_id === '31');
console.log(`rei_scores.json regenerated: ${out.length} geos, ${dropped} indicator inputs excluded; statewide REI ${src.find((g) => g.geo_id === '31').rei} -> ${st.rei}, domains ${JSON.stringify(st.domain_scores)}`);
