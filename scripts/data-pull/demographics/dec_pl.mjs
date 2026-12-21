// Decennial Census PL 94-171 Redistricting Data (2010, 2020): population by race / Hispanic origin, and 2010->2020 change.
// Source tables: 2010 dec/pl P002 (P002001..P002011), 2020 dec/pl P2 (P2_001N..P2_011N).
// Race basis here is NON-HISPANIC race alone (white/black/aian/asian/nhpi/other/multiracial) plus Hispanic (any race) --
// different from the ACS race-iteration basis (race alone, any ethnicity), so these have their own indicator_ids.
// Note: 2020 counts carry differential-privacy noise (small geographies/tracts); no sampling MOE exists for a census.
// Usage: node scripts/data-pull/demographics/dec_pl.mjs
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, table } from '../_shared-hde/census.mjs';
import { ROWS_DIR } from '../_shared-hde/engine.mjs';

const API = 'https://api.census.gov/data';
const VARS = {
  2010: { total: 'P002001', hisp: 'P002002', white: 'P002005', black: 'P002006', aian: 'P002007', asian: 'P002008', nhpi: 'P002009', other: 'P002010', multiracial: 'P002011' },
  2020: { total: 'P2_001N', hisp: 'P2_002N', white: 'P2_005N', black: 'P2_006N', aian: 'P2_007N', asian: 'P2_008N', nhpi: 'P2_009N', other: 'P2_010N', multiracial: 'P2_011N' },
};
const GROUPS = [
  ['all', 'All', 'total'], ['white', 'White', 'white'], ['black', 'Black', 'black'], ['aian', 'Native American', 'aian'],
  ['asian', 'Asian American', 'asian'], ['nhpi', 'Pacific Islander', 'nhpi'], ['other', 'Other', 'other'],
  ['multiracial', 'Mixed/other', 'multiracial'], ['hispanic', 'Latino', 'hisp'],
];
const GEOQ = {
  state: 'for=state:31',
  county: 'for=county:*&in=state:31',
  place: 'for=place:*&in=state:31',
  tract: 'for=tract:*&in=state:31&in=county:*',
};
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
const r2 = (x) => Math.round(x * 100) / 100;

const data = {}; // geo -> year -> Map(id -> {name, v})
for (const geo of Object.keys(GEOQ)) {
  data[geo] = {};
  for (const year of [2010, 2020]) {
    const v = VARS[year];
    const url = `${API}/${year}/dec/pl?get=NAME,${Object.values(v).join(',')}&${GEOQ[geo]}`;
    const raw = await censusGet(url);
    const m = new Map();
    for (const rec of table(raw)) {
      const id = geo === 'state' ? '31' : geo === 'county' ? '31' + rec.county : geo === 'place' ? '31' + rec.place : '31' + rec.county + rec.tract;
      const vals = {};
      for (const [k, col] of Object.entries(v)) vals[k] = Number(rec[col]);
      m.set(id, { name: rec.NAME, vals });
    }
    data[geo][year] = m;
  }
}

for (const geo of Object.keys(GEOQ)) {
  for (const year of [2010, 2020]) {
    const rows = [];
    for (const [id, { name, vals }] of data[geo][year]) {
      const gname = geo === 'state' ? 'Nebraska' : geo === 'place' ? shortPlace(name) : name;
      const base = { domain: 'demographics', geography_id: id, geography_level: geo, geography_name: gname, year, source: `DEC${year}-PL94171` };
      for (const [grp, label, key] of GROUPS) {
        const n = vals[key];
        if (n === undefined || Number.isNaN(n)) continue;
        if (n === 0 && geo !== 'state' && geo !== 'county') continue;
        rows.push({ indicator_id: 'dec_pl94171_population', ...base, race_group: grp, raceth_label: label, value: n, unit: 'count', moe: null, suppressed: false });
        if (grp !== 'all' && vals.total > 0) {
          rows.push({ indicator_id: 'dec_pl94171_population_share', ...base, race_group: grp, raceth_label: label, value: r2((100 * n) / vals.total), unit: 'percent', moe: null, numerator: n, denominator: vals.total, suppressed: false });
        }
      }
    }
    fs.writeFileSync(path.join(ROWS_DIR, `DECPL_${geo}_${year}.json`), JSON.stringify(rows));
    console.log(`DEC PL ${geo} ${year}: ${rows.length} rows`);
  }
  if (geo === 'tract') continue; // tract boundaries changed between 2010 and 2020 -> no tract-level change series
  const rows = [];
  for (const [id, { name, vals }] of data[geo][2020]) {
    const old = data[geo][2010].get(id);
    if (!old) continue;
    const gname = geo === 'state' ? 'Nebraska' : geo === 'place' ? shortPlace(name) : name;
    for (const [grp, label, key] of GROUPS) {
      const a = old.vals[key], b = vals[key];
      // suppress: 2010 base under 50 persons (percent change unstable) -> row omitted for places, flagged for state/county
      if (!(a > 0)) continue;
      const sup = a < 50;
      if (sup && geo === 'place') continue;
      rows.push({
        indicator_id: 'dec_pl94171_population_change_2010_2020_pct', domain: 'demographics', geography_id: id, geography_level: geo,
        geography_name: gname, race_group: grp, raceth_label: label, value: sup ? null : r2((100 * (b - a)) / a), unit: 'percent',
        year: 2020, moe: null, numerator: b - a, denominator: a, suppressed: sup, ...(sup ? { suppression_reason: 'low_n' } : {}), source: 'DEC2010-2020-PL94171',
      });
    }
  }
  fs.writeFileSync(path.join(ROWS_DIR, `DECPL_${geo}_change.json`), JSON.stringify(rows));
  console.log(`DEC PL ${geo} change: ${rows.length} rows`);
}
