#!/usr/bin/env node
/**
 * scripts/data-quality/profile.mjs -- reproducible profile of every row-bearing file in public/data.
 *
 *   node scripts/data-quality/profile.mjs [--only=<substr>] [--out=<dir>]
 *
 * Writes <out>/profile.json (machine-readable) and <out>/profile.md (short human summary).
 * Default out dir: scripts/data-quality/reports/.
 *
 * Statistics are robust only (median / MAD / IQR / percentiles); never mean/SD. Defects are judged
 * on the rows the app actually SERVES (wired file, minus excludeIndicatorIds and the row-level
 * excludes mirrored in scripts/audits/row-level-excludes.mjs); unwired files are still profiled.
 *
 * Defect classes (stable ids, used by validate.mjs and CHANGELOG.md):
 *   SCALE_MIX      one indicator/measure mixes 0-1 fractions, 0-100 percents, and/or counts (subset medians
 *                  differ >= 20x across year/geo-level/race, or a "fraction subset" inside a percent group)
 *   IMPOSSIBLE     rate/percent outside [0,100]; negative where a negative is meaningless
 *   CONTAMINATION  identical (geo,year,race,value) cells shared by two different indicator/measure groups
 *   DUP_KEY        same natural key twice in one file (identical value = harmless dup; differing = conflict)
 *   CROSS_FILE_DUP same natural key present in 2+ wired files (value agrees / disagrees)
 *   ORPHAN_GEO     geography that does not resolve against geo_crosswalk.json or has an unknown level
 *   RACE_UNMAPPED  race label that does not resolve to one of the 9 canonical groups
 *   RACE_MISSING   row with no race information at all
 *   YEAR_BAD       missing/0/non-integer/out-of-range year
 *   LABEL_RAW      no human label, or label is a raw id/code/dotted namespace
 *   SMALL_N        rate with denominator < 100 (where the file ships a denominator)
 *   BOUNDARY       exact 0 or 100 on a rate (small-cell artifact signature)
 *   NULLS          null / non-numeric values
 *   BOM            file starts with a UTF-8 BOM (Node JSON.parse fails; browsers tolerate)
 *   UNWIRED        row file in public/data that no ALL_DATA_FILES entry loads
 */
import fs from 'node:fs';
import path from 'node:path';
import { __dirname, fmt } from './lib.mjs';
import { analyze } from './analyze.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const OUT = args.out ? path.resolve(args.out) : path.join(__dirname, 'reports');
const report = analyze({ only: args.only });
const { groupClassCounts: classCounts, rowClassCounts: fileClassCounts, contamination, crossFile: crossFileOut, files: fileReports, groups: groupReports } = report;
const t0 = Date.now() - report.tookMs;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'profile.json'), JSON.stringify(report));

// ─── human summary ──────────────────────────────────────────────────────────────
const L = [];
L.push(`# Data profile  (${report.generatedAt})`, '');
L.push(`Files scanned ${report.totals.files}; row files ${report.totals.rowFiles} (${report.totals.wiredRowFiles} wired); served rows ${report.totals.rowsServed.toLocaleString()}; (indicator, measure, file) groups ${report.totals.groups}; distinct indicator ids ${report.totals.indicators}. Took ${((Date.now() - t0) / 1000).toFixed(0)}s.`, '');
L.push('## Defect counts', '', '| class | groups / rows |', '|---|---|');
for (const [k, v] of Object.entries(classCounts)) L.push(`| ${k} (groups) | ${v} |`);
for (const [k, v] of Object.entries(fileClassCounts)) L.push(`| ${k} | ${v} |`);
L.push(`| CONTAMINATION (group pairs) | ${contamination.length} |`);
L.push(`| CROSS_FILE_DUP (file pairs) | ${crossFileOut.length} |`, '');
const sect = (title, rows) => { if (rows.length) { L.push(`## ${title}`, ''); L.push(...rows, ''); } };
sect('IMPOSSIBLE (top 25 by magnitude)', groupReports.filter((g) => g.flags?.includes('IMPOSSIBLE')).sort((a, b) => (b.stats.max ?? 0) - (a.stats.max ?? 0)).slice(0, 25).map((g) =>
  `- \`${g.ind}\` / \`${g.measure}\` (${g.file}): ${g.detail.over100 ? `${g.detail.over100.n} rows >100 (max ${fmt(g.stats.max)})` : ''} ${g.detail.negative ? `${g.detail.negative.n} negative (min ${fmt(g.stats.min)})` : ''}`));
sect('SCALE_MIX (top 25)', groupReports.filter((g) => g.flags?.includes('SCALE_MIX')).sort((a, b) => (b.detail.scale[0].ratio ?? 0) - (a.detail.scale[0].ratio ?? 0)).slice(0, 25).map((g) =>
  `- \`${g.ind}\` / \`${g.measure}\` (${g.file}): ${JSON.stringify(g.detail.scale[0])}`));
sect('CONTAMINATION (top 25)', contamination.slice(0, 25).map((c) =>
  `- ${c.shared} shared cells (${(c.fractionOfSmaller * 100).toFixed(0)}% of smaller): \`${c.a.ind}\`/\`${c.a.measure}\` [${c.a.file}]  <->  \`${c.b.ind}\`/\`${c.b.measure}\` [${c.b.file}]`));
sect('Race labels that do not resolve', fileReports.filter((f) => f.stat && f.stat.raceUnmapped).map((f) =>
  `- ${f.file}: ${f.stat.raceUnmapped} rows: ${Object.entries(f.stat.raceUnmappedLabels).slice(0, 6).map(([k, v]) => `${k}(${v})`).join(', ')}`));
sect('Rows with no race info', fileReports.filter((f) => f.stat && f.stat.noRace).map((f) => `- ${f.file}: ${f.stat.noRace} of ${f.stat.served}`));
sect('Orphan geographies', fileReports.filter((f) => f.stat && f.stat.orphanGeo).map((f) => `- ${f.file}: ${f.stat.orphanGeo} rows, e.g. ${f.stat.orphanSamples.slice(0, 3).join(', ')}`));
sect('Bad years', fileReports.filter((f) => f.stat && f.stat.yearBad).map((f) => `- ${f.file}: ${f.stat.yearBad} rows, e.g. ${f.stat.yearBadSamples.join(', ')}`));
sect('Duplicate keys with conflicting values (within a file)', fileReports.filter((f) => f.stat && f.stat.dupKeyConflict).map((f) => `- ${f.file}: ${f.stat.dupKeyConflict} conflicts (+${f.stat.dupKeyIdentical} identical)`));
sect('Cross-file duplicates that DISAGREE (top 15)', crossFileOut.filter((c) => c.diff > 0).slice(0, 15).map((c) => `- ${c.a} vs ${c.b}: ${c.diff} differ, ${c.same} agree`));
sect('Unwired row files', fileReports.filter((f) => f.rowFile && !f.wired).map((f) => `- ${f.file} (${f.rows} rows)`));
sect('Files with a UTF-8 BOM', fileReports.filter((f) => f.bom).map((f) => `- ${f.file}`));
sect('Unparseable files', fileReports.filter((f) => f.parseError).map((f) => `- ${f.file}: ${f.parseError}`));
fs.writeFileSync(path.join(OUT, 'profile.md'), L.join('\n'));
console.log(L.slice(0, 22).join('\n'));
console.log(`\nWrote ${path.join(OUT, 'profile.json')} and profile.md`);
