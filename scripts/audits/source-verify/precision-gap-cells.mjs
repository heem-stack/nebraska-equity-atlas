#!/usr/bin/env node
/**
 * source-verify / precision-gap-cells.mjs  (Wave 1D)  -  WHICH cells are published without the precision their series is registered with.
 * Read-only, no network, no key. Uses the site's own classifier (lib/reliability.ts, bundled by loadReliability) exactly as reliability-scan.mjs does and
 * lists, per cell, every published numeric value whose classification reason is 'declared_precision_missing' (exact_count series excluded, as the audit does).
 *   node scripts/audits/source-verify/precision-gap-cells.mjs --series=remedy.csv|id,id --out=<csv>      (heavy: run under the machine lock)
 * Output CSV: series,level,gid,race,year,value,basis,unit,has_moe,has_se,n_num,n_den,src
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadReliability } from '../reliability/audit.mjs';
import { listGeographies, loadMergedShard } from '../reliability/shard-loader.mjs';
import { loadBasisMap } from '../reliability/run-support.mjs';
import { auditReasonCode } from '../reliability/audit-reason.mjs';
import { ROOT } from './lib/paths.mjs';

const SHARDS = path.join(ROOT, 'public', 'data', 'geo_shards');
const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };

function seriesSet(spec) {
  if (!spec) throw new Error('--series=<csv file with a series column | id,id,...> is required');
  if (fs.existsSync(spec)) { const [h, ...rows] = fs.readFileSync(spec, 'utf8').trim().split(/\r?\n/); const i = h.split(',').indexOf('series'); return new Set(rows.map((r) => r.split(',')[i])); }
  return new Set(spec.split(',').filter(Boolean));
}

const want = seriesSet(arg('series'));
const outFile = arg('out');
const R = loadReliability();
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators;
const BASIS = loadBasisMap(ROOT);
const ZERO_PCT_MAX = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'data-standard-constants.json'), 'utf8')).ZERO_PCT_MAX_MOE_PTS;
const fam = new Map();
const famOf = (id) => { if (!fam.has(id)) fam.set(id, R.inferSourceFamily(reg[id]?.source ?? null)); return fam.get(id); };
const lines = ['series,level,gid,race,year,value,basis,unit,has_moe,has_se,n_num,n_den,src'];
const counts = {};
for (const level of LEVELS) {
  for (const f of listGeographies(SHARDS, level)) {
    const sh = loadMergedShard(SHARDS, level, f);
    const idx = new Set(); sh.ind.forEach((x, k) => { if (want.has(x[0])) idx.add(k); });
    if (!idx.size) continue;
    for (let n = 0; n < sh.rows.length; n++) {
      const row = sh.rows[n]; const [i, ri, year, value, s, mi] = row; const extra = row[6];
      if (!idx.has(i) || s > 0 || typeof value !== 'number') continue;
      const id = sh.ind[i][0]; const race = sh.race[ri][0];
      const e = reg[id]; const meas = mi > 0 ? sh.meas[mi] : '';
      const unit = (e?.measures?.[meas]?.unit) ?? e?.unit ?? null;
      const moe = (sh.moe ? sh.moe[n] : null) ?? extra?.moe ?? null;
      const nNum = (sh.num ? sh.num[n] : null) ?? extra?.numerator ?? null;
      const nDen = (sh.den ? sh.den[n] : null) ?? extra?.denominator ?? null;
      const nSe = (sh.se ? sh.se[n] : null) ?? extra?.se ?? null;
      const flag = extra?.quality_flag ?? null;
      const pctUnit = unit === 'percent_0_100';
      const guardHidden = (typeof moe === 'number' && moe > 0 && value > 0 && moe / 1.645 / value > 0.4)
        || (typeof moe === 'number' && value === 0 && ((pctUnit && moe > ZERO_PCT_MAX) || (unit === 'proportion' && moe * 100 > ZERO_PCT_MAX)));
      if (guardHidden) continue;
      const res = R.classifyReliability({ value, moe, unit, source_family: famOf(id), geography_level: level, race, year, n_numerator: nNum, n_denominator: nDen, se: nSe,
        group_population: null, zero_is_exact: false, precision_basis: BASIS.get(id) ?? null, quality_flag: flag, noCi: true });
      if (res.status === 'unreliable') continue;
      if (auditReasonCode(res, BASIS.get(id)) !== 'declared_precision_missing') continue;
      counts[id] = (counts[id] || 0) + 1;
      lines.push([id, level, sh.gid, race, year, value, BASIS.get(id) ?? '', unit ?? '', moe != null ? 1 : 0, nSe != null ? 1 : 0, nNum ?? '', nDen ?? '', ''].join(','));
    }
  }
  console.log('level done', level, lines.length - 1);
}
if (outFile) fs.writeFileSync(outFile, lines.join('\n') + '\n');
console.log('cells', lines.length - 1, 'series', Object.keys(counts).length);
