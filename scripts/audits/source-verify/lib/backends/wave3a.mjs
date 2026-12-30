// source-verify / lib / backends / wave3a.mjs   (Wave 3A dispatcher: Census ABS / SBO / ASE and the College Scorecard API)
// Self-selecting runner, same shape as wave2a.mjs / wave3b.mjs: it picks its series from the manifest, takes the served rows through lib/served-ex.mjs (measure, source file and
// extra fields kept) and hands them to the module of each backend. run.mjs calls runWave3a() once for the names it was given (--backend=abs,scorecard).
// A module = { ids(manifest) -> series ids it claims, run(ctx) -> summary, recipeFor(id, entry) -> { kind, recipe } | null }. Claims are disjoint from every other backend (overlap-scan.mjs proves it).
// The other Wave 3A items are NOT new backends, their series keep their owner: the ACS specs are declared in scripts/audits/census-verify/config/wave3a-acs.json (read by the ACS checker),
// Decennial PL 94-171 and legacy CBP ZCTA cells are rules inside censusds.mjs, the qwi_*_2024 ids are added to qwi.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { loadServedEx } from '../served-ex.mjs';
import { atomicWrite } from '../paths.mjs';
import * as ABS from './abs.mjs';
import * as SCORE from './scorecard.mjs';

export const WAVE3A_BACKENDS = ['abs', 'scorecard'];
export const MODULES = { abs: ABS, scorecard: SCORE };
export const EXTRACT_TAG = '3a-all';

/** the stable superset the shared extract is built for (a run of one backend, or --series=, reuses the same cache file) */
export const wave3aExtractSet = (manifest) => new Set(WAVE3A_BACKENDS.flatMap((n) => MODULES[n].ids(manifest)));

export async function runWave3a({ names, manifest, levels, years, only, rec, log, extractOnly, outDir = null }) {
  const detail = {}; const summary = {};
  const extractSet = wave3aExtractSet(manifest);
  const want = new Set(WAVE3A_BACKENDS.filter((n) => names.includes(n)).flatMap((n) => MODULES[n].ids(manifest)).filter((id) => !only || only.includes(id)));
  let served = null;
  for (const name of WAVE3A_BACKENDS) {
    if (!names.includes(name)) continue;
    const ids = MODULES[name].ids(manifest).filter((id) => !only || only.includes(id));
    if (!ids.length) { log(`${name}: no series in scope`); continue; }
    rec.tag = name;
    served ??= await loadServedEx({ idSet: want, extractSet, levels: ['state', 'county', 'place', 'zcta', 'tract'], tag: EXTRACT_TAG, log });
    if (extractOnly) { log(`${name}: extract only, done`); continue; }
    summary[name] = await MODULES[name].run({ servedByLevel: served, ids, manifest, levels, years, rec, log, detail: (detail[name] = {}) });
  }
  if (outDir) { fs.mkdirSync(outDir, { recursive: true }); atomicWrite(path.join(outDir, 'wave3a-detail.json'), JSON.stringify({ summary, detail }, null, 1)); }
  return { summary, detail };
}
