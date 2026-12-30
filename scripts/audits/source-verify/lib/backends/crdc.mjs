// source-verify / lib / backends / crdc.mjs   (Wave 2B: U.S. Department of Education Office for Civil Rights, Civil Rights Data Collection)
// Re-derives served CRDC cells (state, county, place, ZCTA) from the ORIGINAL national school-level public-use files
// (https://civilrightsdata.ed.gov/assets/ocr/docs/<period>-crdc-data.zip) through the Nebraska cache of lib/crdc_extract.py. See crdc-core.mjs for the publisher rules.
// A cell this backend cannot re-derive is not tallied (the report keeps it UNVERIFIABLE with the manifest reason) unless a specific reason is known (then unverifiableCell).
import fs from 'node:fs';
import path from 'node:path';
import { compareCell, STATUS } from '../compare.mjs';
import { streamServed, fingerprint } from './wave2b-common.mjs';
import { COLLECTIONS, loadSource, RAW_DIR, CACHE_ROOT, PUBLISHER, dropMemo } from './crdc-core.mjs';
import { DISC_ID_RX, deriveDisc, discValue, DISC_LABEL } from './crdc-disc.mjs';
import { LEGACY, deriveLegacy, legacyValue } from './crdc-legacy.mjs';
import { EXT_ID_RX, deriveExt, extValue, extPlan, dropMerged } from './crdc-ext.mjs';

export const SYSTEM = 'ed-crdc';
export const CRDC_ID_RX = /^nea_edu_crdc_/;
const LEGACY_OTHER = new Set(['advanced_math_enrollment', 'harassment_reported_race']);   // legacy 2021-22 state rows: no generator found, reported unreached
const YEAR_OF = (label) => (label === '2023-24' ? 2024 : Number(label));

const TRANSFORM_COUNT = 'sum_over_schools_of_race_sex_cells';
const TRANSFORM_PCT = 'share_pct_num_over_den_same_schools';

/** judge one served cell against the derived aggregate; returns { res, origin, request, why } */
export function judge({ r, derived, kind, decimals, request, extra = {} }) {
  const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals };
  let origin, why = null;
  if (!derived) { origin = { found: false, value: null }; why = 'no_school_cell_in_origin_for_unit'; }
  else if (derived.value === null && derived.hidden) {
    // the rule hides the cell (denominator under 100 / share above 100): if the site serves a number anyway the rule was not applied
    origin = { found: !!served.value || served.suppressed, value: derived.num / derived.den * 100, directlyPublished: false, transform: TRANSFORM_PCT, suppressByRule: served.value === null ? derived.hidden : null };
    if (served.value !== null) { origin = { found: false, value: null }; why = `${derived.hidden}_rule_but_value_served`; }
  } else {
    origin = { found: true, value: kind === 'count' ? derived.value : derived.value, directlyPublished: false, transform: kind === 'count' ? TRANSFORM_COUNT : TRANSFORM_PCT, suppressByRule: null, ...extra };
  }
  const res = compareCell({ served, origin, backend: 'crdc' });
  return { res, origin, why, served };
}

const emptyG = () => ({ cells: 0, MATCH: 0, TRANSFORM_EXPLAINED: 0, MISMATCH: 0, SUPPRESSED_BY_POLICY: 0, NULL_CONFIRMED: 0, UNVERIFIABLE: 0, unreached: 0, reasons: {} });
/** why a served cell of a series the backend has no rule for stays unverified */
export function unreachedReason(id, year, hasCache) {
  if (!COLLECTIONS[YEAR_OF(year)] || LEGACY_OTHER.has(id)) return 'legacy_fold_series_no_generator_found';
  if (!hasCache) return 'raw_cache_not_built_for_collection';
  return 'series_not_re_derived_by_this_backend';
}

export async function run(ctx) {
  const { manifest, levels, years, only, rec, log, outDir } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => (CRDC_ID_RX.test(id) || Object.hasOwn(LEGACY, id) || LEGACY_OTHER.has(id)) && manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('crdc: no series in scope'); return; }
  const byYear = new Map();
  for await (const r of streamServed({ want: (id) => ids.has(id), levels })) {
    if (years && !years.includes(r.year)) continue;
    (byYear.get(r.year) ?? byYear.set(r.year, []).get(r.year)).push(r);
  }
  const seriesLevels = new Map();
  for (const rs of byYear.values()) for (const r of rs) (seriesLevels.get(r.id) ?? seriesLevels.set(r.id, new Set()).get(r.id)).add(r.level);
  const prov = { zips: new Map(), notDerivable: {} };
  const groups = new Map();   // `${id}|${year}|${level}` -> counters
  const G = (r) => { const k = `${r.id}|${r.year}|${r.level}`; let g = groups.get(k); if (!g) { g = emptyG(); groups.set(k, g); } g.cells++; return g; };
  let n = 0;
  for (const year of [...byYear.keys()].sort()) {
    const y = YEAR_OF(year); const col = COLLECTIONS[y];
    const rows = byYear.get(year);
    let src = null;
    if (col) { try { src = loadSource(y); } catch { /* cache of this collection not built */ } }
    if (!src) { for (const r of rows) { const g = G(r); g.unreached++; const k = unreachedReason(r.id, year, false); g.reasons[k] = (g.reasons[k] || 0) + 1; } log(`crdc ${year}: no raw cache, ${rows.length} cells left unreached`); continue; }
    const zfile = path.join(CACHE_ROOT, col.zip), fp = fingerprint(zfile);
    if (fp.sha256 !== src.zip_sha256 || fp.size !== src.zip_size) throw new Error(`crdc raw cache of ${year} does not belong to ${zfile}`);
    prov.zips.set(zfile, { name: path.basename(zfile), ...fp, period: col.period, members: src.members.length });
    const memoD = new Map(), altMemo = new Map(), servedKeys = new Map(), derivedIds = new Map();
    const derive = (id) => {
      if (Object.hasOwn(LEGACY, id)) { if (!memoD.has(id)) { const r = deriveLegacy(id, y); memoD.set(id, r ? { agg: r.agg } : { agg: null, why: 'columns_not_in_collection' }); } return { fam: 'legacy', mid: id, d: memoD.get(id) }; }
      if (DISC_ID_RX.test(id)) { const m = DISC_ID_RX.exec(id)[1]; if (!memoD.has(m)) memoD.set(m, deriveDisc(y, m)); return { fam: 'disc', mid: m, d: memoD.get(m) }; }
      if (EXT_ID_RX.test(id)) { const plan = extPlan(id); if (!plan) return null; if (!memoD.has(plan.mid)) memoD.set(plan.mid, deriveExt(y, plan)); return { fam: 'ext', mid: plan.mid, plan, d: memoD.get(plan.mid) }; }
      return null;
    };
    for (const r of rows) {
      const g = G(r);
      const decimals = manifest[r.id].decimals;
      const sv = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals, gid: r.gid, race: r.race };
      if (r.id === 'nea_edu_crdc_chronic_absent_count' || r.id === 'nea_edu_crdc_chronic_absent_pct') {
        if (y === 2022) {   // the 2021-22 CRDC zip carries no chronic-absenteeism file: the project read it from the Urban Institute mirror, which is not the origin
          rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: sv, reason: 'origin_not_published' }); g.UNVERIFIABLE++; g.reasons.chronic_absenteeism_2021_22_not_in_original_zip_project_used_urban_mirror = (g.reasons.chronic_absenteeism_2021_22_not_in_original_zip_project_used_urban_mirror || 0) + 1; continue;
        }
      }
      const dv = derive(r.id);
      if (dv && dv.d.agg) { (servedKeys.get(r.id) ?? servedKeys.set(r.id, new Set()).get(r.id)).add(`${r.level}|${r.gid}|${r.race}`); derivedIds.set(r.id, dv); }
      if (!dv) { g.unreached++; const k = unreachedReason(r.id, year, true); g.reasons[k] = (g.reasons[k] || 0) + 1; continue; }
      const kind = dv.fam === 'legacy' ? 'pct' : dv.fam === 'disc' ? (r.id.endsWith('_count') ? 'count' : 'pct') : (dv.plan.kind === 'cnt' ? 'count' : 'pct');
      if (!dv.d.agg) { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: sv, reason: 'no_origin_rule_for_cell' }); g.UNVERIFIABLE++; g.reasons[dv.d.why] = (g.reasons[dv.d.why] || 0) + 1; prov.notDerivable[`${r.id}|${year}`] = dv.d.why; continue; }
      const a = dv.d.agg.get(`${r.level}|${r.gid}|${r.race}`);
      const derived = dv.fam === 'legacy' ? legacyValue(a) : dv.fam === 'disc' ? discValue(a, kind) : extValue(a, dv.plan, kind);
      const request = `CRDC ${col.period} ${dv.fam === 'disc' ? DISC_LABEL[dv.mid] : dv.fam === 'legacy' ? dv.mid : dv.plan.label} ${kind} race=${r.race} ${r.level}=${r.gid}`;
      const j = judge({ r, derived, kind, decimals, request });
      if (j.res.status === STATUS.MISMATCH && dv.fam === 'disc') {   // root-cause probe: would the served number be reproduced if the non-binary (X) cells were left out?
        const ak = `${y}|${dv.mid}`; if (!altMemo.has(ak)) altMemo.set(ak, deriveDisc(y, dv.mid, { sexes: ['M', 'F'] }));
        const alt = altMemo.get(ak).agg && discValue(altMemo.get(ak).agg.get(`${r.level}|${r.gid}|${r.race}`), kind);
        if (alt && alt.value !== null && sv.value !== null && Math.abs(alt.value - sv.value) <= 0.5 * 10 ** -Math.max(decimals ?? 0, 2) + 1e-9) j.why = 'served_excludes_non_binary_X_cells_of_the_origin';
      }
      rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: sv, res: j.res, origin: j.origin, request, diag: j.res.status === STATUS.MISMATCH ? { root_cause: j.why || j.res.sub, severity: null, note: derived ? `num=${derived.num} den=${derived.den}` : '' } : null });
      g[j.res.status]++;
      if (++n % 100000 === 0) log(`crdc ${n} cells`);
    }
    // completeness probe: visible origin cells (a value, not hidden by the denominator rule) of a served series that the site has no row for. A series with no served row at all in this
    // collection is probed too (at the levels it serves in other years), so a whole missing year shows up.
    for (const id of ids) {
      if (derivedIds.has(id) || !seriesLevels.has(id) || id.startsWith('nea_edu_crdc_chronic_absent') && y === 2022) continue;
      if ((Object.hasOwn(LEGACY, id) || LEGACY_OTHER.has(id)) !== !/^\d{4}$/.test(year)) continue;   // legacy ids carry the label 2023-24, the others a four-digit end year
      const dv = derive(id); if (dv && dv.d.agg) { derivedIds.set(id, dv); servedKeys.set(id, new Set()); }
    }
    for (const [id, dv] of derivedIds) {
      const skeys = servedKeys.get(id); const kind = dv.fam === 'legacy' ? 'pct' : dv.fam === 'disc' ? (id.endsWith('_count') ? 'count' : 'pct') : (dv.plan.kind === 'cnt' ? 'count' : 'pct');
      for (const [k, a] of dv.d.agg) {
        const lv = k.slice(0, k.indexOf('|')); if (levels && !levels.includes(lv)) continue;
        if (skeys.has(k) || !seriesLevels.get(id).has(lv)) continue;
        if (dv.fam === 'legacy' && (y !== 2024 || k.endsWith('|all'))) continue;   // the legacy ids are served for 2023-24 only and without a total row
        const v = dv.fam === 'legacy' ? legacyValue(a) : dv.fam === 'disc' ? discValue(a, kind) : extValue(a, dv.plan, kind);
        if (!v || v.value === null) continue;
        const gk = `${id}|${year}|${lv}`; const g = groups.get(gk) ?? groups.set(gk, emptyG()).get(gk); g.originNotServed = (g.originNotServed || 0) + 1;
      }
    }
    dropMemo(); dropMerged();
    log(`crdc ${year} done`);
  }
  ctx.crdcProvenance = { zips: [...prov.zips.values()], cache_dir: RAW_DIR, publisher: PUBLISHER };
  if (outDir) {
    const head = 'series_id,year,level,cells,verified,match,transform_explained,mismatch,suppressed_by_policy,null_confirmed,unverifiable,unreached,origin_cells_without_served_row,reasons';
    const lines = [...groups.keys()].sort().map((k) => { const [id, yr, lv] = k.split('|'); const g = groups.get(k); return [id, yr, lv, g.cells, g.MATCH + g.TRANSFORM_EXPLAINED, g.MATCH, g.TRANSFORM_EXPLAINED, g.MISMATCH, g.SUPPRESSED_BY_POLICY, g.NULL_CONFIRMED, g.UNVERIFIABLE, g.unreached, g.originNotServed || 0, Object.entries(g.reasons).sort().map(([a, b]) => `${a}:${b}`).join(';')].join(','); });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'wave2b-crdc-groups.csv'), [head, ...lines].join('\n') + '\n');
    fs.writeFileSync(path.join(outDir, 'wave2b-crdc-provenance.json'), JSON.stringify({ zips: ctx.crdcProvenance.zips.sort((a, b) => a.name.localeCompare(b.name)), notDerivable: prov.notDerivable }, null, 1) + '\n');
  }
  rec.noteOrigin(SYSTEM, 'CRDC national school-level public-use files', 'CRDC 2011-12 ... 2023-24', null, 'file');
  log(`crdc: ${n} cells re-derived`);
}
