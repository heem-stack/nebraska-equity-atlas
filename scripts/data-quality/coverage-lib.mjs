/** shared by build-coverage-matrix.mjs and sample-check.mjs: which ACS table backs an indicator id, and which served files carry it. */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson } from './lib.mjs';

const TABLE_RE = /\b([BC]\d{5})(?:[A-I])?\b/;
/** ACS table for an id: registry.source_table, then the id itself (acs5_b25003_...), then the provider's definition/source/note text */
export function tableOf(id, e) {
  const t = /^([BC]\d{5})/.exec(e.source_table ?? '')?.[1]
    ?? /^acs5?_([bc]\d{5})_/i.exec(id)?.[1]
    ?? TABLE_RE.exec(`${e.definition ?? ''} ${e.source ?? ''} ${e.note ?? ''}`)?.[1];
  return t ? t.toUpperCase() : null;
}

/** id -> files: registry.files (profile-derived) UNION data_manifest.json file entries whose `indicators` list the id (covers provider/shard-served ids that have files: []) */
export function filesByIndicator() {
  const reg = readJson(path.join(DATA_DIR, 'indicator_registry.json')).json.indicators;
  const man = readJson(path.join(DATA_DIR, 'data_manifest.json')).json.files ?? [];
  const m = new Map();
  const add = (id, f) => { if (!m.has(id)) m.set(id, new Set()); m.get(id).add(f); };
  for (const [id, e] of Object.entries(reg)) for (const f of e.files ?? []) add(id, f);
  for (const f of man) { const file = path.basename(f.url ?? ''); for (const id of f.indicators ?? []) add(id, file); }
  // any provider manifest that lists its files with their indicator_ids ({files:{<name>:{indicator_ids:[...]}}}) also counts, so a newly
  // staged file (e.g. an explicit-suppressed companion) is measured even before the registry's per-id `files` list or data_manifest.json is rebuilt
  const MAN_DIR = path.join(DATA_DIR, '..', '..', 'scripts', 'data-pull', 'manifests');
  try {
    for (const mf of fs.readdirSync(MAN_DIR)) {
      if (!mf.endsWith('.json')) continue;
      let j; try { j = JSON.parse(fs.readFileSync(path.join(MAN_DIR, mf), 'utf8')); } catch { continue; }
      if (!j || typeof j.files !== 'object' || Array.isArray(j.files)) continue;
      for (const [file, meta] of Object.entries(j.files)) {
        if (!/^geo_indicators_.*\.json$/.test(file) || !Array.isArray(meta?.indicator_ids)) continue;
        if (!fs.existsSync(path.join(DATA_DIR, file))) continue;
        for (const id of meta.indicator_ids) add(id, file);
      }
    }
  } catch { /* manifests dir missing: registry + data_manifest only */ }
  return { reg, filesOf: m };
}

/** which ACS product backs an id: 'acs1' when every served file is an ACS 1-year file (name contains acs1) or the id says so, else 'acs5' */
export function datasetOf(id, files) {
  const fl = [...(files ?? [])];
  if (/^acs1_/i.test(id) || (fl.length && fl.every((f) => /acs1/i.test(f)))) return 'acs1';
  return 'acs5';
}

/** files that provider manifests (scripts/data-pull/manifests/*.json with {files:{<name>:{indicator_ids:[...]}}}) say carry each id, existing on disk only. Independent of the registry (used to fill empty registry `files`). */
export function manifestFiles() {
  const m = new Map();
  const dir = path.join(DATA_DIR, '..', '..', 'scripts', 'data-pull', 'manifests');
  try {
    for (const mf of fs.readdirSync(dir)) {
      if (!mf.endsWith('.json')) continue;
      let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, mf), 'utf8')); } catch { continue; }
      if (!j || typeof j.files !== 'object' || Array.isArray(j.files)) continue;
      for (const [file, meta] of Object.entries(j.files)) {
        if (!/^geo_indicators_.*\.json$/.test(file) || !Array.isArray(meta?.indicator_ids) || !fs.existsSync(path.join(DATA_DIR, file))) continue;
        for (const id of meta.indicator_ids) { if (!m.has(id)) m.set(id, new Set()); m.get(id).add(file); }
      }
    }
  } catch { /* none */ }
  return m;
}

/** source files that the shard builder serves (geo_shards/index.json): an id served from any of them is a PIPELINE id */
export function shardSources() {
  try { return new Set(readJson(path.join(DATA_DIR, 'geo_shards', 'index.json')).json.sources ?? []); } catch { return new Set(); }
}

/**
 * Coverage scope of an id for the coverage matrix (docs/data-standard.md section 12):
 *  - 'superseded': registry supersededBy -> not measured (its keeper carries the cells)
 *  - 'explicit'  : table from `source_table` or the id name (acs5_b19013_...) -> measured and counted
 *  - 'pipeline'  : table only found in definition/source TEXT, but the id is served from shards (producer pipeline) -> measured and counted
 *  - 'legacy'    : table only found in TEXT and the id is legacy-only (no shard-served file) -> measured for an INFORMATIONAL block, never counted.
 *    Owner answers and caveats put table names in text, so text alone must never widen the denominator of legacy series.
 * Returns {table, scope} or null when there is no table.
 */
export function scopeOf(id, e, files, shardSrc) {
  const table = tableOf(id, e);
  if (!table) return null;
  if (e.supersededBy) return { table, scope: 'superseded' };
  const explicit = /^([BC]\d{5})/.exec(e.source_table ?? '')?.[1] ?? /^acs5?_([bc]\d{5})_/i.exec(id)?.[1];
  if (explicit) return { table, scope: 'explicit' };
  const served = [...(files ?? [])].some((f) => shardSrc.has(f));
  return { table, scope: served ? 'pipeline' : 'legacy' };
}
