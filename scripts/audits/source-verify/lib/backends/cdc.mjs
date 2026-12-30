// source-verify / lib / backends / cdc.mjs   (Wave 2A)
// CDC Socrata backend: a registry of families (PLACES / 500 Cities, ...), each with its own request plan, origin index and served-row lookup, run through one
// loop: fetch every plan item of the families in scope (read-through cache, throttled, keyless), build the index from the live rows, compare every served cell.
import { runFamilies, SOCRATA_SYSTEM, geoRefs } from './cdc-core.mjs';
import * as PLACES from './cdc-places.mjs';
import * as ATLAS from './cdc-atlas.mjs';
import * as AIR from './cdc-air.mjs';
import * as MIOV from './cdc-miov.mjs';
import * as CVD from './cdc-cvd.mjs';

/** family = { name, claims(id) -> bool, plan(levels) -> items[{ key, ... }], fetchItem(item, rec) -> { status, rows }, build(rawByKey) -> index, lookup(index, statusByKey) -> fn, levels } */
export const FAMILIES = [
  { name: 'places', claims: PLACES.isPlacesId, plan: PLACES.placesPlan, fetchItem: PLACES.fetchPlacesItem, build: (raw) => PLACES.buildPlacesIndex(raw), lookup: PLACES.placesLookup },
  { name: 'atlas', claims: ATLAS.isAtlasId, plan: ATLAS.atlasPlan, fetchItem: ATLAS.fetchAtlasItem, build: (raw) => ATLAS.buildAtlasIndex(raw, new Set(geoRefs().counties.keys())), lookup: ATLAS.atlasLookup },
  { name: 'air', claims: AIR.isAirId, plan: AIR.airPlan, fetchItem: AIR.fetchAirItem, build: (raw) => AIR.buildAirIndex(raw, { counties: new Set(geoRefs().counties.keys()), tracts: geoRefs().tracts }), lookup: AIR.airLookup },
  { name: 'miov', claims: MIOV.isMiovId, plan: MIOV.miovPlan, fetchItem: MIOV.fetchMiovItem, build: (raw) => MIOV.buildMiovIndex(raw, { counties: new Set(geoRefs().counties.keys()), tracts: geoRefs().tracts }), lookup: MIOV.miovLookup },
  { name: 'cvd', claims: CVD.isCvdId, plan: CVD.cvdPlan, fetchItem: CVD.fetchCvdItem, build: (raw) => CVD.buildCvdIndex(raw, new Set(geoRefs().counties.keys())), lookup: CVD.cvdLookup },
];

export const CDC_ID_FAMILY = (id) => FAMILIES.find((f) => f.claims(id))?.name ?? null;
export const cdcSeriesIds = (manifest) => Object.keys(manifest).filter((id) => manifest[id]?.origin?.system === SOCRATA_SYSTEM && CDC_ID_FAMILY(id));

/** ctx: { servedByLevel, ids, manifest, levels, years, rec, log, detail } */
export const runCdc = (ctx) => runFamilies({ families: FAMILIES, tag: 'cdc', ...ctx });
