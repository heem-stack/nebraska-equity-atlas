// source-verify / lib / backends / wave2b.mjs   (Wave 2B dispatcher: bulk-file sources re-derived from the ORIGINAL official files)
// run.mjs calls runWave2b() once for the backend names it was given (--backend=lodes,crdc,...). Each module picks its series from the manifest by id,
// streams its served rows from the one wave-2B extract (wave2b-common.ensureExtract) and calls rec.cell / rec.unverifiableCell. A cell a module cannot
// re-derive is simply not tallied: the report keeps it UNVERIFIABLE with the manifest reason (bulk_file_not_api), so nothing is silently verified.
import { W2B_BACKENDS, w2bIds, ensureExtract } from './wave2b-common.mjs';

export { W2B_BACKENDS };
const MODULES = { lodes: './lodes.mjs', crdc: './crdc.mjs', qcew: './qcew.mjs', ipeds: './ipeds.mjs', epa: './epa.mjs', sba: './sba.mjs', edfacts: './edfacts.mjs', ccd: './ccd.mjs', misc: './misc.mjs', research: './research.mjs' };

/** ctx: { names, manifest, levels, years, only, rec, log, extractOnly, outDir } */
export async function runWave2b(ctx) {
  const { names, manifest, log, extractOnly } = ctx;
  ensureExtract({ ids: w2bIds(manifest), log });
  if (extractOnly) { log('wave2b: extract only, done'); return; }
  for (const name of names) {
    if (!MODULES[name]) continue;
    ctx.rec.tag = name;
    const mod = await import(MODULES[name]);
    await mod.run(ctx);
  }
}
