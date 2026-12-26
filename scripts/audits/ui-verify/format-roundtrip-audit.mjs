// stat-ui: for published values in the shards, render each the way the pages do (lib/indicator-registry.ts formatIndicatorValue, re-implemented here so
// the script is plain node) and check the text against the value: round-trip within display rounding; a non-zero value that displays as zero;
// a share above 100%; a negative where the unit cannot be negative. Read-only.
//   node scripts/audits/ui-verify/format-roundtrip-audit.mjs --levels=state,county [--every=N]   (OUT=file.json writes every finding group)
import fs from 'node:fs';
import { shardIds, readRows } from './geo-shard-io.mjs'; // each geography is read as core + parts

const reg = JSON.parse(fs.readFileSync('public/data/indicator_registry.json', 'utf8')).indicators;
const fixed = (v, d) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

function fmt(meta, v) {
  const d = meta.decimals;
  switch (meta.unit) {
    case 'percent_0_100': return `${fixed(v, d)}%`;
    case 'proportion': return `${fixed(v * 100, d)}%`;
    case 'percent_change': return `${v > 0 ? '+' : ''}${fixed(v, d)}%`;
    case 'usd': return `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
    case 'rate_per_100k': return `${fixed(v, d)} per 100k`;
    case 'rate': return meta.per ? `${fixed(v, d)} ${meta.per}` : fixed(v, d);
    case 'zscore': return `${fixed(v, 2)} σ`;
    case 'quintile': return `Q${fixed(v, 0)}`;
    case 'percentile': return `${fixed(v, 0)}th percentile`;
    case 'ratio': return `${fixed(v, d)}x`;
    case 'years': return `${fixed(v, d)} yrs`;
    default: return fixed(v, d);
  }
}

const levels = (process.argv.find((a) => a.startsWith('--levels='))?.split('=')[1] ?? 'state,county').split(',');
const every = Number(process.argv.find((a) => a.startsWith('--every='))?.split('=')[1] ?? 1);
const stats = { rows: 0, roundtripBad: 0, zeroDisplay: 0, pctOver100: 0, negPct: 0 };
const agg = new Map();
function note(kind, id, m, v, txt) {
  const k = `${kind}|${id}|${m}`;
  let a = agg.get(k);
  if (!a) { a = { kind, id, m, n: 0, ex: [] }; agg.set(k, a); }
  a.n++;
  if (a.ex.length < 3) a.ex.push(`${v} -> ${txt}`);
}

for (const level of levels) {
  const files = shardIds(level); // geographies only: part files are read as part of their geography
  files.forEach((sid, fi) => {
    if (fi % every) return;
    for (const [id, , , v, s, m] of readRows(level, sid)) {
      if (v == null || s > 0 || typeof v !== 'number') continue;
      const base = reg[id];
      if (!base || base.hidden) continue;
      const meta = { ...base, ...(base.measures?.[m] ?? {}) };
      const txt = fmt(meta, v);
      stats.rows++;
      const num = Number(txt.replace(/[^0-9.\-+]/g, '').replace(/^\+/, ''));
      const want = meta.unit === 'proportion' ? v * 100 : v;
      const d = meta.unit === 'usd' || meta.unit === 'quintile' ? 0 : meta.unit === 'zscore' ? 2 : meta.decimals;
      const tol = 0.5 * Math.pow(10, -d) + 1e-9 + (meta.unit === 'usd' ? 0.5 : 0);
      if (meta.unit !== 'percentile' && Number.isFinite(num) && Math.abs(Math.abs(num) - Math.abs(want)) > tol) { stats.roundtripBad++; note('ROUNDTRIP', id, m, v, txt); }
      if (want !== 0 && /^[-+]?\$?0(\.0+)?(%| |$)/.test(txt.replace(/^-/, ''))) { stats.zeroDisplay++; note('NONZERO_SHOWS_ZERO', id, m, v, txt); }
      if ((meta.unit === 'percent_0_100' || meta.unit === 'proportion') && want > 100.0001) { stats.pctOver100++; note('PCT_OVER_100', id, m, v, txt); }
      if ((meta.unit === 'percent_0_100' || meta.unit === 'proportion') && want < 0 && !meta.signed) { stats.negPct++; note('PCT_NEGATIVE', id, m, v, txt); }
    }
  });
}
console.log(JSON.stringify(stats));
const out = [...agg.values()].sort((a, b) => b.n - a.n);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
for (const a of out.slice(0, 40)) console.log(a.kind, a.id, a.m, a.n, a.ex.join(' ; '));
