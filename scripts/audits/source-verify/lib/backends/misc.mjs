// source-verify / lib / backends / misc.mjs   (Wave 2B "misc": FEMA/NOAA, then SSA, HUD USER, USDA, federal health lists, justice and civic files)
// One module per source family (misc-fema, misc-noaa, misc-usdm, misc-nri, ...), each exporting a series-id test, a source factory and a per-cell deriver:
//   deriver({ r, src }) -> { origin, request, why } | { unver: <UNVERIFIABLE_REASONS key> }
// run() streams the served rows of the family from the wave-2B extract, derives each cell from the ORIGINAL data and tallies it. A cell that a family cannot derive stays UNVERIFIABLE with a reason.
import fs from 'node:fs';
import path from 'node:path';
import { compareCell, STATUS } from '../compare.mjs';
import { streamServed } from './wave2b-common.mjs';
import * as fema from './misc-fema.mjs';
import * as noaa from './misc-noaa.mjs';
import * as usdm from './misc-usdm.mjs';
import * as nri from './misc-nri.mjs';
import * as ssa from './misc-ssa.mjs';
import * as hud from './misc-hud.mjs';
import * as usda from './misc-usda.mjs';

const FAMILIES = [
  { name: 'fema', rx: fema.FEMA_ID_RX, system: fema.SYSTEM, make: (c) => fema.makeFema(c), derive: fema.deriveFemaCell, prov: (s) => s.prov },
  { name: 'noaa', rx: noaa.NOAA_ID_RX, system: noaa.SYSTEM, make: (c) => noaa.makeNoaa(c), derive: noaa.deriveNoaaCell, prov: (s) => s.prov },
  { name: 'usdm', rx: usdm.USDM_ID_RX, system: usdm.SYSTEM, make: (c) => usdm.makeUsdm(c), derive: usdm.deriveUsdmCell, prov: (s) => s.prov },
  { name: 'nri', rx: nri.NRI_ID_RX, system: nri.SYSTEM, make: (c) => nri.makeNri(c), derive: nri.deriveNriCell, prov: (s) => s.prov },
  { name: 'ssa', rx: ssa.SSA_ID_RX, system: ssa.SYSTEM, make: (c) => ssa.makeSsa(c), derive: ssa.deriveSsaCell, prov: (s) => s.prov },
  { name: 'hud', rx: hud.HUD_ID_RX, system: hud.SYSTEM, make: (c) => hud.makeHud(c), derive: hud.deriveHudCell, prov: (s) => s.prov },
  { name: 'usda', rx: usda.USDA_ID_RX, system: usda.SYSTEM, make: (c) => usda.makeUsda(c), derive: usda.deriveUsdaCell, prov: (s) => s.prov },
];
export const FAMILY_NAMES = FAMILIES.map((f) => f.name);

/** ctx: { manifest, levels, years, only, rec, log, outDir }; env MISC_FAMILIES=fema,noaa limits the families (default all) */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const want = process.env.MISC_FAMILIES ? process.env.MISC_FAMILIES.split(',') : null;
  const provAll = {};
  // one pass over the extract for every family in scope
  const active = [];
  for (const fam of FAMILIES) {
    if (want && !want.includes(fam.name)) continue;
    const ids = new Set(Object.keys(manifest).filter((id) => fam.rx.test(id) && manifest[id].origin?.system === fam.system && (!only || only.includes(id))));
    if (!ids.size) { log(`misc/${fam.name}: no series in scope`); continue; }
    active.push({ fam, ids, rows: [] });
  }
  if (!active.length) return;
  for await (const r of streamServed({ want: (id) => active.some((a) => a.ids.has(id)), levels })) {
    if (years && !years.includes(r.year)) continue;
    for (const a of active) if (a.ids.has(r.id)) { a.rows.push(r); break; }
  }
  for (const { fam, rows } of active) {
    const src = fam.make({ rec, log, years });
    rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || a.year.localeCompare(b.year) || a.level.localeCompare(b.level) || a.gid.localeCompare(b.gid) || (a.race || '').localeCompare(b.race || '') || (a.meas || '').localeCompare(b.meas || ''));
    let n = 0;
    for (const r of rows) {
      const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals: manifest[r.id].decimals };
      const sv = { ...served, gid: r.gid, race: r.race };
      const d = await fam.derive({ r, src, manifest });
      if (d.unver) { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: sv, reason: d.unver }); continue; }
      const res = compareCell({ served, origin: d.origin, backend: 'misc' });
      rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: sv, res, origin: d.origin, request: d.request, diag: res.status === STATUS.MISMATCH ? { root_cause: d.why || res.sub, severity: null, note: r.meas ? `measure=${r.meas}` : '' } : null });
      n++;
    }
    log(`misc/${fam.name}: ${n} cells reached of ${rows.length}`);
    provAll[fam.name] = fam.prov(src);
  }
  ctx.miscProvenance = provAll;
  if (ctx.outDir) { try { fs.mkdirSync(ctx.outDir, { recursive: true }); fs.writeFileSync(path.join(ctx.outDir, 'misc-provenance.json'), JSON.stringify(provAll, null, 1)); } catch { /* report only */ } }
}
