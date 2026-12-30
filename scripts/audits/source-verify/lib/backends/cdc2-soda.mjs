// source-verify / lib / backends / cdc2-soda.mjs   (Wave 3B)
// The CDC Socrata families added in Wave 3B (families = the shape of cdc.mjs FAMILIES; run by cdc-core.mjs runFamilies through cdc2.mjs):
//   dhds, vehss   cdc2-soda-disability.mjs   Disability and Health Data System, Vision and Eye Health Surveillance System
//   births        cdc2-soda-births.mjs       NCHS natality, CDC breastfeeding, PRAMStat
//   deaths        cdc2-soda-deaths.mjs       USALEEP, life tables, VSRR / NCHS drug poisoning, CDI mortality, weekly deaths, COVID-19
//   brfss-q       cdc2-soda-brfss.mjs        BRFSS Prevalence Data (brfss_q.* series)
//   mort, brfss-fold   cdc2-soda-legacy.mjs  legacy fold series: NCHS leading causes of death (cdc_mort_*), BRFSS fold series matched by topic and question (cdc_brfss_*, nea_health_brfss_*)
// Claims are explicit ids or id patterns, disjoint from the Wave 2A families (cdc.mjs) and from the EPHT families (cdc2-epht.mjs).
import { DISABILITY_FAMILIES, DHDS_FAMILY, VEHSS_FAMILY, disabilityRecipe } from './cdc2-soda-disability.mjs';
import { BIRTHS_FAMILY, birthsRecipe } from './cdc2-soda-births.mjs';
import { DEATHS_FAMILY, deathsRecipe } from './cdc2-soda-deaths.mjs';
import { BRFSS_FAMILY, brfssRecipe } from './cdc2-soda-brfss.mjs';
import { MORT_FAMILY, FOLD_FAMILY, LEGACY_FAMILIES, legacyRecipe } from './cdc2-soda-legacy.mjs';

export const FAMILIES = [...DISABILITY_FAMILIES, BIRTHS_FAMILY, DEATHS_FAMILY, BRFSS_FAMILY, ...LEGACY_FAMILIES];
const RECIPES = [[DHDS_FAMILY, 'cdc-dhds', disabilityRecipe], [VEHSS_FAMILY, 'cdc-vehss', disabilityRecipe], [BIRTHS_FAMILY, 'cdc-births', birthsRecipe], [DEATHS_FAMILY, 'cdc-deaths', deathsRecipe], [BRFSS_FAMILY, 'cdc-brfss', brfssRecipe], [MORT_FAMILY, 'cdc-mort', legacyRecipe], [FOLD_FAMILY, 'cdc-brfss-fold', legacyRecipe]];
/** { kind, recipe } for a series one of these families claims */
export function recipeFor(id, entry) {
  if (entry?.origin?.system && entry.origin.system !== 'cdc-socrata') return null;
  for (const [fam, kind, fn] of RECIPES) if (fam.claims(id)) return { kind, recipe: fn(id, entry) };
  return null;
}
