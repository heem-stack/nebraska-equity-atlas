// source-verify / lib / recipe-io.mjs: file access for the breadcrumb-contract ratchet (the pure logic is lib/recipe.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { MANIFEST_DIR, SV_DIR } from './paths.mjs';

export const RECIPE_BASELINE_FILE = path.join(SV_DIR, 'recipe-baseline.json');
export const EXEMPTIONS_FILE = path.join(MANIFEST_DIR, 'exemptions.json');
const readJson = (f, dflt = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return dflt; } };

/** { entries, exemptionsDoc, baseline } from the files next to the verifier (entries may be passed in when the caller already holds the manifest) */
export function loadRecipeFiles({ entries = null } = {}) {
  return {
    entries: entries || readJson(path.join(MANIFEST_DIR, 'source-manifest.json')).entries,
    exemptionsDoc: readJson(EXEMPTIONS_FILE, { exemptions: [] }),
    baseline: readJson(RECIPE_BASELINE_FILE),
  };
}

export function printRecipeSummary(r, log = console.log) {
  const c = r.counts;
  const fmt = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  log(`recipe contract: ${c.served} served series: ${c.recipe} with a recipe, ${c.exempt} exempt (${fmt(c.exempt_by_reason)}), ${c.gap} known gaps (${fmt(c.gap_by_reason)})`);
  for (const w of r.warnings || []) log('WARN', w);
  if (r.ok) log('recipe contract --check: PASS'); else { for (const f of r.failures) log('FAIL', f); log('recipe contract --check: FAIL'); }
}
