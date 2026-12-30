// source-verify / lib / wave3b-recipe.mjs   (Wave 3B)
// Breadcrumb recipes of the Wave 3B series: each module (cdc2, cms2, fbi2, fars) writes the recipe from its own tables via recipeFor(id, entry) -> { kind, recipe } | null,
// so the recipe and the check cannot drift. Hooked into lib/manifest.mjs after the Wave 2C loop (an entry that already has a backend or a recipe is left alone).
import { MODULES } from './backends/wave3b.mjs';
export function wave3bRecipeFor(id, entry) {
  for (const m of Object.values(MODULES)) { const r = m.recipeFor?.(id, entry); if (r) return r; }
  return null;
}
