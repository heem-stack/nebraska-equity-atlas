// source-verify / lib / backends / cdc2-soda-disability.mjs   (Wave 3B)
// CDC Disability and Health Data System (DHDS, data.cdc.gov k62p-6esq, BRFSS based, Nebraska state) and Vision and Eye Health Surveillance System (VEHSS, qeru-k2y2, modeled
// estimates, state and county). Generators: scripts/data-pull/disability/dhds_pull.py and vehss_pull.py (their id construction, race maps, basis rule and arithmetic are ported).
//   DHDS  dd.dhds.prev.*   disability prevalence: all adults / race / age / sex / veteran strata (age-adjusted except the age strata, crude)
//         dd.dhds.health.* health, access and risk indicators of adults WITH and WITHOUT a disability, all adults and four race groups; one basis per id (age-adjusted preferred)
//   VEHSS dd.vehss.<response>.<crude|ageadj>   best-corrected or presenting vision loss, state + 93 counties, year 2024
// The served margin is half the published 95% interval (DHDS) or that half-width x 1.645 / 1.96 (VEHSS, the 90% level). A percent of exactly 0 with a margin over 9 points is served
// hidden (data-standard rule zeroPctHighMoe), reproduced as suppressByRule.
import { geoRefs } from './cdc-core.mjs';
import { sodaFamily, fnum, halfWidth, rnd, SCALE_95_TO_90, slugify, zeroPctRule, idxPut, entryKey } from './cdc2-soda-core.mjs';

export const DHDS_DS = 'k62p-6esq';
export const VEHSS_DS = 'qeru-k2y2';
const DHDS_RACE = { 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', Hispanic: 'hispanic', 'Asian, non-Hispanic': 'asian', 'American Indian or Alaska Native, non-Hispanic': 'aian', 'Native Hawaiian or Other Pacific Islander, non-Hispanic': 'nhpi', 'Other / Multirace, non-Hispanic': 'other' };
const TYPE = { 'Any Disability': 'any', 'Mobility Disability': 'mobility', 'Vision Disability': 'vision', 'Cognitive Disability': 'cognitive', 'Hearing Disability': 'hearing', 'Self-care Disability': 'selfcare', 'Independent Living Disability': 'indepliving' };
const AGE_G = { '18-44': 'age_18_44', '45-64': 'age_45_64', '65+': 'age_65plus' };
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

export const isDhdsId = (id) => /^dd\.dhds\./.test(id);
export const isVehssId = (id) => /^dd\.vehss\./.test(id);

/** one DHDS raw record -> { value, moe, ci } with the generator's base_row arithmetic */
function dhdsCell(r) {
  const v = fnum(r.data_value); const lo = fnum(r.low_confidence_limit); const hi = fnum(r.high_confidence_limit);
  if (v === null) return { value: null, moe: null };
  return { value: v, moe: halfWidth(lo, hi, 2), ci: lo !== null && hi !== null };
}

/** index of the DHDS series from the live rows (ports dhds_pull.main) */
export function buildDhdsIndex(raw) {
  const idx = new Map(); const rows = raw.get('dhds') ?? [];
  const put = (iid, year, race, r, basis) => { const c = dhdsCell(r); return { iid, key: entryKey('state', '31', year, race), e: { level: 'state', value: c.value, moe: c.moe, ci: c.ci, suppressByRule: c.value === null ? null : zeroPctRule(c.value, c.moe), request: `data.cdc.gov/resource/${DHDS_DS}.json locationabbr=NE year=${year} indicator=${r.indicator} response=${r.response} ${r.stratification1 ?? ''}${r.stratification2 ? ' / ' + r.stratification2 : ''} ${r.data_value_type ?? ''}`, basis } }; };
  // ---- prevalence block
  for (const r of rows) {
    if (r.category !== 'Disability Estimates') continue;
    const ind = r.indicator ?? ''; const resp = r.response ?? ''; const s1 = r.stratification1 ?? ''; const sc1 = r.stratificationcategory1 ?? '';
    if (sc1 === 'Disability Status' && s1 !== 'Any Disability') continue;
    let t = own(TYPE, s1) || own(TYPE, resp); if (!t) continue;
    let iid; let race = 'all';
    if (sc1 === 'Overall') { t = own(TYPE, resp); if (!t) continue; iid = `dd.dhds.prev.${t}`; }
    else if (ind.endsWith('by race/ethnicity')) { race = own(DHDS_RACE, resp); if (!race) continue; iid = `dd.dhds.prev.${t}`; }
    else if (ind.endsWith('by age group')) { const g = own(AGE_G, resp); if (!g) continue; iid = `dd.dhds.prev.${t}.${g}`; }
    else if (ind.endsWith('by sex')) iid = `dd.dhds.prev.${t}.sex_${resp.toLowerCase()}`;
    else if (ind.endsWith('by veteran status')) iid = `dd.dhds.prev.${t}.${resp === 'Veteran' ? 'veteran' : 'non_veteran'}`;
    else continue;
    const p = put(iid, Number(r.year), race, r); idxPut(idx, iid, p.key, p.e);   // first record of a key wins (the generator keeps the first)
  }
  // ---- health block: one basis per id (age-adjusted preferred), then first record of a key wins
  const cand = []; const bases = new Map();
  for (const r of rows) {
    if (r.category === 'Disability Estimates' || r.stratificationcategory1 !== 'Disability Status') continue;
    const s2c = r.stratificationcategory2; if (!(s2c === undefined || s2c === null || s2c === 'Race/Ethnicity')) continue;
    const ind = r.indicator ?? ''; const resp = r.response ?? ''; if (resp === 'No') continue;
    const grp = r.stratification1 === 'Any Disability' ? 'with' : 'without';
    let race = 'all';
    if (s2c === 'Race/Ethnicity') { race = own(DHDS_RACE, r.stratification2); if (!race) continue; }
    const phrase = ind.replace(/\s+among .*$/, '').trim();
    const key = slugify(phrase, 40) + (resp === 'Yes' ? '' : '.' + slugify(resp, 20));
    const iid = `dd.dhds.health.${key}.${grp}_disability`;
    const basis = String(r.data_value_type ?? '').startsWith('Age') ? 'age-adjusted' : 'crude';
    (bases.get(iid) ?? bases.set(iid, new Set()).get(iid)).add(basis);
    cand.push({ iid, race, r, basis });
  }
  for (const c of cand) {
    if ((bases.get(c.iid)?.size ?? 1) > 1 && c.basis !== 'age-adjusted') continue;
    const p = put(c.iid, Number(c.r.year), c.race, c.r); idxPut(idx, c.iid, p.key, p.e);
  }
  return idx;
}

const dhdsRequests = [{ key: 'dhds', dataset: DHDS_DS, where: "locationabbr='NE'", levels: ['state'], label: 'DHDS (k62p-6esq) Nebraska' }];
export const DHDS_FAMILY = sodaFamily({ name: 'dhds', claims: isDhdsId, requests: dhdsRequests, build: buildDhdsIndex });

// ---------------------------------------------------------------- VEHSS
const VRESP = { 'Any vision loss': 'any_vision_loss', 'Visual impairment': 'visual_impairment', 'US-defined blindness': 'blindness', 'Presenting with any vision loss': 'presenting_any_vision_loss' };
const VRACE = { 'All races': 'all', 'Black, non-Hispanic': 'black', 'Hispanic, any race': 'hispanic', 'White, non-Hispanic': 'white', Other: 'other' };
const VDT = { 'Crude Prevalence': 'crude', 'Adjusted Prevalence': 'ageadj' };
const VEHSS_WHERE = "topic='Visual Function' AND riskfactor='All persons' AND age='All ages' AND sex='Both sexes' AND data_value_type in ('Crude Prevalence','Adjusted Prevalence')";

export function buildVehssIndex(raw) {
  const idx = new Map(); const counties = geoRefs().counties; const skipped = {};
  for (const key of ['vehss|state', 'vehss|all']) {   // state rows first (the generator lists state + data)
    for (const r of raw.get(key) ?? []) {
      const resp = own(VRESP, r.response); const race = own(VRACE, r.raceethnicity); const dt = own(VDT, r.data_value_type);
      if (!(resp && race && dt)) continue;
      const lvl = String(r.geographiclevel ?? '').toLowerCase();
      const gid = lvl === 'state' ? '31' : r.locationid;
      if (lvl === 'county' && !counties.has(gid)) { skipped.county_not_in_crosswalk = (skipped.county_not_in_crosswalk || 0) + 1; continue; }
      if (lvl !== 'state' && lvl !== 'county') continue;
      const iid = `dd.vehss.${resp}.${dt}`; const year = Number(r.yearstart);
      const v = r.data_value; const lo = fnum(r.low_confidence_limit); const hi = fnum(r.high_confidence_limit);
      const value = v === undefined || v === null || v === '' ? null : Number(v);
      const moe = value === null ? null : (lo !== null && hi !== null ? rnd(((hi - lo) / 2) * SCALE_95_TO_90, 3) : null);
      idxPut(idx, iid, entryKey(lvl, gid, year, race), { level: lvl, value, moe, ci: moe !== null, suppressByRule: value === null ? null : zeroPctRule(value, moe), request: `data.cdc.gov/resource/${VEHSS_DS}.json ${lvl} ${gid} yearstart=${year} response=${r.response} raceethnicity=${r.raceethnicity} ${r.data_value_type}` });
    }
  }
  idx.skipped = skipped;
  return idx;
}
const vehssRequests = [
  { key: 'vehss|state', dataset: VEHSS_DS, where: `locationabbr='NE' AND geographiclevel='State' AND ${VEHSS_WHERE}`, levels: ['state'], label: 'VEHSS state' },
  { key: 'vehss|all', dataset: VEHSS_DS, where: `stateabbr='NE' AND ${VEHSS_WHERE}`, levels: ['state', 'county'], label: 'VEHSS state + county' },
];
export const VEHSS_FAMILY = sodaFamily({ name: 'vehss', claims: isVehssId, requests: vehssRequests, build: buildVehssIndex });

// ---------------------------------------------------------------- recipes
const R = (e) => ({ decimals: Number.isInteger(e?.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' });
export function disabilityRecipe(id, e) {
  if (isDhdsId(id)) {
    return {
      source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/k62p-6esq.json', dataset: 'CDC Disability and Health Data System (DHDS), BRFSS, Nebraska' },
      request: { template: "https://data.cdc.gov/resource/k62p-6esq.json?$where=locationabbr='NE'&$order=:id&$limit=50000&$offset={page}", note: 'SODA is keyless; one request returns every Nebraska indicator and stratum' },
      vintage: { rule: 'served year = the BRFSS data year of the record (2016-2022)' },
      geography: { levels: ['state'], note: 'the source publishes no sub-state geography' },
      selection: { id_rule: /^dd\.dhds\.prev\./.test(id) ? 'dd.dhds.prev.<type>[.<stratum>]: category Disability Estimates, indicator by race/ethnicity, age group, sex or veteran status' : 'dd.dhds.health.<slug(indicator before " among ", 40)>[.<slug(response, 20)>].<with|without>_disability: stratification1 = Any Disability or No Disability, response Yes unless the id names another response', race: 'seven non-Hispanic / Hispanic groups published by the source; Other / Multirace = other', basis: 'age-adjusted where both bases exist, crude otherwise' },
      transform: { id: 'published_value', formula: 'data_value as published; a percent of exactly 0 with a margin above 9 points is hidden (data standard zeroPctHighMoe)' },
      rounding: R(e),
      precision: { basis: 'published_confidence_interval', fields: ['moe'], note: 'moe = half the published 95% interval, rounded to 2 decimals' },
      generator: ['scripts/data-pull/disability/dhds_pull.py'],
    };
  }
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/qeru-k2y2.json', dataset: 'CDC Vision and Eye Health Surveillance System (VEHSS) modeled estimates' },
    request: { template: `https://data.cdc.gov/resource/qeru-k2y2.json?$where={stateabbr|locationabbr}='NE' AND ${VEHSS_WHERE}&$order=:id&$limit=50000&$offset={page}`, note: 'SODA is keyless; two requests (the state rows and the state + county rows)' },
    vintage: { rule: 'served year = yearstart of the record (2024 is the only Nebraska year)' },
    geography: { levels: ['state', 'county'] },
    selection: { response: 'Any vision loss, Visual impairment, US-defined blindness, Presenting with any vision loss by series', data_value_type: /crude$/.test(id) ? 'Crude Prevalence' : 'Adjusted Prevalence', raceethnicity: 'All races, Black non-Hispanic, Hispanic any race, White non-Hispanic, Other' },
    transform: { id: 'published_value', formula: 'data_value as published; a percent of exactly 0 with a margin above 9 points is hidden' },
    rounding: R(e),
    precision: { basis: 'published_confidence_interval', fields: ['moe'], note: 'moe = (high - low) / 2 x 1.645 / 1.96, rounded to 3 decimals (the 90% level)' },
    generator: ['scripts/data-pull/disability/vehss_pull.py'],
  };
}
export const DISABILITY_FAMILIES = [DHDS_FAMILY, VEHSS_FAMILY];
