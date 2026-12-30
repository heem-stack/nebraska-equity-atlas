// source-verify / lib / backends / wave3b.mjs   (Wave 3B dispatcher)
// Self-selecting runner for the Wave 3B API backends: cdc2 (CDC Socrata families not built in Wave 2A + the CDC Environmental Public Health Tracking API: water, radon, lead),
// cms2 (CMS facility counts, state and county), fbi2 (FBI CDE county / SHR / hate-crime series) and fars (NHTSA FARS). Same shape as wave2a.mjs: it picks its series from the manifest,
// takes the served rows through lib/served-ex.mjs and hands them to the module of each backend. run.mjs calls runWave3b() once for the names it was given (--backend=cdc2,cms2,fbi2,fars).
// A module = { ids(manifest) -> series ids it claims, run(ctx) -> summary, recipeFor(id, entry) -> { kind, recipe } | null }. Claims are disjoint from every Wave 1 / 2 backend (overlap-scan.mjs proves it).
import fs from 'node:fs';
import path from 'node:path';
import { loadServedEx } from '../served-ex.mjs';
import { atomicWrite } from '../paths.mjs';
import * as CDC2 from './cdc2.mjs';
import * as CMS2 from './cms2.mjs';
import * as FBI2 from './fbi2.mjs';
import * as FARS from './fars.mjs';

export const WAVE3B_BACKENDS = ['cdc2', 'cms2', 'fbi2', 'fars'];
export const WAVE3B_SYSTEMS = ['cdc-socrata', 'cms-open-data', 'fbi-cde'];
/** series that may still be filed under census-pep in an older manifest (FARS, FBI pooled arrest rates): the extract includes them whatever system the manifest says */
export const WAVE3B_ID_RX = /^nea_vital_fars_|^nea_cj_fbi_/;
export const MODULES = { cdc2: CDC2, cms2: CMS2, fbi2: FBI2, fars: FARS };
export const EXTRACT_TAG = 'w3b-all';

export const wave3bExtractSet = (manifest) => new Set(Object.keys(manifest).filter((id) => WAVE3B_SYSTEMS.includes(manifest[id]?.origin?.system) || WAVE3B_ID_RX.test(id)));

export async function runWave3b({ names, manifest, levels, years, only, rec, log, extractOnly, outDir = null }) {
  const detail = {}; const summary = {};
  const extractSet = wave3bExtractSet(manifest);
  const want = new Set(WAVE3B_BACKENDS.filter((n) => names.includes(n)).flatMap((n) => MODULES[n].ids(manifest)).filter((id) => !only || only.includes(id)));   // only these series are held in memory
  let served = null;
  for (const name of WAVE3B_BACKENDS) {
    if (!names.includes(name)) continue;
    const ids = MODULES[name].ids(manifest).filter((id) => !only || only.includes(id));
    if (!ids.length) { log(`${name}: no series in scope`); continue; }
    rec.tag = name;
    served ??= await loadServedEx({ idSet: want, extractSet, levels: ['state', 'county', 'place', 'zcta', 'tract'], tag: EXTRACT_TAG, log });   // one cache for every level: the shard scan is the heavy step, done once
    if (extractOnly) { log(`${name}: extract only, done`); continue; }
    summary[name] = await MODULES[name].run({ servedByLevel: served, ids, manifest, levels, years, rec, log, detail: (detail[name] = {}) });
  }
  if (outDir) { fs.mkdirSync(outDir, { recursive: true }); atomicWrite(path.join(outDir, 'wave3b-detail.json'), JSON.stringify({ summary, detail }, null, 1)); }
  return { summary, detail };
}
