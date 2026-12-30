// source-verify / lib / wave3a-recipe.mjs   (Wave 3A)
// Breadcrumb recipes of the Wave 3A series: each module (abs, scorecard) writes the recipe from its own tables via recipeFor(id, entry) -> { kind, recipe } | null,
// so the recipe and the check cannot drift. Hooked into lib/manifest.mjs after the Wave 3B loop (an entry that already has a backend or a recipe is left alone).
import { MODULES } from './backends/wave3a.mjs';
export function wave3aRecipeFor(id, entry) {
  for (const m of Object.values(MODULES)) { const r = m.recipeFor?.(id, entry); if (r) return r; }
  return null;
}
