// source-verify / lib / wave2b-recipe.mjs
// Breadcrumb recipes (CONTRACT.md) of the Wave 2B bulk-file series. The ORIGINAL files each series was re-derived from are recorded with their fingerprint
// (kind bulk_file: file name, size, sha256, publisher URL) in manifest/bulk-files.json (written by build-bulk-files.mjs from the fingerprint step, never typed by hand).
// A series that matches a group of that file carries the recipe in origin.recipe, so the contract gate (lib/recipe.mjs) counts it; its cells are still reported
// UNVERIFIABLE (bulk_file_not_api) wherever a backend run did not re-derive them.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { MANIFEST_DIR } from './paths.mjs';

let CACHE = null;
export function loadBulkFilesDoc() {
  if (CACHE) return CACHE;
  try { CACHE = JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, 'bulk-files.json'), 'utf8')); } catch { CACHE = { sources: {} }; }
  for (const s of Object.values(CACHE.sources || {})) for (const g of s.groups || []) g._rx = new RegExp(g.series_rx);
  return CACHE;
}

// up to 40 files are listed in the recipe (name, size, sha256, publisher URL); a larger set is summarised (count, bytes, sha256 over the sorted name:sha256 lines) and listed in full in manifest/bulk-files.json
function filesBlock(g, sys) {
  const list = g.files.map((f) => ({ name: f.name, size: f.size, sha256: f.sha256, publisher_url: f.publisher_url }));
  if (list.length <= 40) return { files: list };
  const set = crypto.createHash('sha256').update(list.map((f) => `${f.name}:${f.sha256}`).sort().join('\n')).digest('hex');
  return { files_summary: { count: list.length, total_bytes: list.reduce((a, f) => a + (f.size || 0), 0), set_sha256: set, first: list.slice(0, 3), full_list: `manifest/bulk-files.json sources[${JSON.stringify(sys)}] group with series_rx ${g.series_rx}` } };
}

/** { recipe, kind: 'wave2b' } for a series covered by a group of manifest/bulk-files.json, else null */
export function wave2bRecipeFor(id, entry, doc = loadBulkFilesDoc()) {
  const sys = entry.origin?.system; const src = doc.sources?.[sys]; if (!src) return null;
  const g = (src.groups || []).find((x) => x._rx.test(id)); if (!g) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  return {
    kind: 'wave2b',
    recipe: {
      source: { system: sys, api: g.api, dataset: g.dataset || src.dataset || sys },
      request: { template: g.request_template },
      vintage: { rule: g.vintage_rule },
      geography: { levels: g.levels },
      selection: { kind: 'bulk_file', backend: g.backend, ...(g.selection || {}), ...filesBlock(g, sys) },
      transform: g.transform,
      rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
      precision: { basis: 'published_margin_or_none', fields: [] },
      generator: g.generator,
    },
  };
}
