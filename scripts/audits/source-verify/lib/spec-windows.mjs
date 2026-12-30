// source-verify / lib / spec-windows.mjs
// Vintage windows for the plain-table specs (Wave 1D, manifest/spec-overrides.json "specWindows"): a series whose generator uses one table for the recent
// vintages and a documented alternative table for the older ones (B14007 2012-2024 with C14007 2010-2011; B23025 2011-2024 with B23001 2010) must give
// each spec only the vintages its table is published for. The ACS backend already honours spec.years (specsFor and the table loop in backends/acs.mjs);
// this module only sets it. Applied in lib/manifest.mjs, so the manifest, the recipes and the run all see the same windows.
import fs from 'node:fs';
import path from 'node:path';
import { MANIFEST_DIR } from './paths.mjs';

export const SPEC_OVERRIDES_FILE = path.join(MANIFEST_DIR, 'spec-overrides.json');

export function loadSpecWindows(file = SPEC_OVERRIDES_FILE) {
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8')).specWindows || {};
}

/** throws on a window that cannot be applied: no table, years not an ordered pair of integers */
export function validateSpecWindows(windows) {
  for (const [id, list] of Object.entries(windows || {})) {
    if (!Array.isArray(list)) throw new Error(`specWindows ${id}: not a list`);
    for (const w of list) {
      if (!w || typeof w.table !== 'string' || !w.table) throw new Error(`specWindows ${id}: window without a table`);
      const y = w.years;
      if (!Array.isArray(y) || y.length !== 2 || !y.every(Number.isInteger) || y[0] > y[1]) throw new Error(`specWindows ${id} ${w.table}: years must be [first, last] integers in order`);
    }
  }
  return windows;
}

/** set spec.years from the window of the same series id and table; a spec that already carries years keeps them; returns new spec objects */
export function applySpecWindows(specs, windows) {
  return specs.map((s) => {
    if (s.years) return s;
    const w = (windows[s.id] || []).find((x) => x.table === s.table);
    return w ? { ...s, years: [...w.years] } : s;
  });
}
