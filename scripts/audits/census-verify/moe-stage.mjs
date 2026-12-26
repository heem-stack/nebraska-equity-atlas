#!/usr/bin/env node
/**
 * census-verify / moe-stage.mjs - turn the output of `run.mjs --emit-moe` into NEW versioned staged files + the reconciliation tables.
 *
 *   node scripts/audits/census-verify/moe-stage.mjs --phase=moe-all --extract-tag=moe5 --out=<dir> [--version=v1]
 *
 * Reads  <scratch>/out/<phase>/{moe-patch.jsonl,counts.json,ledger.jsonl}  and  <scratch>/extract/<tag>/_summary.json.
 * Writes <out>/moe-repull-<version>/<series>.json   one staged file per series (columnar: meta + fields + rows), keyed by
 *        (indicator_id, geography_level, geography_id, year, race_group); every row's value EQUALS the staged value (cells that did not reconcile are never written);
 *        <out>/moe-repull-reconciliation.csv   per series: staged rows found, already carrying moe, reconciled, patched, mismatched, API-null, suppressed, why-not
 *        <out>/moe-repull-registration.csv     the exact list for stat-datawriter (series, file, rows, levels, years, fields)
 * Never writes under public/data and never edits a registered file. No key is read here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './lib/census-client.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const PHASE = arg('phase', 'moe-all'); const TAG = arg('extract-tag', 'moe5'); const VER = arg('version', 'v1');
const OUT = arg('out');
if (!OUT) { console.error('--out=<dir> required'); process.exit(2); }
const IDS0 = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'moe-ids.json'), 'utf8'));
const O = path.join(SCRATCH, 'out', PHASE);
const IDS = IDS0;
const dir = path.join(OUT, `moe-repull-${VER}`); fs.mkdirSync(dir, { recursive: true });
for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(dir, f));

const EXTRA = !fs.existsSync(path.join(O, 'counts.json'));
const counts = EXTRA ? { cells: {} } : JSON.parse(fs.readFileSync(path.join(O, 'counts.json'), 'utf8'));
const formulas = EXTRA ? JSON.parse(fs.readFileSync(path.join(O, 'formulas.json'), 'utf8')) : null;
const SUPERSEDE = arg('supersede') ? new Set(fs.readFileSync(path.join(SCRATCH, 'out', arg('supersede'), 'moe-patch.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { const r = JSON.parse(l); return [r.series, r.level, r.gid, r.year_key, r.race].join('|'); })) : null;
const ext = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'extract', TAG, '_summary.json'), 'utf8'));
const tally = {};   // id -> { status -> n }
for (const [k, v] of Object.entries(counts.cells)) { const p = k.split('|'); const id = p[1]; const st = p[p.length - 1]; (tally[id] ??= {})[st] = (tally[id][st] || 0) + v; }

const causes = {};
if (fs.existsSync(path.join(O, 'ledger.jsonl'))) for (const line of fs.readFileSync(path.join(O, 'ledger.jsonl'), 'utf8').split('\n')) { if (!line) continue; const r = JSON.parse(line); if (r.root_cause === 'suppressed_by_site_rule_api_has_value' || r.root_cause === 'duplicate_key') continue; const o = (causes[r.indicator_id] ??= {}); const k = r.root_cause; o[k] = (o[k] || 0) + 1; }
const topCauses = (id) => Object.entries(causes[id] || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k + ':' + v).join(' ');
const byId = new Map(); const superseded = {};
for (const line of fs.readFileSync(path.join(O, 'moe-patch.jsonl'), 'utf8').split('\n')) { if (!line) continue; const r = JSON.parse(line); if (SUPERSEDE && !EXTRA && SUPERSEDE.has([r.series, r.level, r.gid, r.year_key, r.race].join('|'))) { superseded[r.series] = (superseded[r.series] || 0) + 1; continue; } (byId.get(r.series) ?? byId.set(r.series, []).get(r.series)).push(r); }

const FIELDS = ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'moe', 'numerator', 'denominator', 'moe_basis', 'white_definition'].concat(EXTRA ? ['measure'] : []);
const reg = [['series', 'staged_file', 'rows', 'levels', 'years', 'races', 'moe_level', 'fields', 'quadrature_approx_rows']];
const rec = [['series', 'staged_rows_found', 'rows_already_with_moe', 'shown_rows', 'shown_rows_without_moe', 'cells_compared', 'reconciled_equal', 'patched_with_moe', 'moe_already_in_row', 'mismatch_not_patched', 'api_moe_null', 'suppressed_consistent', 'no_estimate_or_not_published', 'status', 'not_patched_causes']];
const uniq = (a) => [...new Set(a)];
const pad = (x) => (x === undefined ? 0 : x);
const unset = [];
const LOOP = EXTRA ? Object.keys(formulas) : IDS;
for (const id of LOOP) {
  const e = ext.summary[id]; const t = tally[id] || {}; const rows = byId.get(id) || [];
  const mism = Object.entries(t).filter(([k]) => k.startsWith('moe_not_patched_') ).reduce((a, [, v]) => a + v, 0);
  const sup = pad(t.suppressed_ok);
  const cmp = pad(t._n);
  const fm = formulas ? formulas[id] : null;
  const status = fm ? (rows.length ? 'patched' : 'no_candidate_reproduces') : !e ? 'no_staged_rows_found' : !cmp ? 'no_spec_or_not_published' : rows.length ? 'patched' : (pad(t.moe_already) ? 'already_carries_moe' : 'not_patched');
  if (fm) { rec.push([id, e?.rows ?? 0, e?.withMoe ?? 0, fm.shown, fm.shownNoMoe, fm.shownNoMoe, fm.patched, rows.length, fm.already, fm.notReproduced, 0, 0, 0, status, (fm.candidates || []).map((c) => c.name + ': ' + c.cellsReproduced).join(' | ') + (superseded[id] ? ` | supersedes ${superseded[id]} v1 cells` : '')]); }
  else rec.push([id, e?.rows ?? 0, e?.withMoe ?? 0, e?.shown ?? 0, e?.shownNoMoe ?? 0, cmp, pad(t.match) + pad(t.rounding), rows.length, pad(t.moe_already), mism, pad(t.moe_api_null), sup, pad(t.coverage_gap) + pad(t.unverifiable), status, topCauses(id)]);
  if (!rows.length) { unset.push(id); continue; }
  rows.sort((a, b) => (a.level + a.gid + a.year + a.race).localeCompare(b.level + b.gid + b.year + b.race));
  const file = `${id.replace(/[^A-Za-z0-9._-]/g, '_')}.${VER}.json`;
  const body = { _doc: 'moe-repull staged file (census-verify, stat-census). One row per reconciled cell: the staged value equals the Census API value at the staged precision; moe is the ACS margin of error at the 90 percent level (moe_level), numerator/denominator are the API estimate sums behind a rate (null for counts and medians). Cells that did not reconcile are NOT here (see moe-repull-reconciliation.csv). moe_basis: published = the own M value of the table (medians, single-line counts); handbook_derived = a share, ratio or multi-line sum built from published M values with the ACS handbook formulas (approximate: ignores the covariance between cells); quadrature_approx = an all-race value built by summing the mutually exclusive race-alone tables A..G (never H or I, which overlap) with root-sum-of-squares, only where no all-race table of the same layout exists: approximate, never published.', series: id, version: VER, moe_level: 90, moe_basis_counts: rows.reduce((a, r) => { a[r.moe_basis] = (a[r.moe_basis] || 0) + 1; return a; }, {}), white_definition_counts: rows.reduce((a, r) => { if (r.white_definition) a[r.white_definition] = (a[r.white_definition] || 0) + 1; return a; }, {}), source: 'api.census.gov', survey_tables: uniq(rows.map((r) => `${r.survey || 'acs5'}:${r.table || r.formula || ''}`)), generated_by: EXTRA ? 'scripts/audits/census-verify/moe-extra.mjs + moe-stage.mjs' : 'scripts/audits/census-verify/run.mjs --emit-moe + moe-stage.mjs', ...(EXTRA ? { formula: uniq(rows.map((r) => r.formula)) } : {}), ...(SUPERSEDE ? { supersedes_v1_cells: superseded[id] || 0 } : {}), key: EXTRA ? ['geography_level', 'geography_id', 'year', 'race_group', 'measure'] : ['geography_level', 'geography_id', 'year', 'race_group'], fields: FIELDS,
    rows: rows.map((r) => [r.level, r.gid, r.year, r.race, r.value, Math.round(r.moe * 1e4) / 1e4, r.num === null ? null : Math.round(r.num * 1e4) / 1e4, r.den === null ? null : Math.round(r.den * 1e4) / 1e4, r.moe_basis, r.white_definition ?? null].concat(EXTRA ? [r.measure ?? null] : [])) };
  fs.writeFileSync(path.join(dir, file), JSON.stringify(body));
  reg.push([id, `moe-repull-${VER}/${file}`, rows.length, uniq(rows.map((r) => r.level)).join('+'), `${Math.min(...rows.map((r) => +r.year))}-${Math.max(...rows.map((r) => +r.year))}`, uniq(rows.map((r) => r.race)).join('+'), 90, FIELDS.slice(5).join('+'), rows.filter((r) => r.moe_basis === 'quadrature_approx').length]);
}
const csv = (rr) => rr.map((r) => r.map((x) => (typeof x === 'string' && /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n') + '\n';
const SUF = VER === 'v1' ? '' : `-${VER}`;
fs.writeFileSync(path.join(OUT, `moe-repull-reconciliation${SUF}.csv`), csv(rec));
fs.writeFileSync(path.join(OUT, `moe-repull-registration${SUF}.csv`), csv(reg));
fs.writeFileSync(path.join(OUT, `moe-repull-unset${SUF}.json`), JSON.stringify(unset, null, 1));
console.log(JSON.stringify({ series: LOOP.length, staged: reg.length - 1, rowsTotal: reg.slice(1).reduce((a, r) => a + r[2], 0), unset: unset.length }));
