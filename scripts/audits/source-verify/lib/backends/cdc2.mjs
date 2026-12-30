// source-verify / lib / backends / cdc2.mjs   (Wave 3B)
// CDC families not built in Wave 2A: the Environmental Public Health Tracking API (water, radon, lead; cdc2-epht.mjs) and the remaining CDC Socrata families (DHDS, VEHSS, NCHS births /
// vital, VSRR, CDI, USALEEP, BRFSS, ...; cdc2-soda.mjs). Same family shape and the same runner as cdc.mjs (runFamilies): family = { name, claims(id), plan(levels), fetchItem(item, rec),
// build(rawByKey), lookup(index, statusByKey) }. Each family claims explicit series ids, disjoint from the Wave 2A families (overlap-scan.mjs proves it).
import { runFamilies, SOCRATA_SYSTEM } from './cdc-core.mjs';
import * as EPHT from './cdc2-epht.mjs';
import * as SODA from './cdc2-soda.mjs';

export const FAMILIES = [...EPHT.FAMILIES, ...SODA.FAMILIES];
export const CDC2_ID_FAMILY = (id) => FAMILIES.find((f) => f.claims(id))?.name ?? null;
export const ids = (manifest) => Object.keys(manifest).filter((id) => manifest[id]?.origin?.system === SOCRATA_SYSTEM && CDC2_ID_FAMILY(id));
/** ctx: { servedByLevel, ids, manifest, levels, years, rec, log, detail } */
export const run = (ctx) => runFamilies({ families: FAMILIES, tag: 'cdc2', ...ctx });
export const recipeFor = (id, entry) => EPHT.recipeFor?.(id, entry) || SODA.recipeFor?.(id, entry) || null;
