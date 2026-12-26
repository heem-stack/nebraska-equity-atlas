#!/usr/bin/env node
/**
 * node scripts/data-quality/sanity-scan.mjs [--json out.json] [--only=<substr>]
 * Runs analyze() once and prints ONLY the statistical-sanity classes (sanity.mjs): a fast loop for fixing them without the full gate.
 */
import fs from 'node:fs';
import { analyze } from './analyze.mjs';
const argv = process.argv.slice(2);
const only = (argv.find((a) => a.startsWith('--only=')) ?? '').slice(7) || null;
const jsonOut = argv.includes('--json') ? argv[argv.indexOf('--json') + 1] : null;
const t0 = Date.now();
const rep = analyze({ only });
const s = rep.sanity;
const by = {};
for (const v of s.violations) { (by[v.cls] ??= { keys: 0, count: 0 }); by[v.cls].keys++; by[v.cls].count += v.count; }
console.log(`sanity-scan: ${rep.totals.rowsServed.toLocaleString()} rows, ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(JSON.stringify(s.stats));
for (const [c, o] of Object.entries(by)) console.log(c.padEnd(22), String(o.keys).padStart(6), 'keys', String(o.count).padStart(9), 'rows');
console.log('outliers for review:', s.review.outlierTotal, ' year-gap series:', s.review.yearGaps.length);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ rows: rep.totals.rowsServed, by, ...s }, null, 1));
