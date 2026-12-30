// source-verify / lib / backends / cdc-air.mjs   (Wave 2A)
// CDC National Environmental Public Health Tracking Network, modeled daily PM2.5 and ozone (EPA downscaler), data.cdc.gov Socrata. Generator:
// scripts/data-pull/environment/pull_cdc_air.py (county datasets 53mz-4zqd / 3vxk-q2jk, tract datasets by five-year range, state 31).
// The generator lets the API aggregate (avg, count, sum(case(...))). This check asks the API for DIFFERENT aggregates of the same daily rows, so the
// derivation is not the generator's own expression: mean = sum(value) / count(value), days above the standard = count of the rows whose value exceeds it
// (a separate filtered query; a county-year with data and no exceedance has no row there and is 0). The served value is the mean rounded to 4 decimals and
// the integer day count; the number of days with data is the served denominator. No margin is published ("modeled"), none is served.
import { sodaAll } from './cdc-core.mjs';

const COUNTY = { pm: '53mz-4zqd', o3: '3vxk-q2jk' };
const TRACT = {
  pm: [[2001, 2005, 'v5qq-ktfc'], [2006, 2010, 'ujra-cbx5'], [2011, 2015, 'qjxm-7fny'], [2016, 2020, '96sd-hxdt'], [2021, 2022, 'vpk8-vfhm']],
  o3: [[2001, 2005, 'v76h-zdce'], [2006, 2010, 'xm94-zmtx'], [2011, 2015, '847z-pxin'], [2016, 2020, 'hf2a-3ebq'], [2021, 2022, 'b72x-p96c']],
};
const THRESHOLD = { pm: 35.0, o3: 70.0 };
const SERIES = { pm: { mean: 'nea_env_pm25_annual_mean', days: 'nea_env_pm25_days_over_35' }, o3: { mean: 'nea_env_ozone_annual_mean', days: 'nea_env_ozone_days_over_70' } };
export const AIR_IDS = ['nea_env_pm25_annual_mean', 'nea_env_pm25_days_over_35', 'nea_env_ozone_annual_mean', 'nea_env_ozone_days_over_70'];
export const isAirId = (id) => AIR_IDS.includes(id);
const colOf = (pol, level) => (level === 'county' ? (pol === 'pm' ? 'pm25_pop_pred' : 'o3_pop_pred') : (pol === 'pm' ? 'ds_pm_pred' : 'ds_o3_pred'));

export function airPlan(levels) {
  const plan = [];
  for (const pol of ['pm', 'o3']) {
    if (levels.includes('county')) for (const q of ['agg', 'over']) plan.push({ key: `air|county|${pol}|${q}`, dataset: COUNTY[pol], level: 'county', pol, q, kind: 'air' });
    if (levels.includes('tract')) for (const [y0, y1, ds] of TRACT[pol]) for (const q of ['agg', 'over']) plan.push({ key: `air|tract|${pol}|${y0}-${y1}|${q}`, dataset: ds, level: 'tract', pol, q, kind: 'air', range: [y0, y1] });
  }
  return plan;
}

export function fetchAirItem(item, rec) {
  const col = colOf(item.pol, item.level); const geo = item.level === 'county' ? 'countyfips' : 'ctfips';
  const base = { dataset: item.dataset, order: `year,${geo}`, vintage: `air-${item.dataset}`, rec, label: `EPHT air ${item.level} ${item.pol} ${item.q}` };
  if (item.q === 'agg') return sodaAll({ ...base, select: `year,${geo},sum(${col}) as s,count(${col}) as n`, where: "statefips='31'", extra: { $group: `year,${geo}` } });
  return sodaAll({ ...base, select: `year,${geo},count(${col}) as d`, where: `statefips='31' AND ${col}>${THRESHOLD[item.pol]}`, extra: { $group: `year,${geo}` } });
}

/** index: Map(series -> Map(`${level}|${gid}|${year}` -> entry)). refs: { counties: Set, tracts: Set } from the crosswalk (the generator keeps ids that exist there) */
export function buildAirIndex(raw, refs) {
  const idx = new Map();
  const put = (series, level, gid, year, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); m.set(`${level}|${gid}|${year}`, { level, ...e }); };
  for (const pol of ['pm', 'o3']) {
    for (const level of ['county', 'tract']) {
      const aggKeys = level === 'county' ? [`air|county|${pol}|agg`] : TRACT[pol].map(([a, b]) => `air|tract|${pol}|${a}-${b}|agg`);
      for (const k of aggKeys) {
        const over = new Map();
        for (const r of raw.get(k.replace(/\|agg$/, '|over')) ?? []) over.set(`${r.year}|${level === 'county' ? r.countyfips : r.ctfips}`, Number(r.d));
        for (const r of raw.get(k) ?? []) {
          const gid = level === 'county' ? '31' + String(r.countyfips).padStart(3, '0') : r.ctfips;
          if (!(level === 'county' ? refs.counties : refs.tracts).has(gid)) continue;
          const y = Number(r.year); const n = Number(r.n); if (!(n > 0)) continue;
          const days = over.get(`${r.year}|${level === 'county' ? r.countyfips : r.ctfips}`) ?? 0;
          const request = `data.cdc.gov/resource/${level === 'county' ? COUNTY[pol] : (TRACT[pol].find(([a, b]) => y >= a && y <= b)?.[2])}.json sum/count and count(value>${THRESHOLD[pol]}) by year, ${level === 'county' ? 'countyfips' : 'ctfips'}`;
          put(SERIES[pol].mean, level, gid, y, { value: Number(r.s) / n, n, request });
          put(SERIES[pol].days, level, gid, y, { value: days, n, request });
        }
      }
    }
  }
  return idx;
}

export function airLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'county' && level !== 'tract') return null;
    const need = [...status.keys()].filter((k) => k.startsWith(`air|${level}|`) && k.includes(id.includes('pm25') ? '|pm|' : '|o3|'));
    if (!need.length) return { unverifiable: 'not_run_in_scope' };
    const bad = need.map((k) => status.get(k)).filter((s) => s !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year}: no daily rows in the origin dataset`, diag: 'value_without_origin_row' };
    e.seen = true;
    const days = /days_over/.test(id);
    return { found: true, value: e.value, moe: null, transform: days ? 'count_of_days_above_standard' : 'mean_of_daily_values', directlyPublished: false, request: `${e.request} ${level === 'county' ? 'countyfips' : 'ctfips'}=${row.gid} year=${year}`, note: `days with data ${e.n}` };
  };
}
