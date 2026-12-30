// source-verify / lib / backends / wave2a.mjs   (Wave 2A dispatcher)
// Self-selecting runner for the Wave 2A backends (cdc, cms, fbi): it picks its series from the manifest, takes the served rows through lib/served-ex.mjs
// (measure, source file and extra fields kept) and hands them to the source modules. run.mjs calls runWave2a() once for the names it was given
// (--backend=cdc,cms,fbi). The manifest keeps the series as backend_pending for any row a backend does not reach, exactly as for Wave 1C.
import fs from 'node:fs';
import path from 'node:path';
import { loadServedEx } from '../served-ex.mjs';
import { atomicWrite } from '../paths.mjs';
import * as CDC from './cdc.mjs';
import * as CMS from './cms.mjs';
import * as FBI from './fbi.mjs';

export const WAVE2A_BACKENDS = ['cdc', 'cms', 'fbi'];
export const WAVE2A_SYSTEMS = ['cdc-socrata', 'cms-open-data', 'fbi-cde'];   // the extract cache is built for all of them at once, so a narrower run reuses it
const MODULES = { cdc: { ids: CDC.cdcSeriesIds, run: CDC.runCdc }, cms: { ids: CMS.cmsSeriesIds, run: CMS.runCms }, fbi: { ids: FBI.fbiSeriesIds, run: FBI.runFbi } };

export async function runWave2a({ names, manifest, levels, years, only, rec, log, extractOnly, outDir = null }) {
  const detail = {}; const summary = {};
  const extractSet = new Set(Object.keys(manifest).filter((id) => WAVE2A_SYSTEMS.includes(manifest[id]?.origin?.system)));
  const want = new Set(WAVE2A_BACKENDS.filter((n) => names.includes(n)).flatMap((n) => MODULES[n].ids(manifest)).filter((id) => !only || only.includes(id)));   // only these series are held in memory
  let served = null;
  for (const name of WAVE2A_BACKENDS) {
    if (!names.includes(name)) continue;
    const ids = MODULES[name].ids(manifest).filter((id) => !only || only.includes(id));
    if (!ids.length) { log(`${name}: no series in scope`); continue; }
    rec.tag = name;
    served ??= await loadServedEx({ idSet: want, extractSet, levels: ['state', 'county', 'place', 'zcta', 'tract'], tag: '2a-all', log });   // one cache for every level: the shard scan is the heavy step, done once
    if (extractOnly) { log(`${name}: extract only, done`); continue; }
    summary[name] = await MODULES[name].run({ servedByLevel: served, ids, manifest, levels, years, rec, log, detail: (detail[name] = {}) });
  }
  if (outDir) { fs.mkdirSync(outDir, { recursive: true }); atomicWrite(path.join(outDir, 'wave2a-detail.json'), JSON.stringify({ summary, detail }, null, 1)); }
  return { summary, detail };
}
