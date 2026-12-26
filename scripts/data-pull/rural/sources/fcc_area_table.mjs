#!/usr/bin/env node
/**
 * fcc_area_table.mjs -- FCC Form 477 "Area Table" county broadband AVAILABILITY for Nebraska, Dec 2016 - Jun 2021 (topic-rural-data, source fork).
 * Resolves finding topic-rural-data-src-1 (the National Broadband Map / BDC API is restricted): the FCC open data portal (opendata.fcc.gov,
 * Socrata, license Public Domain U.S. Government) publishes the pre-2022 Area Tables with NO key and NO agreement.
 *
 * What it is: for each county (type='county', id = 5-digit FIPS) x technology group x urban/rural part (urban_rural R/U, 2010 Census SF-1 based)
 * x tribal/non-tribal part x download/upload tier (0.2/0.2, 4/1, 10/1, 25/3, 100/10, 250/25, 1000/100): the POPULATION (Census Bureau population estimates apportioned to blocks; the
 * urban/rural split uses 2010 SF-1) living in census blocks where 0, 1, 2 or 3+ providers REPORT service. We stage tech 'acfow' (all terrestrial fixed: ADSL, cable, fiber,
 * other, fixed wireless; satellite excluded, the FCC's convention for the terrestrial benchmark) at the 25/3 and 100/10 tiers.
 * HONESTY: this is provider-REPORTED AVAILABILITY by census block, not subscription or adoption, it overstates coverage (a block counts as served
 * if any location in it can be served; FCC itself replaced Form 477 with the National Broadband Map in 2022), the population is a Census Bureau population ESTIMATE of the period (Douglas
 * Dec 2018 566,875 vs PEP 566,880; it is NOT the 2010 count: every county differs from SF1 2010), and the source has NO race detail (race_group 'all'). The series ends June 2021 because the successor data are
 * restricted. Pools: the parent's pools (geo_rural_classification.json, county-level pools only) are SUMMED (counts first, then shares).
 *
 * Outputs (written only by this script):
 *   public/data/geo_indicators_rural_fcc_area_table_county_2016_2021.json   county rows
 *   public/data/geo_indicators_rural_fcc_area_table_pooled_2016_2021.json   pooled rows (geography_level 'region', rural_pool:<key>)
 *   scripts/data-pull/rural/reports/fcc-area-table-build.json
 * Raw responses are cached key-free under C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data/raw.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, get, CACHE } from '../lib/fetch.mjs';

const DATA = path.join(ROOT, 'public', 'data');
const xw = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8'));
const cname = Object.fromEntries(xw.filter((e) => e.geography_type === 'county').map((e) => [e.geography_id, e.name.replace(', NE', '')]));
const CLASS = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_rural_classification.json'), 'utf8'));
const POOLS = Object.entries(CLASS.pools).filter(([, p]) => p.level === 'county');

// period -> chosen dataset (latest corrected version per period; see `chosen_because`)
const PERIODS = [
  { id: 'xv2f-wqqz', label: 'December 2016', year: 2016, month: 'December', name: 'Area Table Dec2016' },
  { id: 'yikn-7er3', label: 'June 2017', year: 2017, month: 'June', name: 'Area Table June2017' },
  { id: 'fnid-qg8r', label: 'December 2017', year: 2017, month: 'December', name: 'Area Table Dec, 2017 V2' },
  { id: 'cekp-f8tj', label: 'June 2018', year: 2018, month: 'June', name: 'Area Table June 2018' },
  { id: 'wucg-w9k9', label: 'December 2018', year: 2018, month: 'December', name: 'Area Table December 2018' },
  { id: 'udcw-naqn', label: 'June 2019', year: 2019, month: 'June', name: 'Area Table June 2019 Status V2' },
  { id: 'ws2a-amik', label: 'December 2019', year: 2019, month: 'December', name: 'Area Table December 2019 V1' },
  { id: 'wxit-5xtm', label: 'June 2020', year: 2020, month: 'June', name: 'Area Table June 2020 Status V2', alt: { id: 'ktav-pdj7', name: 'Area Table June 2020 V1' } },
  { id: 'ymd4-xaiz', label: 'December 2020', year: 2020, month: 'December', name: 'Area Table December 2020' },
  { id: 'xvwq-qtaj', label: 'June 2021', year: 2021, month: 'June', name: 'Area Table June 2021 Status V1' },
];
const SPEEDS = [['25', '25_3', '25/3 Mbps'], ['100', '100_10', '100/10 Mbps']];
const PARTS = [['total', 'whole county'], ['rural_part', 'rural part'], ['urban_part', 'urban part']];

async function fetchPeriod(id, tag) {
  const where = `type='county' AND starts_with(id,'31') AND tech in('acfow','acfosw')`;
  const url = `https://opendata.fcc.gov/resource/${id}.json?` + new URLSearchParams({ $where: where, $limit: '50000', $order: 'id,tech,urban_rural,tribal_non,speed' }).toString();
  return JSON.parse((await get(url, { cacheName: `fcc_area_${id}${tag || ''}.json` })).toString('utf8'));
}

// 2010 Census population by county (SF1 P001001): compared only to show the base is NOT the 2010 count (it tracks the Census population estimates)
const sf1 = JSON.parse(fs.readFileSync(path.join(CACHE, 'raw', 'sf1_2010_county.json'), 'utf8'));
const pop2010 = Object.fromEntries(sf1.slice(1).map((r) => [r[sf1[0].indexOf('state')] + r[sf1[0].indexOf('county')], +r[sf1[0].indexOf('P001001')]]));

const report = { built_at: new Date().toISOString(), periods: [], choice_notes: [], checks: {} };
const county = {}; // county[period][fips][part][speed] = {no, one, two_plus, pop}
for (const P of PERIODS) {
  const rows = await fetchPeriod(P.id);
  const per = {};
  for (const r of rows) {
    if (r.tech !== 'acfow') continue;
    const part = r.urban_rural === 'R' ? 'rural_part' : 'urban_part';
    const o = (((per[r.id] ??= {})[part] ??= {})[r.speed] ??= { no: 0, one: 0, two_plus: 0, pop: 0, n: 0 });
    o.no += +r.has_0; o.one += +r.has_1; o.two_plus += +r.has_2 + +r.has_3more; o.pop += +r.has_0 + +r.has_1 + +r.has_2 + +r.has_3more; o.n++;
  }
  county[P.label] = per;
  const fips = Object.keys(per);
  // consistency: the part population must not depend on the speed tier or technology (same blocks, same people)
  let popMismatch = 0; let vsSf1 = 0; let vsSf1Max = 0;
  for (const f of fips) {
    const tot = { pop: 0 };
    for (const part of Object.keys(per[f])) { const pops = new Set(Object.values(per[f][part]).map((o) => o.pop)); if (pops.size > 1) popMismatch++; tot.pop += Object.values(per[f][part])[0].pop; }
    const d = Math.abs(tot.pop - pop2010[f]); if (d > 0) vsSf1++; vsSf1Max = Math.max(vsSf1Max, d);
  }
  report.periods.push({ label: P.label, dataset: P.id, name: P.name, county_rows: rows.length, counties: fips.length, part_pop_differs_by_speed: popMismatch, counties_differing_from_sf1_2010_count: vsSf1, max_abs_diff_vs_sf1_2010: vsSf1Max });
  if (P.alt) {
    const alt = await fetchPeriod(P.alt.id, '_alt'); let diff = 0, n = 0;
    const key = (r) => [r.id, r.tech, r.urban_rural, r.tribal_non, r.speed].join('|');
    const m = new Map(alt.map((r) => [key(r), r]));
    for (const r of rows) { const a = m.get(key(r)); n++; if (!a || a.has_0 !== r.has_0 || a.has_1 !== r.has_1 || a.has_2 !== r.has_2 || a.has_3more !== r.has_3more) diff++; }
    report.choice_notes.push(`${P.label}: chose ${P.id} (${P.name}, the later 'Status V2' correction) over ${P.alt.id} (${P.alt.name}); ${diff} of ${n} Nebraska county rows differ between the two versions.`);
  }
}
report.choice_notes.push('No Area Table exists on the portal before December 2016 (catalog search returned 11 Area Table datasets, the earliest Dec2016); earlier Form 477 data are block-level deployment files (millions of rows, no county table), not staged.');
report.choice_notes.push('Dec 2017 uses the V2 correction (fnid-qg8r); June 2019 and June 2020 exist only/also as Status V2; no unlisted V1 duplicates were found for the other periods.');

// ---- rows --------------------------------------------------------------------------------------------------------------------------
const SRC = 'FCC Form 477 Area Table';
const CAV = 'Provider-reported availability by census block, not subscription or adoption; overstates coverage; population is a Census Bureau estimate, no race detail. National Broadband Map (successor) is restricted, so the series ends June 2021.';
function mk(P, geo, ind) { return { ...ind, domain: 'economics', race_group: 'all', raceth_label: 'All', year: P.year, measure: P.month, source: SRC, data_vintage: P.id, ...geo, suppressed: ind.value === null, reliability_status: ind.value === null ? 'suppressed' : 'reliable', ...(ind.value === null ? { reliability_reason: ind.suppression_reason } : {}) }; }
function emitSet(P, geo, parts, out) {
  for (const [part, plab] of PARTS) {
    const sp = parts[part];
    if (part === 'total') { /* built below from rural + urban */ }
    const src = part === 'total' ? combine(parts) : sp;
    if (!src) continue;
    const pop = Object.values(src)[0].pop;
    out.push(mk(P, geo, { indicator_id: `rural_fcc_pop_${part}`, label: `Population, ${plab} (FCC Area Table base)`, unit: 'count', value: pop }));
    for (const [sp25, tag, slab] of SPEEDS) {
      const o = src[sp25]; if (!o) continue;
      out.push(mk(P, geo, { indicator_id: `rural_fcc_no_provider_${tag}_${part}`, label: `Residents with no fixed broadband provider at ${slab}, ${plab}`, unit: 'count', value: o.no }));
      const sh = (id, label, num) => out.push(mk(P, geo, pop > 0 ? { indicator_id: id, label, unit: 'percent', value: +(100 * num / pop).toFixed(4), numerator: num, denominator: pop } : { indicator_id: id, label, unit: 'percent', value: null, suppression_reason: 'no population in this part of the county' }));
      sh(`rural_fcc_no_provider_share_${tag}_${part}`, `Share of residents with no fixed broadband provider at ${slab}, ${plab}`, o.no);
      sh(`rural_fcc_two_plus_share_${tag}_${part}`, `Share of residents with 2+ fixed broadband providers at ${slab}, ${plab}`, o.two_plus);
    }
  }
}
function combine(parts) {
  const rs = parts.rural_part, us = parts.urban_part; if (!rs && !us) return null;
  const out = {};
  for (const sp of new Set([...Object.keys(rs || {}), ...Object.keys(us || {})])) { const a = rs?.[sp], b = us?.[sp]; out[sp] = { no: (a?.no || 0) + (b?.no || 0), one: (a?.one || 0) + (b?.one || 0), two_plus: (a?.two_plus || 0) + (b?.two_plus || 0), pop: (a?.pop || 0) + (b?.pop || 0) }; }
  return out;
}
const countyRows = [], poolRows = [];
for (const P of PERIODS) {
  const per = county[P.label];
  for (const [fips, parts] of Object.entries(per)) emitSet(P, { geography_level: 'county', geography_id: fips, geography_name: cname[fips] || fips }, parts, countyRows);
  for (const [key, pool] of POOLS) {
    // pooled parts: sum the member counties' parts first (counts), shares are computed after
    const pp = { rural_part: {}, urban_part: {} };
    let missing = 0;
    for (const m of pool.members) { const c = per[m]; if (!c) { missing++; continue; } for (const part of ['rural_part', 'urban_part']) for (const [sp, o] of Object.entries(c[part] || {})) { const t = (pp[part][sp] ??= { no: 0, one: 0, two_plus: 0, pop: 0 }); t.no += o.no; t.one += o.one; t.two_plus += o.two_plus; t.pop += o.pop; } }
    if (missing) { report.checks[`${P.label}|${key}`] = `${missing} member counties missing: pool skipped`; continue; }
    for (const part of ['rural_part', 'urban_part']) if (!Object.keys(pp[part]).length) delete pp[part];
    emitSet(P, { geography_level: 'region', geography_id: `rural_pool:${key}`, geography_name: pool.label, pooled: true, pool_key: key, pool_level: 'county', pool_role: pool.role, n_members: pool.members.length }, pp, poolRows);
  }
}
const sortRows = (a) => a.sort((x, y) => (x.indicator_id + x.geography_id + x.year + x.measure).localeCompare(y.indicator_id + y.geography_id + y.year + y.measure));
const fC = path.join(DATA, 'geo_indicators_rural_fcc_area_table_county_2016_2021.json'), fP = path.join(DATA, 'geo_indicators_rural_fcc_area_table_pooled_2016_2021.json');
fs.writeFileSync(fC, JSON.stringify(sortRows(countyRows))); fs.writeFileSync(fP, JSON.stringify(sortRows(poolRows)));
report.county_rows = countyRows.length; report.pooled_rows = poolRows.length; report.indicator_ids = [...new Set(countyRows.map((r) => r.indicator_id))].length;
report.kb = { county: Math.round(fs.statSync(fC).size / 1024), pooled: Math.round(fs.statSync(fP).size / 1024) };
report.caveat = CAV;
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/rural/reports/fcc-area-table-build.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ county_rows: countyRows.length, pooled_rows: poolRows.length, ids: report.indicator_ids, kb: report.kb }));
console.log(report.periods.map((p) => `${p.label} counties ${p.counties} popMismatchBySpeed ${p.part_pop_differs_by_speed} vsSF1 ${p.counties_differing_from_sf1_2010_count} maxdiff ${p.max_abs_diff_vs_sf1_2010}`).join('\n'));
console.log(report.choice_notes.join('\n'));
