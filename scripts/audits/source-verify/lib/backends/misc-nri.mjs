// source-verify / lib / backends / misc-nri.mjs   (Wave 2B: FEMA National Risk Index v1.20, Nebraska counties and census tracts)
// Origin: FEMA's own NRI feature services (the layers behind hazards.fema.gov/nri; same attribute table as the NRI_Table_Counties / NRI_Table_CensusTracts bulk downloads), keyless:
//   https://services.arcgis.com/XG15cJAlne2vxtgt/ArcGIS/rest/services/National_Risk_Index_<Counties|Census_Tracts>/FeatureServer/0/query?where=STATEABBRV='NE'
// Field rules of the NRI data dictionary: composite RISK_SCORE / RISK_RATNG, EAL_VALT / EAL_RATNG (expected annual loss, total), SOVI_SCORE / SOVI_RATNG, RESL_SCORE / RESL_RATNG; per hazard
// <H>_EALT (expected annual loss, total) with rating <H>_EALR and <H>_RISKS (risk index score) with rating <H>_RISKR. A score is a value only when its rating is one of the five risk
// classes (Very Low .. Very High) or, for a loss, 'No Expected Annual Losses' (a real 0); 'Not Applicable', 'No Rating', 'Insufficient Data', 'Data Unavailable' leave a placeholder 0 that is not
// a measurement; a hazard risk score of 0 outside 'No Expected Annual Losses' is the same placeholder.
import crypto from 'node:crypto';
import { cachedGet } from '../cache.mjs';

export const SYSTEM = 'fema-noaa';
export const NRI_ID_RX = /^nea_env_nri_/;
const B = 'https://services.arcgis.com/XG15cJAlne2vxtgt/ArcGIS/rest/services';
const LAYERS = { county: 'National_Risk_Index_Counties', tract: 'National_Risk_Index_Census_Tracts' };
const HAZ = { CWAV: 'cold_wave', DRGT: 'drought', ERQK: 'earthquake', HAIL: 'hail', HWAV: 'heat_wave', ISTM: 'ice_storm', LNDS: 'landslide', LTNG: 'lightning', IFLD: 'riverine_flooding', SWND: 'strong_wind', TRND: 'tornado', WFIR: 'wildfire', WNTW: 'winter_weather' };
const RATING_OK = new Set(['Very Low', 'Relatively Low', 'Relatively Moderate', 'Relatively High', 'Very High']);
const EAL_ZERO = 'No Expected Annual Losses';

/** series id -> { f: value field, rf: rating field, score: boolean } */
export const NRI_FIELDS = (() => {
  const m = { nea_env_nri_risk_score: { f: 'RISK_SCORE', rf: 'RISK_RATNG' }, nea_env_nri_eal_total: { f: 'EAL_VALT', rf: 'EAL_RATNG' }, nea_env_nri_social_vulnerability_score: { f: 'SOVI_SCORE', rf: 'SOVI_RATNG' }, nea_env_nri_community_resilience_score: { f: 'RESL_SCORE', rf: 'RESL_RATNG' } };
  for (const [h, n] of Object.entries(HAZ)) { m[`nea_env_nri_${n}_eal`] = { f: `${h}_EALT`, rf: `${h}_EALR` }; m[`nea_env_nri_${n}_risk`] = { f: `${h}_RISKS`, rf: `${h}_RISKR`, hazScore: true }; }
  return m;
})();
const FIELDS = [...new Set(Object.values(NRI_FIELDS).flatMap((x) => [x.f, x.rf]))];
const KEYF = { county: 'STCOFIPS', tract: 'TRACTFIPS' };

export function makeNri({ rec, log }) {
  const memo = new Map(); const prov = { layers: {} };
  async function level(lv) {
    if (memo.has(lv)) return memo.get(lv);
    const out = []; let status = 'ok';
    for (let off = 0; ; off += 1000) {
      const url = `${B}/${LAYERS[lv]}/FeatureServer/0/query?where=${encodeURIComponent("STATEABBRV='NE'")}&outFields=${[KEYF[lv], ...FIELDS].join(',')}&returnGeometry=false&resultOffset=${off}&resultRecordCount=1000&orderByFields=OBJECTID&f=json`;
      const r = await cachedGet({
        source: 'fema-nri', vintage: lv, url, parse: 'json', gapMs: 600,
        scrub: (b) => { if (!b || !Array.isArray(b.features)) throw new Error('unexpected ArcGIS body'); return { body_sha256: crypto.createHash('sha256').update(JSON.stringify(b.features)).digest('hex'), more: !!b.exceededTransferLimit, rows: b.features.map((f) => f.attributes) }; },
      });
      if (r.status !== 'ok') { status = r.status; break; }
      rec.noteOrigin(SYSTEM, `FEMA NRI ${LAYERS[lv]} feature service`, lv, r.fetched_at, r.from); prov.layers[lv] = { body_sha256: r.body.body_sha256, fetched_at: r.fetched_at };
      out.push(...r.body.rows); if (!r.body.more) break;
    }
    const res = status === 'ok' ? { status, m: new Map(out.map((a) => [lv === 'county' ? a.STCOFIPS : a.TRACTFIPS, a])) } : { status };
    memo.set(lv, res); return res;
  }
  return { level, prov };
}

export async function deriveNriCell({ r, src }) {
  const sp = NRI_FIELDS[r.id]; if (!sp) return { unver: 'no_origin_rule_for_cell' };
  if (r.level !== 'county' && r.level !== 'tract') return { unver: 'no_origin_rule_for_cell' };
  const L = await src.level(r.level);
  if (L.status === 'missing') return { unver: 'cache_miss_offline' };
  if (L.status === 'blocked') return { unver: 'source_blocked' };
  if (L.status !== 'ok') return { unver: 'origin_not_published' };
  const request = `FEMA NRI ${LAYERS[r.level]} (v1.20) ${r.level === 'county' ? 'STCOFIPS' : 'TRACTFIPS'} ${r.gid} field ${sp.f}`;
  const a = L.m.get(r.gid); if (!a) return { origin: { found: false, value: null }, request, why: 'area_not_in_origin' };
  const v = a[sp.f], rt = a[sp.rf];
  if (v === null || v === undefined || (rt !== EAL_ZERO && !RATING_OK.has(rt))) return { origin: { found: false, value: null }, request, why: `origin_rating_${String(rt).toLowerCase().replace(/\s+/g, '_')}` };
  if (sp.hazScore && v === 0 && rt !== EAL_ZERO) return { origin: { found: false, value: null }, request, why: 'origin_zero_risk_score_placeholder' };
  return { origin: { found: true, value: Number(v), directlyPublished: true, transform: null, suppressByRule: null }, request };
}
