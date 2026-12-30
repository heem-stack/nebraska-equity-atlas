#!/usr/bin/env node
/**
 * source-verify / build-bea-specs.mjs  -  generate manifest/bea-specs.json: for every BEA series the pull staged, the BEA Regional table, line,
 * geography, unit multiplier (or, for a derived share, numerator and denominator lines) the bea backend re-derives it from.
 *   node scripts/audits/source-verify/build-bea-specs.mjs [--verify-tables]
 * Source of truth: the pull's own metadata, scripts/data-pull/manifests/econ_dev_bea_indicator_metadata.json (10_build.py: bea_table, bea_line_code,
 * bea_unit, geos, derived, quarterly) and econ_dev_bea_api_indicator_metadata.json (api_build.py: the Nebraska metro / nonmetro portion price parities
 * and the national PCE price indexes). Nothing is guessed: a series whose unit text is not in the pipeline's unit table is left out (and listed).
 *   --verify-tables  asks the API which Regional tables it publishes (GETPARAMETERVALUES, cached, key read in-process) and fails if the built-in
 *                    NOT_IN_API list disagrees with the answer. No network without it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, MANIFEST_DIR, atomicWrite } from './lib/paths.mjs';

/** bea_lib.UNIT_MAP of the pipeline: BEA unit text -> power of ten applied when staging (3 = thousands -> dollars) */
export const UNIT_MULT = {
  'Thousands of dollars': 3, 'Millions of dollars': 6, 'Millions of current dollars': 6, Dollars: 0,
  'Thousands of chained 2017 dollars': 3, 'Millions of chained 2017 dollars': 6, 'Millions of constant 2017 dollars': 6, 'Constant 2017 dollars': 0,
  'Number of persons': 0, 'Number of jobs': 0, 'Quantity index': 0, Index: 0, 'Percent change': 0, 'Percentage points': 0, Ratio: 0,
  'Level (index, 2017 = 100)': 0,   // api_build.py: NIPA Table 2.3.4 price indexes (national, not served at state / county)
};
/** Regional tables the staged bulk files carry that the BEA API does not publish (GETPARAMETERVALUES Regional TableName, 105 tables, 2026-12-27) */
export const NOT_IN_API = new Set(['CAEMP25N', 'CAINC35', 'CAINC45']);

const portionGeo = (id) => (/_nonmetro_portion_/.test(id) ? '31999' : /_metro_portion_/.test(id) ? '31998' : null);

/** one metadata entry -> spec, or null when the unit text is unknown */
export function specFromMeta(id, m) {
  const geos = m.geos || 'cs';
  if (m.derived) {
    const [nt, dt] = String(m.bea_table).split('/'); const [nl, dl] = String(m.bea_line_code).split('/');
    if (!nt || !dt || !/^\d+$/.test(nl) || !/^\d+$/.test(dl)) return null;
    return { kind: 'share', num: { table: nt, line: Number(nl) }, den: { table: dt, line: Number(dl) }, geos, api: !(NOT_IN_API.has(nt) || NOT_IN_API.has(dt)) };
  }
  const mult = UNIT_MULT[m.bea_unit];
  if (mult === undefined) return null;
  const nipa = /^NIPA /.test(String(m.bea_table));
  const s = { kind: 'line', table: nipa ? String(m.bea_table).replace(/^NIPA /, '') : String(m.bea_table), line: Number(m.bea_line_code), geos, mult, bea_unit: m.bea_unit, api: !NOT_IN_API.has(m.bea_table) };
  if (nipa) s.dataset = 'NIPA';
  const g = portionGeo(id);
  if (g) s.geo_fips = g;
  if (m.quarterly) s.quarterly = true;
  return s;
}

async function main() {
  const man = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(man, f), 'utf8').replace(/^\uFEFF/, ''));
  const metas = { ...read('econ_dev_bea_indicator_metadata.json'), ...read('econ_dev_bea_api_indicator_metadata.json') };
  const series = {}; const skipped = [];
  for (const id of Object.keys(metas).sort()) { const s = specFromMeta(id, metas[id]); if (s) series[id] = s; else skipped.push(id); }
  let verified = null;
  if (process.argv.includes('--verify-tables')) {
    const { cachedGet } = await import('./lib/cache.mjs');
    const { scrubForCache } = await import('./lib/backends/bea.mjs');
    const r = await cachedGet({ source: 'bea', vintage: 'regional', url: 'https://apps.bea.gov/api/data?method=GETPARAMETERVALUES&DataSetName=Regional&ParameterName=TableName&ResultFormat=JSON', keyParam: { name: 'UserID', env: 'BEA_API_KEY' }, gapMs: 700, scrub: scrubForCache });
    if (r.status !== 'ok') throw new Error('table list not available: ' + r.status);
    const listed = new Set(r.body.BEAAPI.Results.ParamValue.map((x) => x.Key));
    const tables = new Set(Object.values(series).flatMap((s) => (s.kind === 'share' ? [s.num.table, s.den.table] : s.dataset === 'NIPA' ? [] : [s.table])));
    const absent = [...tables].filter((t) => !listed.has(t)).sort();
    const builtin = [...NOT_IN_API].sort();
    if (JSON.stringify(absent) !== JSON.stringify(builtin)) throw new Error(`NOT_IN_API (${builtin}) disagrees with the API table list (absent: ${absent})`);
    verified = { regional_tables_listed: listed.size, fetched_at: r.fetched_at, absent_from_api: absent };
  }
  const lines = Object.keys(series).map((id) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(series[id]));
  const head = {
    version: 1, generated_by: 'scripts/audits/source-verify/build-bea-specs.mjs',
    note: 'Per-series BEA Regional API selection. table / line / unit text (bea_unit) / geos / derived / quarterly are the pull metadata (scripts/data-pull/manifests/econ_dev_bea_indicator_metadata.json and econ_dev_bea_api_indicator_metadata.json, written by scripts/data-pull/econ_dev/bea/10_build.py and api_build.py); mult = the power of ten the pipeline applied (bea_lib.UNIT_MAP). api:false = the table is in the bulk files only, the API does not publish it (reason bulk_file_not_api). geo_fips = the metro / nonmetro portion of Nebraska (31998 / 31999), served on the state geography.',
    api_tables_verified: verified, not_in_api: [...NOT_IN_API].sort(), skipped_unknown_unit: skipped,
    counts: { series: Object.keys(series).length, api: Object.values(series).filter((s) => s.api).length, not_in_api: Object.values(series).filter((s) => !s.api).length, shares: Object.values(series).filter((s) => s.kind === 'share').length },
  };
  const text = JSON.stringify(head, null, 2).slice(0, -2) + ',\n  "series": {\n' + lines.join(',\n') + '\n  }\n}\n';
  JSON.parse(text);
  atomicWrite(path.join(MANIFEST_DIR, 'bea-specs.json'), text);
  console.log('bea-specs written:', JSON.stringify(head.counts), 'skipped', skipped.length, verified ? 'tables verified against the API' : '(table list not re-verified)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
