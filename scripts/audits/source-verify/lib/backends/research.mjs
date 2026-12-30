// source-verify / lib / backends / research.mjs   (Wave 2B: research bulk files, origin.system 'research-bulk-files')
// Re-derives every served cell of the series below from the ORIGINAL publisher files (never from the project's staging code or processed intermediates):
//   CDC/ATSDR Social Vulnerability Index (nea_env_svi_*)          research-cdc.mjs   svi.cdc.gov Nebraska state / county csv files, releases 2010-2022
//   CDC/ATSDR Environmental Justice Index (nea_env_eji_*)         research-cdc.mjs   eji.cdc.gov Nebraska csv zips, releases 2022 and 2024
//   Child Opportunity Index 3.0-2024 ZIP (coi30_*)                research-coi.mjs   diversitydatakids.org ZIP-code zips (overall + subdomains)
//   County Health Rankings (nea_vital_chr_*, nea_health_chr_*)    research-chr.mjs   countyhealthrankings.org analytic files 2010-2025 + supplement + trends file
//   Opportunity Atlas county outcomes (nea_cj_oa_*)               research-chr.mjs   opportunityinsights.org county_outcomes_simple.csv
// A percentile rank is the publisher's own column, re-read (never re-ranked). Cells a rule does not reach stay UNVERIFIABLE with the manifest reason (nothing is silently verified).
// Files: research-files.mjs (registry, publisher HEAD facts, fingerprints). Writes <outDir>/research-files.json (the fingerprint block of every original file used) when the run has an out dir.
import path from 'node:path';
import { compareCell, STATUS, UNVERIFIABLE_REASONS } from '../compare.mjs';
import { streamServed } from './wave2b-common.mjs';
import { atomicWrite } from '../paths.mjs';
import { fingerprintBlock, fileOf } from './research-files.mjs';
import { SVI_ID_RX, EJI_ID_RX, verifySviEji } from './research-cdc.mjs';
import { COI_ID_RX, verifyCoi } from './research-coi.mjs';
import { CHRV_ID_RX, CHRH_ID_RX, OA_ID_RX, verifyChr, verifyOa } from './research-chr.mjs';

export const SYSTEM = 'research-bulk-files';
export const FAMILIES = [['cdc', (id) => SVI_ID_RX.test(id) || EJI_ID_RX.test(id)], ['coi', (id) => COI_ID_RX.test(id)], ['chr', (id) => CHRV_ID_RX.test(id) || CHRH_ID_RX.test(id)], ['oa', (id) => OA_ID_RX.test(id)]];

/** the recorder adapter every family reports through: cell(r, origin, request, note) / unver(r, reason) */
export function makeSink({ rec, manifest }) {
  const servedOf = (r) => ({ value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals: manifest[r.id].decimals, moe: typeof r.moe === 'number' ? r.moe : null, gid: r.gid, race: r.race });
  return {
    cell(r, origin, request, note) {
      const served = servedOf(r);
      const res = compareCell({ served, origin, backend: 'research' });
      rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served, res, origin, request,
        diag: res.status === STATUS.MISMATCH ? { root_cause: origin.found ? res.sub : (note || res.sub), severity: null, note: [r.meas ? `measure=${r.meas}` : '', note].filter(Boolean).join(' ') } : null });
    },
    unver(r, reason) { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: servedOf(r), reason }); },
  };
}

/** ctx: { manifest, levels, years, only, rec, log, outDir } */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('research: no series in scope'); return; }
  const byFam = Object.fromEntries(FAMILIES.map(([k]) => [k, []]));
  let unrouted = 0; const sink = makeSink({ rec, manifest });
  for await (const r of streamServed({ want: (id) => ids.has(id), levels })) {
    if (years && !years.includes(r.year)) continue;
    const fam = FAMILIES.find(([, test]) => test(r.id));
    // a series of the system that no family handles (the County Health Rankings births files, nea_births_chr_*) keeps its MANIFEST reason (bulk_file_not_api), not the generic cell-level one
    if (fam) byFam[fam[0]].push(r); else { const why = manifest[r.id]?.reason; sink.unver(r, why && Object.hasOwn(UNVERIFIABLE_REASONS, why) ? why : 'no_origin_rule_for_cell'); unrouted++; }
  }
  log(`research: cells cdc ${byFam.cdc.length} coi ${byFam.coi.length} chr ${byFam.chr.length} oa ${byFam.oa.length}; no rule ${unrouted}`);
  const used = new Set(); const env = { sink, log, used };
  verifySviEji(byFam.cdc, env); log('research: svi/eji done');
  await verifyCoi(byFam.coi, env); log('research: coi done');
  await verifyChr(byFam.chr, env); log('research: chr done');
  verifyOa(byFam.oa, env); log('research: oa done');
  for (const k of used) { const e = fileOf(k); rec.noteOrigin(SYSTEM, e.publisher, e.key.split('/')[0] === 'chr' ? 'CHR ' + k.split('/')[1] : k, null, 'file'); }
  const files = fingerprintBlock([...used]);
  ctx.researchFiles = files;
  if (ctx.outDir) atomicWrite(path.join(ctx.outDir, 'research-files.json'), JSON.stringify({ system: SYSTEM, files, chr_skipped_release_measures: env.chrSkipped ?? [] }, null, 1));
  log(`research: ${files.length} original files fingerprinted (${files.reduce((a, f) => a + f.size, 0)} bytes); ${files.filter((f) => !f.publisher.agree).length} disagree with the publisher size`);
}
