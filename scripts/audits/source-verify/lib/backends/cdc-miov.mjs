// source-verify / lib / backends / cdc-miov.mjs   (Wave 2A)
// CDC NCIPC Mapping Injury, Overdose, and Violence (MIOV), data.cdc.gov Socrata: fpsi-y8tj (state), psx4-wq38 (county of residence), 4day-mt2f (aggregations of
// contiguous census tracts). Generator: scripts/data-pull/vital_deaths/pull_miov.py. Calendar-year periods only (TTM rows are not loaded). Per intent and level:
//   nea_vital_miov_<slug>_death_rate        crude rate per 100,000 rounded to 1 decimal; a rate at or below -999 is "unstable", served null (unstable_rate)
//   nea_vital_miov_<slug>_deaths            the count (state, county); a count_sup of '1-9' is suppressed (low_n), served null
//   nea_vital_miov_<slug>_tract_group_death_rate   the aggregation's rate attached to each member tract of the group (member tracts from the `name` field)
// The origin's Bayesian credible interval (rate_m_ci, only for 1-9 death cells) is parsed and listed; the site does not serve it.
import { sodaAll } from './cdc-core.mjs';

const INTENT = { All_Suicide: 'suicide', FA_Suicide: 'firearm_suicide', All_Homicide: 'homicide', FA_Homicide: 'firearm_homicide', FA_Deaths: 'firearm', Drug_OD: 'drug_overdose' };
export const MIOV_ID_RX = /^nea_vital_miov_(suicide|firearm_suicide|homicide|firearm_homicide|firearm|drug_overdose)(_tract_group)?_(death_rate|deaths)$/;
export const isMiovId = (id) => MIOV_ID_RX.test(id) && !/_tract_group_deaths$/.test(id);
const DS = { state: ['fpsi-y8tj', "geoid='31'"], county: ['psx4-wq38', "st_geoid='31'"], tract: ['4day-mt2f', "st_geoid='31'"] };

export const miovPlan = (levels) => Object.entries(DS).filter(([lv]) => levels.includes(lv)).map(([level, [dataset, where]]) => ({ key: `miov|${level}`, level, dataset, where, kind: 'miov' }));
export const fetchMiovItem = (item, rec) => sodaAll({ dataset: item.dataset, where: item.where, order: ':id', vintage: `miov-${item.dataset}`, rec, label: `MIOV ${item.level}` });

const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (['', 'NA', 'N/A', 'null', 'None', '.', '-', '*', '**', 'Suppressed', 'Unreliable'].includes(s)) return null; const f = Number(s.replace(/,/g, '')); return Number.isNaN(f) || f <= -999 ? null : f; };
export const parseCi = (s) => { const m = /^\s*(-?[\d.]+)\s*-\s*(-?[\d.]+)\s*$/.exec(s || ''); return m ? [Number(m[1]), Number(m[2])] : [null, null]; };

/** index: Map(series -> Map(`${level}|${gid}|${year}` -> entry)). refs: { counties: Set, tracts: Set } */
export function buildMiovIndex(raw, refs) {
  const idx = new Map(); const skipped = {};
  const put = (series, level, gid, year, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); const k = `${level}|${gid}|${year}`; if (!m.has(k)) m.set(k, { level, ...e }); };
  const one = (x, level, gid, ds, group) => {
    const slug = INTENT[x.intent]; if (!slug) { skipped.intent = (skipped.intent || 0) + 1; return; }
    const year = Number(x.period); const cs = String(x.count_sup ?? '').trim();
    const unstable = x.rate !== undefined && x.rate !== null && Number(x.rate) <= -999;
    const rate = num(x.rate); const [lo, hi] = parseCi(x.rate_m_ci);
    const request = `data.cdc.gov/resource/${ds}.json intent=${x.intent} period=${x.period}`;
    put(`nea_vital_miov_${slug}${group ? '_tract_group' : ''}_death_rate`, level, gid, year, { value: unstable || rate === null ? null : rate, ciLo: lo, ciHi: hi, modeled: String(x.rate_m ?? '').trim().split('.')[0] === '1', ds, request });
    if (!group && level !== 'tract') put(`nea_vital_miov_${slug}_deaths`, level, gid, year, { value: /^\d+$/.test(cs) ? Number(cs) : null, ds, request });
  };
  for (const x of raw.get('miov|state') ?? []) { if (x.period === 'TTM') continue; one(x, 'state', '31', DS.state[0], false); }
  for (const x of raw.get('miov|county') ?? []) { if (x.period === 'TTM') continue; if (!refs.counties.has(x.geoid)) { skipped.county_not_in_crosswalk = (skipped.county_not_in_crosswalk || 0) + 1; continue; } one(x, 'county', x.geoid, DS.county[0], false); }
  for (const x of raw.get('miov|tract') ?? []) {
    if (x.period === 'TTM') continue;
    for (const t of String(x.name || '').split(',').map((s) => s.trim()).filter(Boolean)) { if (!refs.tracts.has(t)) { skipped.member_tract_not_in_crosswalk = (skipped.member_tract_not_in_crosswalk || 0) + 1; continue; } one(x, 'tract', t, DS.tract[0], true); }
  }
  idx.skipped = skipped;
  return idx;
}

export function miovLookup(idx, status) {
  return (id, level, year, row) => {
    const st = status.get(`miov|${level}`);
    if (st === undefined) return null;
    if (st === 'missing') return { cacheMiss: true };
    if (st === 'blocked') return { unverifiable: 'source_blocked' };
    if (st !== 'ok') return { unverifiable: st === 'nf' ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year}: no record in the MIOV dataset`, diag: 'value_without_origin_row' };
    e.seen = true;
    return { found: e.value !== null, value: e.value, moe: null, request: `${e.request} geoid=${row.gid}`, originCi: e.ciLo !== null, note: e.modeled ? 'modeled (1-9 deaths)' : '' };
  };
}
