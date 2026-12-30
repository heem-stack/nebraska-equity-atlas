// source-verify / lib / backends / wave1c.mjs   (Wave 1C dispatcher)
// Self-selecting runner for the Wave 1C backends: it picks its series from the manifest by series id, takes the served rows (with the measure
// dimension) through lib/served-meas.mjs, and hands them to the source modules (qwi.mjs, ...). run.mjs calls runWave1c() once for the backend names
// it was given (--backend=qwi,...). The manifest keeps the series as backend_pending for any row a backend does not reach, so a level or year
// outside a run is reported honestly instead of silently verified.
import { loadServedMeas } from '../served-meas.mjs';
import * as QWI from './qwi.mjs';
import * as DEC from './decennial.mjs';
import * as BIZ from './business.mjs';

export const WAVE1C_BACKENDS = ['qwi', 'decennial', 'business'];
const ONLY_LEVELS = { qwi: ['state', 'county'], business: ['state', 'county', 'place', 'zcta'] };

/** group served rows of one source into the verifyServed shape and run it */
async function runSource({ name, ids, levels, manifest, only, years, rec, log, exOnly, verify }) {
  const idSet = new Set(ids.filter((id) => manifest[id] && (!only || only.includes(id))));
  if (!idSet.size) { log(`${name}: no series in scope`); return; }
  const lv = levels.filter((l) => !ONLY_LEVELS[name] || ONLY_LEVELS[name].includes(l));
  const byLevel = await loadServedMeas({ idSet, levels: lv, tag: `1c-${name}`, log });
  if (exOnly) { log(`${name}: extract only, done`); return; }
  const meta = new Map([...idSet].map((id) => [id, { decimals: manifest[id].decimals }]));
  for (const level of lv) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      const served = [...L.get(year)].map(([id, rows]) => ({ id, level, year: String(year), rows }));
      await verify({ served, meta, level, year });
    }
    log(`${name} ${level} done`);
  }
}

/** ctx: { names: string[], manifest, levels, years, only, rec, log, extractOnly } */
export async function runWave1c(ctx) {
  const { names, manifest, levels, years, only, rec, log, extractOnly } = ctx;
  if (names.includes('qwi')) {
    rec.tag = 'qwi';
    const getter = QWI.makeGetter({ rec });
    await runSource({ name: 'qwi', ids: QWI.QWI_SERIES, levels, manifest, only, years, rec, log, exOnly: extractOnly, verify: ({ served, meta }) => QWI.verifyServed({ served, getter, rec, meta }) });
  }
  if (names.includes('decennial')) {
    rec.tag = 'decennial';
    const api = DEC.makeApi({ rec });
    await runSource({ name: 'decennial', ids: await DEC.decennialSeriesIds(), levels, manifest, only, years, rec, log, exOnly: extractOnly, verify: async ({ served, meta }) => { await DEC.verifyServed({ served, api, rec, meta }); api.clear(); } });
  }
  if (names.includes('business')) {
    rec.tag = 'business';
    const zctas = (await import('../../../census-verify/lib/api.mjs')).siteZctas();
    const getter = BIZ.makeGetter({ rec, zctas });
    const ids = Object.keys(manifest).filter((id) => BIZ.BUSINESS_ID_RX.test(id) || BIZ.BUSINESS_EXT_ID_RX.test(id));
    await runSource({ name: 'business', ids, levels, manifest, only, years, rec, log, exOnly: extractOnly, verify: ({ served, meta }) => BIZ.verifyServed({ served, getter, rec, meta }) });
  }
}
