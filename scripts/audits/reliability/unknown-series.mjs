#!/usr/bin/env node
/**
 * Series whose reliability cannot be assessed (topic-reliability, 2026-12-24 directive: "the 118 series that are 100% unknown must become
 * classifiable or be flagged honestly"). Reads the ledger written by audit.mjs and the registry; writes one row per series with
 *   diagnosis   what the rows lack
 *   resolution  classifiable_after_ask (the source publishes what is needed: carry it) | flag_honestly (the source publishes no precision: say so on the site)
 *   owner, exact_ask
 *
 *   node scripts/audits/reliability/unknown-series.mjs [--dir <fix-reports dir with reliability-ledger.csv>] [--min-share 0.5] [--min-n 200]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagnose } from './diagnose.mjs';
import { loadBasisMap } from './run-support.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const dir = arg('dir', path.join(ROOT, 'reports', 'reliability'));
const minShare = Number(arg('min-share', '0.5')); const minN = Number(arg('min-n', '200'));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;

// what the registry will carry (manifests > registry > evidence-backed override) and what is held back (precision-basis-build.mjs: pending = rule not yet confirmed from an official page)
const BASIS = loadBasisMap(ROOT);
let PENDING = {}; try { PENDING = JSON.parse(fs.readFileSync(path.join(dir, 'precision-basis-evidence.json'), 'utf8')).pending ?? {}; } catch { /* run precision-basis-build.mjs first */ }
const basisCell = (id, suggested) => (BASIS.has(id) ? [BASIS.get(id), 'applied'] : PENDING[id] ? [PENDING[id].basis, 'pending_confirmation'] : ['', 'unresolved']);

const parse = (txt) => { const lines = txt.trim().split('\n'); const head = lines[0].split(','); return lines.slice(1).map(l => { const cells = []; let cur = ''; let q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; } cells.push(cur); return Object.fromEntries(head.map((h, i) => [h, cells[i]])); }); };
const led = parse(fs.readFileSync(path.join(dir, 'reliability-ledger.csv'), 'utf8'));
const S = new Map();
for (const r of led) {
  const s = S.get(r.series) ?? { n: 0, unk: 0, fam: r.source_family, levels: new Set(), races: new Set(), y1: 0 };
  s.n += +r.n_values; s.unk += +r.n_unknown; s.levels.add(r.geography_level); s.races.add(r.race); s.y1 = Math.max(s.y1, +r.year_max || 0); S.set(r.series, s);
}

const out = [['origin', 'series', 'topic', 'label', 'source', 'family', 'unit', 'n_values', 'share_unknown', 'levels', 'last_year', 'diagnosis', 'resolution', 'owner', 'exact_ask', 'precision_basis', 'basis_status']];
const summary = { series: 0, values: 0, flag_honestly: 0, classifiable_after_ask: 0, byOwner: {}, byOrigin: {}, byBasis: {} };
const add = (origin, row, d) => { const [pb, st] = basisCell(row[0]); out.push([origin, ...row, d[0], d[1], d[2], d[3], pb, st]); summary.series++; summary[d[1]]++; { const [pb, st] = basisCell(row[0]); summary.byBasis[`${st}:${pb || 'none'}`] = (summary.byBasis[`${st}:${pb || 'none'}`] ?? 0) + 1; } summary.byOwner[d[2]] = (summary.byOwner[d[2]] ?? 0) + 1; summary.byOrigin[origin] = (summary.byOrigin[origin] ?? 0) + 1; };
for (const [id, s] of [...S].sort((a, b) => b[1].unk - a[1].unk)) {
  if (s.n < minN || s.unk / s.n < minShare) continue;
  const e = reg[id];
  add('shards', [id, e?.domain ?? '', e?.label ?? '', (e?.source ?? '').slice(0, 70), s.fam, e?.unit ?? '', s.n, (s.unk / s.n).toFixed(3), [...s.levels].sort().join('/'), s.y1 || ''], diagnose({ id, fam: s.fam, unit: e?.unit ?? '', source: e?.source ?? '' }));
  summary.values += s.unk;
}
const stagedPath = path.join(dir, 'staged-reliability-series.csv');
if (fs.existsSync(stagedPath)) {
  for (const r of parse(fs.readFileSync(stagedPath, 'utf8'))) {
    if (+r.n_values < minN || +r.share_unknown < minShare) continue;
    add('staged', [r.series, r.topic, r.label, r.source, r.family, r.unit, r.n_values, r.share_unknown, '', r.last_year], diagnose({ id: r.series, fam: r.family, unit: r.unit, source: r.source, hasNum: +r.rows_with_numerator > 0, hasDen: +r.rows_with_denominator > 0, hasMoe: +r.rows_with_moe > 0, staged: true }));
    summary.values += Math.round(+r.share_unknown * +r.n_values);
  }
}
const csv = (rows) => rows.map(r => r.map(c => (typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'reliability-unknown-series.csv'), csv(out));
// grouped asks for the owners (markdown)
const by = new Map();
for (const r of out.slice(1)) { const [origin, series, topic, , , , , n, share, , , diag, res, owner, ask, basis, bstatus] = r; const k = `${res}|${owner}`; const g = by.get(k) ?? new Map(); const items = g.get(diag.slice(0, 90)) ?? []; items.push({ series, topic, n: +n, vals: Math.round(+share * +n), ask, origin, basis, bstatus }); g.set(diag.slice(0, 90), items); by.set(k, g); }
const md = [`# Reliability: exact asks for series whose reliability is unknown (generated ${new Date().toISOString().slice(0, 10)} by topic-reliability)\n`,
  '`precision_basis` here is what the registry will carry: set = evidence-backed (data, series definition or an official source page / API schema read; see precision-basis-evidence.json), PENDING = computed from a family rule whose source page could not be read, UNSET = no evidence (vocabulary: moe | se | counts | exact_count | modeled | source_publishes_none; absent = unknown, to be fixed). Legacy spellings already used by topic sessions are read as aliases (published_moe = moe, counts_carried = counts, complete_count_no_sampling_error = exact_count, source_publishes_no_precision = source_publishes_none). The classifier trusts row columns first; the basis decides what a missing precision means.\n',
  'Source: `reliability-unknown-series.csv` (series with at least 200 values and more than half reliability-unknown; origin shards = already served, staged = row files in public/data not yet in the shards). Regenerate: staged-audit.mjs + audit.mjs + unknown-series.mjs.\n',
  `Totals: ${summary.series} series, ${summary.flag_honestly} to be flagged honestly (the source publishes no precision), ${summary.classifiable_after_ask} classifiable once the owner carries the missing fields.\n`];
for (const [k, g] of [...by].sort((a, b) => (a[0].startsWith('classifiable') ? 0 : 1) - (b[0].startsWith('classifiable') ? 0 : 1) || a[0].localeCompare(b[0]))) {
  const [res, owner] = k.split('|');
  md.push(`\n## ${owner}: ${res === 'flag_honestly' ? 'FLAG HONESTLY on the site (no data exists)' : 'CARRY THE MISSING FIELDS'}\n`);
  for (const [diag, items] of [...g].sort((a, b) => b[1].reduce((x, i) => x + i.vals, 0) - a[1].reduce((x, i) => x + i.vals, 0))) {
    const topics = {}; for (const i of items) topics[i.topic || 'registry'] = (topics[i.topic || 'registry'] ?? 0) + 1;
    md.push(`- **${diag}**: ${items.length} series, ${items.reduce((x, i) => x + i.vals, 0).toLocaleString('en-US')} unknown values; topics: ${Object.entries(topics).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, n]) => `${t} ${n}`).join(', ')}.`);
    const cnt = {}; for (const it of items) { const k = `${it.bstatus}:${it.basis || 'none'}`; cnt[k] = (cnt[k] ?? 0) + 1; }
    md.push(`  precision_basis: ${Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, n]) => { const [st, b] = k.split(':'); return st === 'applied' ? `${n} set (\`${b}\`)` : st === 'pending_confirmation' ? `${n} computed \`${b}\` but PENDING confirmation of the cited source` : `${n} UNSET (no evidence: owner confirms the source, then sets one of moe | se | counts | exact_count | modeled | source_publishes_none)`; }).join('; ')}.`);
    md.push(`  Ask: ${items.length === 1 ? items[0].ask : items[0].ask.split(items[0].series).join('<series id>')}`);
    md.push('  Largest: ' + items.sort((a, b) => b.n - a.n).slice(0, 6).map(i => `\`${i.series}\` (${i.n.toLocaleString('en-US')})`).join('; '));
  }
}
fs.writeFileSync(path.join(dir, 'reliability-exact-asks.md'), md.join('\n') + '\n');
console.log(JSON.stringify(summary));
