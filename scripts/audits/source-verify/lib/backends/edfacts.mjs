// source-verify / lib / backends / edfacts.mjs   (Wave 2B, source group ed-edfacts-nde-osep: 282 series; this module reaches the families listed below)
// The manifest groups very different origins under system 'ed-edfacts-nde-osep'. Each family is re-derived from its ORIGINAL official files by its own module:
//   edf-hrsa.mjs  HRSA Data Warehouse HPSA / MUA/P designations and health center sites (nea_prov_hpsa_*, nea_prov_mua_*, nea_prov_fac_health_center_sites_count)
//   edf-nde.mjs   Nebraska Department of Education 'Student Absence Counts by District' workbooks, STATE level (nea_edu_nde_*)
// Families NOT reached (they stay UNVERIFIABLE with the manifest reason; the report lists why and the plan): IDEA Part B/C 618 CSVs (dd.idea_*), the school-to-county/place/ZIP pools of the NDE and
// EDFacts chronic-absence series (they need the school directory join), NIEER, NSCH, RSA, NSCAS, distance-to-care measures, race-specific HPSA exposure shares.
import { compareCell, STATUS } from '../compare.mjs';
import { streamServed } from './wave2b-common.mjs';
import * as HRSA from './edf-hrsa.mjs';
import * as NDE from './edf-nde.mjs';
import { loadGeo } from './sba.mjs';

export const SYSTEM = 'ed-edfacts-nde-osep';
export const COUNT_LIKE = /^nea_prov_(hpsa_(pc|dh|mh)_(designations_count|whole_county)|mua_(designations_count|whole_county)|fac_health_center_sites_count)$/;

/** compare one served row with an expected-cell map; `zeroDefault(id)` = a count-like measure with no origin entry is 0 */
export function compareRow({ r, expected, decimals, zeroDefault, tag }) {
  const key = `${r.id}|${r.level}|${r.year}|${r.gid}|${r.race}`;
  const hit = expected.get(key);
  const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals };
  let origin, listed = true;
  if (hit) origin = { found: true, value: hit.value, directlyPublished: !hit.transform, transform: hit.transform || null, suppressByRule: null };
  else if (zeroDefault && zeroDefault(r.id)) { listed = false; origin = { found: true, value: 0, directlyPublished: false, transform: 'count_of_designations', suppressByRule: null }; }
  else { listed = false; origin = { found: false, value: null }; }
  return { served, origin, listed, request: `${tag}: ${r.id} ${r.level} ${r.gid} ${r.year} ${r.race}`, res: compareCell({ served, origin, backend: 'edfacts' }) };
}

/** ctx: { manifest, levels, years, only, rec, log, outDir } */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('edfacts: no series in scope'); return; }
  const G = loadGeo(); const counties = new Set(G.countyName.keys()); const zctas = G.zcta;
  const detail = { families: {}, files: [] };
  const done = (fam, n, t) => { detail.families[fam] = { cells: n, ...t }; };

  // ---- HRSA
  {
    let cache = HRSA.loadHrsaCache();
    if (!cache) { log('edfacts: HRSA cache missing, scanning the originals'); try { cache = await HRSA.buildHrsaCache({ log }); } catch (e) { log('edfacts: HRSA ' + e.message); } }
    if (cache) {
      const expected = HRSA.expectedHrsa(cache, counties, zctas); const want = (id) => ids.has(id) && HRSA.HRSA_ID_RX.test(id);
      const seen = new Set(); let n = 0, notServed = {};
      for await (const r of streamServed({ want, levels })) {
        if (years && !years.includes(r.year)) continue;
        if (r.race !== 'all') continue;
        if (r.id === 'nea_prov_fac_health_center_sites_count' && (r.level === 'place' || r.level === 'tract')) continue;   // placed by a geocoded polygon join: not re-derived here
        const c = compareRow({ r, expected, decimals: manifest[r.id].decimals, zeroDefault: (id) => COUNT_LIKE.test(id), tag: 'HRSA Data Warehouse downloads' });
        seen.add(`${r.id}|${r.level}|${r.year}|${r.gid}|${r.race}`);
        rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: { ...c.served, gid: r.gid, race: r.race }, res: c.res, origin: c.origin, request: c.request,
          diag: c.res.status === STATUS.MISMATCH ? { root_cause: c.listed ? 'value_differs_from_designation_rows' : 'served_value_without_origin_designation', severity: null, note: '' } : null });
        n++;
      }
      for (const k of expected.keys()) { if (seen.has(k)) continue; const id = k.slice(0, k.indexOf('|')); if (!ids.has(id)) continue; if (levels && !levels.includes(k.split('|')[1])) continue; notServed[id] = (notServed[id] || 0) + 1; }
      done('hrsa', n, { origin_cells_not_served: notServed });
      detail.files.push(...HRSA.hrsaFiles(cache));
      rec.noteOrigin(SYSTEM, 'HRSA Data Warehouse downloads (HPSA, MUA/P, health center sites)', 'snapshot 2026-12-23', null, 'file');
    } else {
      for await (const r of streamServed({ want: (id) => ids.has(id) && HRSA.HRSA_ID_RX.test(id), levels })) { if (years && !years.includes(r.year)) continue; rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { value: typeof r.value === 'number' ? r.value : null, gid: r.gid, race: r.race }, reason: 'cache_miss_offline' }); }
    }
  }
  // ---- NDE state level
  {
    const r = await NDE.verifyState({ manifest, ids, levels, years, rec, log, compareRow });
    if (r) { done('nde_state', r.n, { files: r.files.length }); detail.files.push(...r.files); }
  }
  ctx.edfactsDetail = detail;
  if (ctx.outDir) { try { const { atomicWrite } = await import('../paths.mjs'); const path = await import('node:path'); atomicWrite(path.join(ctx.outDir, 'edfacts-detail.json'), JSON.stringify(detail, null, 1)); } catch { /* optional */ } }
  log(`edfacts: ${Object.entries(detail.families).map(([k, v]) => `${k} ${v.cells}`).join(', ')}`);
}
