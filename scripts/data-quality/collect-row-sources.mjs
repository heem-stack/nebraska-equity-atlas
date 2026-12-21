#!/usr/bin/env node
/** collect-row-sources.mjs -- read-only: the distinct row-level `source` strings and files per indicator id, for the registry source backfill. -> scripts/data-quality/.row-sources.json (gitignored cache) */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf } from './lib.mjs';
const out = {};
for (const f of fs.readdirSync(DATA_DIR)) {
  if (!f.endsWith('.json') || !/^geo_indicators_/.test(f)) continue;
  let rows; try { rows = rowsOf(readJson(path.join(DATA_DIR, f)).json); } catch { continue; }
  if (!Array.isArray(rows)) continue;
  for (const r of rows) {
    const id = r?.indicator_id ?? r?.indicator; if (!id) continue;
    const e = out[id] ?? (out[id] = { sources: {}, files: {} });
    const s = r.source ?? r.source_file ?? r.dataset; if (s) { const k = String(s).replace(/\d{4}(-\d{2,4})?/g, 'YYYY'); e.sources[k] = (e.sources[k] ?? 0) + 1; }
    e.files[f] = 1;
  }
}
for (const e of Object.values(out)) e.files = Object.keys(e.files).slice(0, 3);
fs.writeFileSync(new URL('./.row-sources.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'ids');
