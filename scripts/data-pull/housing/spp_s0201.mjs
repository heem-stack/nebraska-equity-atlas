// ACS 1-year Selected Population Profile (S0201): race-split housing + education measures that no detailed table carries by race
// (median gross rent, rent burden before 2023, graduate-degree attainment, ...). State + counties the Census publishes a profile for.
// Source: https://api.census.gov/data/<year>/acs/acs1/spp  (1-year only: the 5-year SPP does not exist, verified by 404 for 2014-2024)
// Vintages: 2014-2019 and 2021-2025 (no 2020 standard 1-year release). Variable ids move between vintages, so they are looked up BY LABEL per year.
// Usage: node scripts/data-pull/housing/spp_s0201.mjs [geo[,geo]] [year[,year]]
import fs from 'node:fs';
import path from 'node:path';
import { censusGet } from '../_shared-hde/census.mjs';
import { ROWS_DIR, evalIndicator, suppressionFor, lowReliability, r2 } from '../_shared-hde/engine.mjs';
import { LETTERS } from '../_shared-hde/catalog.mjs';
import { META } from '../_shared-hde/meta.mjs';

const API = 'https://api.census.gov/data';
const YEARS = [2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025];
// POPGROUP -> canonical race group. 'white' = White alone NOT Hispanic (451), the others are race ALONE (any ethnicity), hispanic = any race.
const POP = { '001': 'all', '451': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi', '070': 'other', '100': 'multiracial', '400': 'hispanic' };
const LABEL = { all: 'All', ...Object.fromEntries(Object.values(LETTERS).map((l) => [l.group, l.label])) };
const GRP = 'GROSS RENT AS A PERCENTAGE OF HOUSEHOLD INCOME[^!]*';
const SMOC = 'SELECTED MONTHLY OWNER COSTS AS A PERCENTAGE OF HOUSEHOLD INCOME[^!]*';
const ED = 'EDUCATIONAL ATTAINMENT!!Population 25 years and over';
const SPEC = {
  tenure_tot: new RegExp('HOUSING TENURE!!Occupied housing units$', 'i'),
  owner: new RegExp('HOUSING TENURE!!Occupied housing units!!Owner-occupied housing units$', 'i'),
  value: new RegExp('OWNER CHARACTERISTICS!!Owner-occupied housing units!!Median value \\(dollars\\)$', 'i'),
  rent: new RegExp('GROSS RENT!!Occupied units paying rent!!Median gross rent \\(dollars\\)$', 'i'),
  grapi_tot: new RegExp(`${GRP}!!Occupied units paying rent[^!]*$`, 'i'),
  grapi30: new RegExp(`${GRP}!!Occupied units paying rent[^!]*!!30 percent or more$`, 'i'),
  smoc_tot: new RegExp(`${SMOC}!!Housing units with a mortgage[^!]*$`, 'i'),
  smoc30: new RegExp(`${SMOC}!!Housing units with a mortgage[^!]*!!30 percent or more$`, 'i'),
  ed_tot: new RegExp(`${ED}$`, 'i'),
  ed_lths: new RegExp(`${ED}!!Less than high school diploma$`, 'i'),
  // 2014-2016 vintages label these two without the 'Population 25 years and over' segment
  ed_hs: new RegExp(`EDUCATIONAL ATTAINMENT!!(Population 25 years and over!!)?High school graduate or higher$`, 'i'),
  ed_ba: new RegExp(`EDUCATIONAL ATTAINMENT!!(Population 25 years and over!!)?Bachelor's degree or higher$`, 'i'),
  ed_grad: new RegExp(`${ED}!!Graduate or professional degree$`, 'i'),
};
// S0201 publishes sub-lines as PERCENTS of their base count (e.g. owner-occupied = 66.7 of occupied units), with a published MOE: use them as-is, base count = denominator.
const rate = (id, domain, pct, base) => ({ id, domain, type: 'rate', pct, base });
const med = (id, domain, v) => ({ id, domain, type: 'median', var: v, unit: 'dollars' });
const INDS = [
  rate('acs1spp_s0201_homeownership_rate', 'housing', 'owner', 'tenure_tot'),
  med('acs1spp_s0201_median_home_value', 'housing', 'value'),
  med('acs1spp_s0201_median_gross_rent', 'housing', 'rent'),
  rate('acs1spp_s0201_rent_burdened_rate', 'housing', 'grapi30', 'grapi_tot'),
  rate('acs1spp_s0201_owner_cost_burdened_rate', 'housing', 'smoc30', 'smoc_tot'),
  rate('acs1spp_s0201_bachelors_or_higher_rate', 'education', 'ed_ba', 'ed_tot'),
  rate('acs1spp_s0201_hs_or_higher_rate', 'education', 'ed_hs', 'ed_tot'),
  rate('acs1spp_s0201_graduate_degree_rate', 'education', 'ed_grad', 'ed_tot'),
  rate('acs1spp_s0201_less_than_hs_rate', 'education', 'ed_lths', 'ed_tot'),
];

const num = (v) => (v === null || v === undefined || v === '' || isNaN(+v) || +v <= -1e7 ? null : +v);

async function varsFor(year) {
  const j = await censusGet(`${API}/${year}/acs/acs1/spp/variables.json`, { allow404: true });
  if (!j) return null;
  const out = {}; const missing = [];
  const entries = Object.entries(j.variables).filter(([n]) => /^S0201_\d+E$/.test(n));
  for (const [key, re] of Object.entries(SPEC)) {
    const hit = entries.filter(([, v]) => re.test(String(v.label ?? '').replace(/^(Estimate|Total)!!/i, '')));
    if (hit.length === 1) out[key] = hit[0][0].replace(/E$/, '');
    else missing.push(`${key}:${hit.length}`);
  }
  return { vars: out, missing };
}

async function run(geo, year) {
  const status = { geo, year, ok: false, rows: 0, note: '' };
  const outFile = path.join(ROWS_DIR, `SPP_${geo}_${year}.json`);
  const covFile = path.join(ROWS_DIR, `SPP_${geo}_${year}.cov.json`);
  const v = await varsFor(year);
  if (!v) { status.note = 'S0201 variables not published'; fs.writeFileSync(outFile, '[]'); fs.writeFileSync(covFile, JSON.stringify({ table: 'SPP', geo, year, not_published: status.note })); return status; }
  const keys = Object.keys(v.vars);
  const ids = keys.flatMap((k) => [`${v.vars[k]}E`, `${v.vars[k]}M`]);
  const forClause = geo === 'state' ? 'for=state:31' : 'for=county:*&in=state:31';
  const recs = new Map(); // geoId -> { name, groups: { code: { key: {E,M} } } }
  for (let i = 0; i < ids.length; i += 40) {
    const url = `${API}/${year}/acs/acs1/spp?get=NAME,${ids.slice(i, i + 40).join(',')}&${forClause}&POPGROUP=*`;
    const body = await censusGet(url, { allow404: true });
    if (!body) { status.note = 'no SPP rows for geography ' + geo; fs.writeFileSync(outFile, '[]'); fs.writeFileSync(covFile, JSON.stringify({ table: 'SPP', geo, year, not_published: status.note })); return status; }
    const [h, ...data] = body;
    const ix = Object.fromEntries(h.map((x, n) => [x, n]));
    for (const r of data) {
      const gid = geo === 'state' ? r[ix.state] : r[ix.state] + r[ix.county];
      const code = r[ix.POPGROUP];
      const rec = recs.get(gid) ?? { name: r[ix.NAME], groups: {} };
      const g = (rec.groups[code] ??= {});
      for (const k of keys) {
        const E = num(r[ix[`${v.vars[k]}E`]]); const M = num(r[ix[`${v.vars[k]}M`]]);
        if (ix[`${v.vars[k]}E`] !== undefined) (g[k] ??= { E: null, M: null }), (g[k].E = E ?? g[k].E), (g[k].M = M ?? g[k].M);
      }
      recs.set(gid, rec);
    }
  }
  if (process.env.SPP_DEBUG) { const r0 = recs.values().next().value; console.log(JSON.stringify({ vars: v.vars, all: r0.groups['001'], black: r0.groups['004'] })); }
  const rows = []; const tally = {};
  const t = (ind, race, st) => { const o = ((tally[ind.id] ??= {})[race] ??= {}); o[st] = (o[st] || 0) + 1; };
  for (const [gid, rec] of recs) {
    for (const ind of INDS) {
      const need = ind.type === 'median' ? [ind.var] : [ind.pct, ind.base];
      if (!need.every((k) => v.vars[k])) { continue; } // variable not published in this vintage (recorded in missing)
      for (const [code, race] of Object.entries(POP)) {
        const g = rec.groups[code];
        if (!g) { t(ind, race, 'not_tabulated'); continue; }
        let res;
        if (ind.type === 'median') res = evalIndicator(ind, g);
        else { const p = g[ind.pct], b = g[ind.base]; res = p && p.E !== null && b && b.E !== null ? (b.E > 0 ? { value: p.E, moe: p.M, den: b.E, num: null } : { zeroDen: true }) : null; }
        if (!res) { t(ind, race, 'no_estimate'); continue; }
        if (res.zeroDen) { t(ind, race, 'zero_population'); continue; }
        const reason = suppressionFor(ind, res);
        t(ind, race, reason ? 'suppressed' : 'ok');
        const row = {
          indicator_id: ind.id, indicator: META[ind.id].name, domain: ind.domain, geography_id: gid, geography_level: geo,
          geography_name: geo === 'state' ? 'Nebraska' : rec.name, race_group: race, raceth_label: LABEL[race],
          value: reason ? null : r2(res.value), unit: ind.type === 'rate' ? 'percent' : 'dollars', year,
          moe: res.moe === null ? null : r2(res.moe), denominator: res.den == null ? undefined : Math.round(res.den), suppressed: !!reason,
        };
        if (reason) row.suppression_reason = reason; else if (lowReliability(ind, res)) row.low_reliability = true;
        rows.push(row);
      }
    }
  }
  fs.writeFileSync(outFile, JSON.stringify(rows));
  fs.writeFileSync(covFile, JSON.stringify({ table: 'SPP', geo, year, geos_in_source: recs.size, geo_ids: [...recs.keys()], tally, vars: v.vars, variables_not_matched: v.missing }));
  status.ok = true; status.rows = rows.length; status.note = v.missing.length ? 'unmatched: ' + v.missing.join(',') : '';
  return status;
}

const geos = (process.argv[2] ?? 'state,county').split(',');
const years = process.argv[3] ? process.argv[3].split(',').map(Number) : YEARS;
for (const geo of geos) for (const y of years) {
  try { const s = await run(geo, y); console.log(`SPP ${geo} ${y}: ${s.ok ? s.rows + ' rows' : 'SKIPPED'} ${s.note}`); }
  catch (e) { console.log(`SPP ${geo} ${y}: ERROR ${String(e.message).slice(0, 120)}`); }
}
