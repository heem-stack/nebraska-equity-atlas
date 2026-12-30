// source-verify / lib / backends / small.mjs   (Wave 2C dispatcher)
// Self-selecting runner for the smaller API backends. run.mjs calls runSmall() once with the backend names it was given (--backend=bls,fcc,...).
// The served rows (with the measure dimension) come from ONE shared extract of every series the small backends may claim, always at all five levels,
// so a run narrowed by --backend / --levels / --series never rebuilds it (the heavy shard-tree scan runs once, under the machine lock).
// Cells of a claimed series that a run does not reach stay backend_pending in the manifest: a level or year outside a run is reported honestly.
import fs from 'node:fs';
import path from 'node:path';
import { loadServedMeas } from '../served-meas.mjs';
import { STATUS } from '../compare.mjs';
import { smallIdSet, backendOf, SMALL_BACKENDS } from './small-common.mjs';

export { SMALL_BACKENDS };
export const ALL_LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
export const EXTRACT_TAG = 'w2c-small';
const MODULES = {
  bls: () => import('./bls.mjs'), fcc: () => import('./fcc.mjs'), sahie: () => import('./sahie.mjs'), pep: () => import('./pep.mjs'), hud: () => import('./hud.mjs'), hmda: () => import('./hmda.mjs'),
  uscs: () => import('./uscs.mjs'), naep: () => import('./naep.mjs'), usaspending: () => import('./usaspending.mjs'), j2j: () => import('./j2j.mjs'), cps: () => import('./cps.mjs'),
};

/** the shared extract: Map(level -> Map(year -> Map(id -> rows[]))) for every series of the small backends */
export async function loadSmallServed({ manifest, log = () => {} }) {
  const idSet = smallIdSet(manifest);
  return { idSet, byLevel: await loadServedMeas({ idSet, levels: ALL_LEVELS, tag: EXTRACT_TAG, log }) };
}

/** ctx: { names: string[], manifest, levels, years, only, rec, log, extractOnly, out } (out: the report folder; every mismatch of these backends is written there as small-mismatches.jsonl,
 *  because the recorder's own mismatch-cells.jsonl lives in a scratch folder shared by concurrent runs) */
export async function runSmall(ctx) {
  const { names, manifest, levels, years, only, rec, log, extractOnly, out } = ctx;
  const { idSet, byLevel } = await loadSmallServed({ manifest, log });
  if (extractOnly) { log('small backends: extract only, done'); return; }
  const detail = [];
  const cell = rec.cell.bind(rec);
  rec.cell = (c) => { if (c.res.status === STATUS.MISMATCH) detail.push(JSON.stringify({ id: c.id, level: c.level, gid: c.gid, race: c.race, year: String(c.year), served: c.served.value, origin: c.origin?.value ?? null, origin_moe: c.origin?.moe ?? null, sub: c.res.sub, root_cause: c.diag?.root_cause ?? null, note: c.diag?.note ?? '', request: c.request })); return cell(c); };
  for (const name of SMALL_BACKENDS) {
    if (!names.includes(name)) continue;
    rec.tag = name;
    const mod = await MODULES[name]();
    const ids = [...idSet].filter((id) => backendOf(manifest[id]) === name && (!only || only.includes(id)) && (!mod.claims || mod.claims(id, manifest[id])));
    if (!ids.length) { log(`${name}: no series in scope`); continue; }
    const meta = new Map(ids.map((id) => [id, { decimals: manifest[id].decimals, unit: manifest[id].unit }]));
    const idIn = new Set(ids);
    await mod.runBackend({ ids, idIn, meta, manifest, byLevel, levels, years, rec, log });
    log(`${name} done`);
  }
  rec.cell = cell;
  if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'small-mismatches.jsonl'), detail.length ? detail.join('\n') + '\n' : ''); }
}
