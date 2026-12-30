// source-verify / lib / wave2c-recipe.mjs   (Wave 2C)
// Breadcrumb recipes of the smaller API series (BLS, FCC, SAHIE, PEP, HUD, HMDA, USCS, NAEP, USAspending, J2J, CPS). Each backend module declares its own recipe next to the rules it
// verifies with (recipeFor in lib/backends/<name>.mjs), so the recipe and the check cannot drift; this file picks the module by origin.system and returns { kind, recipe }.
// The series stay on reason backend_pending in the manifest (a level or year a run does not reach is reported honestly); the recipe is carried in origin.recipe so the contract gate
// (lib/recipe.mjs) counts them. Transform ids are the contract's (scripts/data-pull/_shared/recipe-contract.json).
import { SMALL_SYSTEMS } from './backends/small-common.mjs';
import * as BLS from './backends/bls.mjs';
import * as FCC from './backends/fcc.mjs';
import * as SAHIE from './backends/sahie.mjs';
import * as PEP from './backends/pep.mjs';
import * as HUD from './backends/hud.mjs';
import * as HMDA from './backends/hmda.mjs';
import * as USCS from './backends/uscs.mjs';
import * as NAEP from './backends/naep.mjs';
import * as USAS from './backends/usaspending.mjs';
import * as J2J from './backends/j2j.mjs';
import * as CPS from './backends/cps.mjs';

const MODULE = { bls: BLS, fcc: FCC, sahie: SAHIE, pep: PEP, hud: HUD, hmda: HMDA, uscs: USCS, naep: NAEP, usaspending: USAS, j2j: J2J, cps: CPS };

/** { kind: 'bls' | 'fcc' | ..., recipe } for a Wave 2C series id, or null (not one of the small backends' series) */
export function wave2cRecipeFor(id, entry) {
  const kind = SMALL_SYSTEMS[entry.origin?.system]; if (!kind) return null;
  const m = MODULE[kind];
  if (!m.claims(id)) return null;
  const recipe = m.recipeFor(id, entry);
  return recipe ? { kind, recipe } : null;
}
