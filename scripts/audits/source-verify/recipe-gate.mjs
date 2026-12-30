#!/usr/bin/env node
/**
 * source-verify / recipe-gate.mjs  -  the breadcrumb-contract ratchet on its own (it also runs inside `data:verify-source:check`).
 *   node scripts/audits/source-verify/recipe-gate.mjs                 check: every served series has a recipe or a declared exemption, or is a KNOWN GAP in recipe-baseline.json
 *   node scripts/audits/source-verify/recipe-gate.mjs --write         create recipe-baseline.json (refused when it already exists)
 *   node scripts/audits/source-verify/recipe-gate.mjs --tighten       drop closed gaps from the baseline; never adds one (exit 1 if a new gap exists)
 *   node scripts/audits/source-verify/recipe-gate.mjs --recipes=<id,id>  print the derived recipe record of those series
 *   --served-from=<file.json>   JSON array of served series ids instead of the cached served inventory (the inventory is rescanned, 85 s, when the shard tree changed)
 * No network, no key. Reads manifest/source-manifest.json, manifest/exemptions.json, recipe-baseline.json. Never touches public/data.
 */
import fs from 'node:fs';
import { arg, flag, list } from './lib/args.mjs';
import { atomicWrite } from './lib/paths.mjs';
import { RECIPE_BASELINE_FILE, loadRecipeFiles, printRecipeSummary } from './lib/recipe-io.mjs';
import { classifyAll, checkRecipeRatchet, buildRecipeBaseline, tightenBaseline, deriveRecipe } from './lib/recipe.mjs';

const files = loadRecipeFiles();
const only = list(arg('recipes', null));
if (only) { for (const id of only) console.log(JSON.stringify(deriveRecipe(files.entries[id]), null, 1)); process.exit(0); }
const servedFrom = arg('served-from', null);
let servedIds;
if (servedFrom) servedIds = JSON.parse(fs.readFileSync(servedFrom, 'utf8'));
else { const { loadInventory } = await import('./lib/served.mjs'); servedIds = Object.keys(loadInventory({ log: console.log }).series); }

if (flag('write')) {
  if (files.baseline) { console.log('recipe-baseline.json already exists: use --tighten (it can only remove gaps)'); process.exit(1); }
  const { by, counts } = classifyAll(servedIds, files.entries, files.exemptionsDoc);
  atomicWrite(RECIPE_BASELINE_FILE, JSON.stringify(buildRecipeBaseline({ by, counts }), null, 1) + '\n');
  console.log('recipe-baseline.json written:', JSON.stringify({ served: counts.served, recipe: counts.recipe, exempt: counts.exempt, gap: counts.gap }));
} else if (flag('tighten')) {
  const { by, counts } = classifyAll(servedIds, files.entries, files.exemptionsDoc);
  const t = tightenBaseline({ baseline: files.baseline, by, counts });
  if (t.refused.length) { console.log(`refused: ${t.refused.length} series are new gaps (${t.refused.slice(0, 10).join(', ')}); fix them first, a tighten never adds a gap`); process.exit(1); }
  atomicWrite(RECIPE_BASELINE_FILE, JSON.stringify(t.baseline, null, 1) + '\n');
  console.log(`tightened: ${t.removed.length} gaps removed; ${t.baseline.max_gaps} known gaps remain`);
} else {
  const r = checkRecipeRatchet({ servedIds, ...files });
  printRecipeSummary(r);
  process.exitCode = r.ok ? 0 : 1;
}
