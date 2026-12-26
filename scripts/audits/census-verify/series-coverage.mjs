#!/usr/bin/env node
/**
 * census-verify / series-coverage.mjs - for EVERY Census-sourced series in the indicator registry: was it verified against the API?
 * Output: <reports>/stat-census-series-coverage.csv  (indicator_id, label, domain, registry source, status, comparisons, agreement_pct, reason)
 * status: verified | verified_partial | unverified (reason says why: no declared spec, non-ACS family not yet re-pulled, non-API source, ...)
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH } from './lib/census-client.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const OUT_ROOT = arg('out', path.join(SCRATCH, 'out'));
const REPORTS = arg('reports', 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports');
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const agg = {};
for (const d of fs.readdirSync(OUT_ROOT, { withFileTypes: true })) {
  const cf = path.join(OUT_ROOT, d.name, 'counts.json');
  if (!d.isDirectory() || !fs.existsSync(cf)) continue;
  const c = JSON.parse(fs.readFileSync(cf, 'utf8'));
  for (const [k, v] of Object.entries(c.cells)) {
    const [fam, id, level, year, status] = k.split('|');
    const a = (agg[id] ??= { n: 0, ok: 0, levels: new Set(), years: new Set(), fam });
    if (status === '_n') { a.n += v; a.levels.add(level); a.years.add(year); }
    else if (['match', 'rounding', 'suppressed_ok'].includes(status)) a.ok += v;
  }
}
const CENSUS = /Census|ACS|American Community|Decennial|Population Estimates|SAIPE|SAHIE|QWI|LEHD|LODES|CPS|County Business|Nonemployer|Annual Business/i;
const NONAPI = { LODES: 'LODES is published as bulk files (lehd.ces.census.gov), not the Census API', 'IPUMS': 'IPUMS microdata derivative (National Equity Atlas), not an API table', 'Bureau of Justice': 'not a Census API product', HUD: 'HUD, not Census', 'County Health Rankings': 'CHR&R, not Census' };
const rows = [];
for (const [id, m] of Object.entries(reg)) {
  const src = String(m.source || '');
  if (!CENSUS.test(src) && !agg[id]) continue;
  const a = agg[id];
  let status, reason = '';
  if (a && a.n) { status = a.levels.size >= 3 ? 'verified' : 'verified_partial'; reason = `levels ${[...a.levels].join('/')}; vintages ${[...a.years].sort().join(',')}`; }
  else {
    status = 'unverified';
    const hit = Object.keys(NONAPI).find((k) => src.includes(k));
    reason = hit ? NONAPI[hit] : /ACS|American Community/i.test(src) ? 'ACS series with no declared table/variable spec in scripts/data-pull (legacy or hand-built file); provenance only from registry source string' : 'non-ACS Census product not yet re-pulled by the harness';
  }
  rows.push({ id, label: m.label, domain: m.domain, source: src.slice(0, 140), status, n: a?.n ?? 0, pct: a && a.n ? ((a.ok / a.n) * 100).toFixed(3) : '', reason });
}
const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const cols = ['id', 'label', 'domain', 'source', 'status', 'n', 'pct', 'reason'];
fs.writeFileSync(path.join(REPORTS, 'stat-census-series-coverage.csv'), cols.join(',') + '\n' + rows.map((r) => cols.map((c) => esc(r[c])).join(',')).join('\n') + '\n');
const by = rows.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
console.log('census-sourced registry series:', rows.length, JSON.stringify(by));
