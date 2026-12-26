// Population Estimates Program (PEP) series for Nebraska:
//  * vintage 2019 via api.census.gov (July 1 estimates 2010-2019): population by race and Hispanic origin (state, county), alone-or-in-combination groups, place
//    and county/state total population and density, and annual components of change (births, deaths, natural increase, domestic and international migration).
//  * components of change 2020-2025 from the Census Bureau's published county totals file (co-est<vintage>-alldata.csv), because the API publishes
//    no components for vintages 2020+ (the existing pep_v2025_* series cover population by race for 2020-2025).
// PEP race basis (modified race, 2010 census base): White = White alone NOT Hispanic; Black, AIAN, Asian, NHPI, Two or more = race alone / two-or-more, ANY origin;
// Hispanic = any race (same convention as the existing pep_v2025_* ids); alone-or-in-combination groups overlap.
// Usage: node scripts/data-pull/demographics/pull_pep.mjs
import fs from 'node:fs';
import path from 'node:path';
import { get, rows as tbl, API, ROOT, stats } from './lib/client.mjs';

const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
fs.mkdirSync(ROWS, { recursive: true });
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.place_fips, b]));
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
const r2 = (x) => Math.round(x * 100) / 100;

import { PEP_META } from './specs/pep_meta.mjs';
const GROUPS = { all: [0, 0, 'All'], white: [1, 1, 'White'], black: [2, 0, 'Black'], aian: [3, 0, 'Native American'], asian: [4, 0, 'Asian American'], nhpi: [5, 0, 'Pacific Islander'], multiracial: [6, 0, 'Mixed/other'], hispanic: [0, 2, 'Latino'] };
const AOIC = { white: [7, 0, 'White'], black: [8, 0, 'Black'], aian: [9, 0, 'Native American'], asian: [10, 0, 'Asian American'], nhpi: [11, 0, 'Pacific Islander'] };
const out = { state: [], county: [], place: [] };
const mkRow = (id, geo, gid, name, grp, lab, value, year, extra = {}) => {
  let geoId = gid, placeFips;
  if (geo === 'place') { placeFips = gid; const b = bridge.get(gid); geoId = b ? b.city_id : 'City:' + shortPlace(name); }
  const unit = PEP_META[id][1] === 'percent_0_100' ? 'percent' : PEP_META[id][1] === 'rate' ? 'rate' : 'count';
  return { indicator_id: id, indicator: PEP_META[id][0], domain: 'demographics', geography_id: geoId, ...(placeFips ? { place_fips: placeFips } : {}), geography_level: geo, geography_name: geo === 'state' ? 'Nebraska' : geo === 'place' ? shortPlace(name) : name,
    race_group: grp, raceth_label: lab, value, unit, year, moe: null, ...extra, suppressed: false, source: 'PEP-V2019' };
};
const cov = {};
// ---- population by race / Hispanic origin (state, county), vintage 2019
for (const geo of ['state', 'county']) {
  const q = geo === 'state' ? 'for=state:31' : 'for=county:*&in=state:31';
  const raw = await get(`${API}/2019/pep/charagegroups?get=NAME,POP,DATE_CODE,RACE,HISP&${q}&AGEGROUP=0&SEX=0`, { allow404: true });
  const recs = raw ? tbl(raw) : [];
  const by = new Map(); // gid|date -> {race|hisp -> pop}
  for (const r of recs) { const dc = Number(r.DATE_CODE); if (dc < 3) continue; const gid = geo === 'state' ? '31' : '31' + r.county; const k = gid + '|' + dc; (by.get(k) ?? by.set(k, { name: r.NAME, m: {} }).get(k)).m[`${r.RACE}|${r.HISP}`] = Number(r.POP); }
  for (const [k, { name, m }] of by) {
    const [gid, dc] = k.split('|'); const year = 2007 + Number(dc);
    const all = m['0|0'];
    for (const [g, [rc, hc, lab]] of Object.entries(GROUPS)) { const v = m[`${rc}|${hc}`]; if (v === undefined) continue; out[geo].push(mkRow('pep_v2019_population', geo, gid, name, g, lab, v, year));
      if (g !== 'all' && all >= 100) out[geo].push(mkRow('pep_v2019_population_share', geo, gid, name, g, lab, r2(100 * v / all), year, { numerator: v, denominator: all }));
      else if (g !== 'all') out[geo].push({ ...mkRow('pep_v2019_population_share', geo, gid, name, g, lab, null, year, { numerator: v, denominator: all }), suppressed: true, suppression_reason: 'low_n' }); }
    for (const [g, [rc, hc, lab]] of Object.entries(AOIC)) { const v = m[`${rc}|${hc}`]; if (v !== undefined) out[geo].push(mkRow('pep_v2019_population_alone_or_in_combination', geo, gid, name, g, lab, v, year)); }
  }
  cov[`pep_v2019_population|${geo}`] = { status: recs.length ? 'ok' : 'group_unavailable', nRows: out[geo].filter((r) => r.indicator_id.startsWith('pep_v2019_population')).length };
}
// ---- total population + density (state, county, place), vintage 2019
for (const geo of ['state', 'county', 'place']) {
  const q = geo === 'state' ? 'for=state:31' : geo === 'county' ? 'for=county:*&in=state:31' : 'for=place:*&in=state:31';
  const raw = await get(`${API}/2019/pep/population?get=NAME,POP,DENSITY,DATE_CODE&${q}`, { allow404: true });
  for (const r of raw ? tbl(raw) : []) {
    const dc = Number(r.DATE_CODE); if (dc < 3) continue; const year = 2007 + dc;
    const gid = geo === 'state' ? '31' : geo === 'county' ? '31' + r.county : '31' + r.place;
    out[geo].push(mkRow('pep_v2019_population', geo, gid, r.NAME, 'all', 'All', Number(r.POP), year));
    if (r.DENSITY !== null && r.DENSITY !== undefined) out[geo].push(mkRow('pep_v2019_population_density', geo, gid, r.NAME, 'all', 'All', r2(Number(r.DENSITY)), year));
  }
  cov[`pep_v2019_density|${geo}`] = { status: raw ? 'ok' : 'group_unavailable' };
}
// de-duplicate 'all' rows (county/state all-race comes from both queries; identical values)
for (const geo of Object.keys(out)) { const seen = new Set(); out[geo] = out[geo].filter((r) => { const k = [r.indicator_id, r.geography_id, r.race_group, r.year].join('|'); if (seen.has(k)) return false; seen.add(k); return true; }); }
// ---- components of change: vintage 2019 API (periods 2..10 = July 1 to June 30, 2011-2019)
const COMP = { BIRTHS: 'pep_components_births', DEATHS: 'pep_components_deaths', NATURALINC: 'pep_components_natural_increase', INTERNATIONALMIG: 'pep_components_international_migration', DOMESTICMIG: 'pep_components_domestic_migration', NETMIG: 'pep_components_net_migration' };
for (const geo of ['state', 'county']) {
  const q = geo === 'state' ? 'for=state:31' : 'for=county:*&in=state:31';
  const raw = await get(`${API}/2019/pep/components?get=NAME,${Object.keys(COMP).join(',')},PERIOD_CODE,PERIOD_DESC&${q}`, { allow404: true });
  for (const r of raw ? tbl(raw) : []) {
    const pc = Number(r.PERIOD_CODE); if (pc < 2) continue; const year = 2009 + pc; // period 2 = 7/1/2010-6/30/2011 -> 2011
    const gid = geo === 'state' ? '31' : '31' + r.county;
    for (const [v, id] of Object.entries(COMP)) { if (r[v] === null || r[v] === undefined) continue; out[geo].push(mkRow(id, geo, gid, r.NAME, 'all', 'All', Number(r[v]), year, { period: r.PERIOD_DESC })); }
  }
  cov[`pep_components_v2019|${geo}`] = { status: raw ? 'ok' : 'group_unavailable' };
}
// ---- components of change 2020-2025: published county totals file (vintage 2025, falls back to 2024)
async function csv(url) { const res = await fetch(url, { headers: { 'User-Agent': 'nea-demographics-pull/1.0' } }); stats.requests++; if (!res.ok) return null; return await res.text(); }
const parse = (text) => { const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean); const split = (l) => { const o = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(cur); cur = ''; } else cur += ch; } o.push(cur); return o; }; const h = split(lines[0]); return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [h[i], v]))); };
let used = null, text = null;
for (const v of [2025, 2024]) { const first = v === 2025 ? '2020-2025' : '2020-2024'; text = await csv(`https://www2.census.gov/programs-surveys/popest/datasets/${first}/counties/totals/co-est${v}-alldata.csv`); if (text) { used = v; break; } }
if (text) {
  const recs = parse(text).filter((r) => r.STATE === '031' || r.STATE === '31');
  const CF = { BIRTHS: 'pep_components_births', DEATHS: 'pep_components_deaths', NATURALCHG: 'pep_components_natural_increase', INTERNATIONALMIG: 'pep_components_international_migration', DOMESTICMIG: 'pep_components_domestic_migration', NETMIG: 'pep_components_net_migration' };
  for (const r of recs) {
    const geo = r.SUMLEV === '040' ? 'state' : r.SUMLEV === '050' ? 'county' : null; if (!geo) continue;
    const gid = geo === 'state' ? '31' : '31' + String(r.COUNTY).padStart(3, '0');
    for (const y of [2020, 2021, 2022, 2023, 2024, 2025]) for (const [col, id] of Object.entries(CF)) {
      const raw = r[col + y]; if (raw === undefined || raw === '') continue;
      out[geo].push(mkRow(id, geo, gid, r.CTYNAME ?? r.STNAME, 'all', 'All', Number(raw), y, { period: y === 2020 ? '4/1/2020 to 6/30/2020' : `7/1/${y - 1} to 6/30/${y}` }));
    }
  }
  for (const r of out.county.concat(out.state)) if (r.year >= 2020 && r.indicator_id.startsWith('pep_components')) r.source = `PEP-V${used}-county-totals-file`;
  cov['pep_components_2020plus'] = { status: 'ok', vintage: used };
} else cov['pep_components_2020plus'] = { status: 'file_unavailable' };
for (const geo of Object.keys(out)) { fs.writeFileSync(path.join(ROWS, `pep_${geo}_2019.json`), JSON.stringify(out[geo])); console.log(`pep ${geo}: ${out[geo].length} rows`); }
fs.writeFileSync(path.join(ROWS, 'pep_all.cov.json'), JSON.stringify(cov));
console.log(JSON.stringify(cov), `api ${stats.requests} cached ${stats.cached}`);
