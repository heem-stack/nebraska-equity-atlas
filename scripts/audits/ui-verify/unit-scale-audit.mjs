// stat-ui: for every (indicator, measure) in every geo shard, compare the registry unit with the observed value scale.
// Read-only. Output: JSON summary on stdout / --out file. No keys involved.
import fs from 'node:fs';
import path from 'node:path';
import { shardIds, readRows } from './geo-shard-io.mjs';
const root = process.cwd();
const reg = JSON.parse(fs.readFileSync(path.join(root, 'public/data/indicator_registry.json'), 'utf8')).indicators;
const levels = (process.argv.find(a => a.startsWith('--levels='))?.split('=')[1] ?? 'state,county,zcta,place,tract').split(',');
const outArg = process.argv.find(a => a.startsWith('--out='))?.split('=')[1];
const acc = new Map();
for (const level of levels) {
  for (const sid of shardIds(level)) { // core + parts of each geography; part files are not geographies
    for (const [id, , year, value, s, m, rawUnit] of readRows(level, sid)) {
      if (value == null || s > 0 || typeof value !== 'number') continue;
      const k = id + '||' + m;
      let a = acc.get(k);
      if (!a) { a = { id, m, n: 0, min: Infinity, max: -Infinity, neg: 0, frac: 0, gt100: 0, rawUnit, levels: new Set() }; acc.set(k, a); }
      a.n++; if (value < a.min) a.min = value; if (value > a.max) a.max = value;
      if (value < 0) a.neg++; if (value !== Math.trunc(value)) a.frac++; if (value > 100) a.gt100++;
      a.levels.add(level);
    }
  }
}
const flags = [];
for (const a of acc.values()) {
  const base = reg[a.id]; if (!base) { flags.push({ ...a, levels: [...a.levels], flag: 'NOT_IN_REGISTRY' }); continue; }
  const meta = { ...base, ...(base.measures?.[a.m] ?? {}) };
  const u = meta.unit; let flag = null;
  if (u === 'percent_0_100' && a.n >= 5 && a.max <= 1 && a.frac > 0) flag = 'PERCENT_UNIT_BUT_ALL_VALUES_LE_1';
  else if (u === 'percent_0_100' && a.max > 100.0001 && !meta.signed) flag = 'PERCENT_UNIT_VALUE_GT_100';
  else if (u === 'proportion' && a.max > 1.0001) flag = 'PROPORTION_UNIT_VALUE_GT_1';
  else if (u === 'percent_0_100' && a.min < 0 && !meta.signed) flag = 'PERCENT_NEGATIVE';
  else if (u === 'usd' && a.n >= 5 && a.max < 20 && a.frac > 0) flag = 'USD_UNIT_BUT_VALUES_LT_20_FRACTIONAL';
  else if (u === 'count' && a.n >= 5 && a.max <= 1 && a.frac > 0) flag = 'COUNT_UNIT_BUT_FRACTIONS_LE_1';
  else if (u === 'rate_per_100k' && a.max > 100000) flag = 'RATE_PER_100K_GT_100000';
  if (flag) flags.push({ id: a.id, m: a.m, n: a.n, min: a.min, max: a.max, unit: u, decimals: meta.decimals, flag, levels: [...a.levels] });
}
const res = { combos: acc.size, flagged: flags.length, flags };
if (outArg) fs.writeFileSync(outArg, JSON.stringify(res, null, 1)); else console.log(JSON.stringify(res, null, 1));
console.log('combos', acc.size, 'flagged', flags.length);
const byFlag = {}; for (const f of flags) byFlag[f.flag] = (byFlag[f.flag] || 0) + 1; console.log(byFlag);
