// source-verify / lib / backends / cdc-cvd.mjs   (Wave 2A)
// CDC Heart Disease / Stroke Mortality (35+) by state and county, by sex and race / ethnicity (data.cdc.gov Socrata, NVSS; Interactive Atlas of Heart Disease and Stroke).
// Generator: scripts/data-pull/health_social_infra/pull_cvd_mortality.py. Datasets (Nebraska rows, locationabbr = 'NE'): heart 48mw-5apu (2014-2016), jiwm-ppbh (2018-2020),
// 55yu-xksw (2019-2021), mri7-5jtw (2022-2024); stroke kgsi-35re (2014-2016), y5ii-knwc (2022-2024). The served year is the period label of the dataset.
// Overall-sex rows keep the registered id, Male and Female are separate ids (_male / _female). A missing data_value is served null (low_n when the footnote says insufficient data).
// Rows the generator skipped because a legacy file already held them are also served from that legacy file, so the index covers every dataset row (state and county).
import { sodaAll } from './cdc-core.mjs';

const DS = [['heart', '48mw-5apu', '2014-2016'], ['heart', 'jiwm-ppbh', '2018-2020'], ['heart', '55yu-xksw', '2019-2021'], ['heart', 'mri7-5jtw', '2022-2024'], ['stroke', 'kgsi-35re', '2014-2016'], ['stroke', 'y5ii-knwc', '2022-2024']];
const BASE = { heart: 'health.heart_disease_mortality', stroke: 'health.stroke_mortality' };
const RACE = { Overall: 'all', White: 'white', Black: 'black', Hispanic: 'hispanic', 'American Indian or Alaska Native': 'aian', 'American Indian and Alaskan Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', 'More than one race': 'multiracial' };
const SEX = { Overall: '', Male: '_male', Female: '_female' };
export const CVD_ID_RX = /^health\.(heart_disease|stroke)_mortality(_male|_female)?$/;
export const isCvdId = (id) => CVD_ID_RX.test(id);

export const cvdPlan = (levels) => (levels.includes('state') || levels.includes('county') ? DS.map(([kind, ds, period]) => ({ key: `cvd|${ds}`, dataset: ds, kind, period, level: 'any' })) : []);
export const fetchCvdItem = (item, rec) => sodaAll({ dataset: item.dataset, where: "locationabbr='NE'", order: ':id', vintage: `cvd-${item.dataset}`, rec, label: `NCHS ${item.kind} mortality ${item.period}` });

/** index: Map(series -> Map(`${level}|${gid}|${period}|${race}` -> entry)) */
export function buildCvdIndex(raw, counties = new Set()) {
  const idx = new Map(); const skipped = {};
  for (const [kind, ds, period] of DS) for (const x of raw.get(`cvd|${ds}`) ?? []) {
    const rc = x.stratification2; const sx = x.stratification1;
    if (!Object.hasOwn(RACE, rc)) { skipped.race = (skipped.race || 0) + 1; continue; }
    if (!Object.hasOwn(SEX, sx)) { skipped.sex = (skipped.sex || 0) + 1; continue; }
    const level = x.geographiclevel === 'State' ? 'state' : 'county'; const gid = level === 'state' ? '31' : x.locationid;
    if (level === 'county' && counties.size && !counties.has(gid)) { skipped.county_not_in_crosswalk = (skipped.county_not_in_crosswalk || 0) + 1; continue; }
    const series = BASE[kind] + SEX[sx]; const m = idx.get(series) ?? idx.set(series, new Map()).get(series);
    const v = x.data_value; const blank = v === undefined || v === null || v === '';
    m.set(`${level}|${gid}|${period}|${RACE[rc]}`, { level, value: blank ? null : Number(v), dataset: ds, request: `data.cdc.gov/resource/${ds}.json locationid=${x.locationid ?? ''} ${sx} ${rc} (${period})` });
  }
  idx.skipped = skipped;
  return idx;
}

export function cvdLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'state' && level !== 'county') return null;
    const bad = [...status.entries()].filter(([k]) => k.startsWith('cvd|')).map(([, s]) => s).filter((s) => s !== 'ok');
    if (!status.size) return { unverifiable: 'not_run_in_scope' };
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}|${row.race}`);
    if (!e) return bad.length ? { unverifiable: 'origin_not_published' } : { found: false, value: null, request: `${id} ${level} ${row.gid} ${year} ${row.race}: no record in the six NCHS datasets`, diag: 'value_without_origin_row' };
    e.seen = true;
    return { found: e.value !== null, value: e.value, moe: null, request: e.request, note: `dataset ${e.dataset}` };
  };
}
