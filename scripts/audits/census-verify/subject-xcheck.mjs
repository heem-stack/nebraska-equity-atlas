#!/usr/bin/env node
/**
 * census-verify / subject-xcheck.mjs - INDEPENDENT semantic cross-check of the declared variable specs.
 * The main harness recomputes each served value from the numerator / denominator lines the pipeline declares, so a wrong declared line would agree
 * with the pipeline by construction. This script compares the served all-race value of key indicators with the value the Census PUBLISHES in its own
 * subject (S) / data-profile (DP) table, which uses the Census Bureau's definition, not ours. Published percents are rounded to one decimal, so the
 * tolerance is 0.06 points; dollars must match exactly.
 *
 *   node scripts/audits/census-verify/subject-xcheck.mjs [--years=2024,2022] [--levels=state,county,place]
 * Output: <scratch>/out/xcheck/{ledger.jsonl,counts.json}
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH, API, censusGet, table } from './lib/census-client.mjs';
import { classify } from './lib/classify.mjs';
import { loadExtract } from './lib/served.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const YEARS = arg('years', '2024,2022').split(',');
const LVLS = arg('levels', 'state,county,place').split(',');
const TAG = arg('tag', 'v2');
const OUT = path.join(SCRATCH, 'out', 'xcheck');
fs.mkdirSync(OUT, { recursive: true });

// [indicator_id, dataset ('profile'|'subject'), published variable, kind]
const X = [
  ['acs5_b25003_homeownership_rate', 'profile', 'DP04_0046PE', 'rate'], ['acs5_b25003_renter_rate', 'profile', 'DP04_0047PE', 'rate'],
  ['acs5_b25044_no_vehicle_pct', 'profile', 'DP04_0058PE', 'rate'],
  ['acs_poverty_rate_v2', 'subject', 'S1701_C03_001E', 'rate'], ['acs_child_poverty_rate_v2', 'subject', 'S1701_C03_002E', 'rate'],
  ['acs_unemployment_rate_v2', 'subject', 'S2301_C04_001E', 'rate'], ['acs_labor_force_participation_rate', 'subject', 'S2301_C02_001E', 'rate'],
  ['acs_employment_population_ratio', 'subject', 'S2301_C03_001E', 'rate'], ['acs_median_household_income_v2', 'subject', 'S1901_C01_012E', 'median'],
  ['acs_snap_receipt_rate', 'subject', 'S2201_C04_001E', 'rate'], ['acs5_b18101_disability_pct', 'subject', 'S1810_C03_001E', 'rate'],
  ['acs5_c27001_uninsured_pct', 'subject', 'S2701_C05_001E', 'rate'], ['acs_commute_share_worked_from_home', 'subject', 'S0801_C01_013E', 'rate'],
  ['acs5_c15002_bachelors_or_higher_rate', 'subject', 'S1501_C02_015E', 'rate'],
];
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));
const GEOQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31' };
const gidOf = (level, rec) => (level === 'state' ? '31' : level === 'county' ? '31' + rec.county : '31' + rec.place);
const ledger = [];
const counts = { cells: {}, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeIdRecoded: {} };
const bump = (k, n = 1) => { counts.cells[k] = (counts.cells[k] || 0) + n; };

for (const year of YEARS) for (const level of LVLS) {
  const served = await loadExtract(level, year, TAG);
  for (const [id, ds, v, kind] of X) {
    const rowsS = (served.get(id) || []).filter((r) => r.race === 'all');
    if (!rowsS.length) continue;
    const raw = await censusGet(`${API}/${year}/acs/acs5/${ds}?get=NAME,${v}&${GEOQ[level]}`);
    if (!raw) { bump(`xcheck|${id}|${level}|${year}|api_unpublished`); continue; }
    const m = new Map();
    for (const rec of table(raw)) { const x = Number(rec[v]); m.set(gidOf(level, rec), rec[v] === null || Number.isNaN(x) || x <= -100000000 ? null : x); }
    for (const r of rowsS) {
      const gid = level === 'place' ? bridge.get(r.gid) : r.gid;
      if (!gid) continue;
      const apiV = m.get(gid) ?? null;
      const ver = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind, tolAbs: kind === 'rate' ? 0.0601 : 0.5, suppressByRule: r.why === 'low_n' || r.why === 'high_moe' ? r.why : null } });   // the site's own suppression rule (denominator < 100) is honoured, not a mismatch
      bump(`xcheck|${id}|${level}|${year}|_n`); bump(`xcheck|${id}|${level}|${year}|${ver.status}`);
      if (['mismatch', 'coverage_gap'].includes(ver.status)) ledger.push({ series_id: `xcheck:${ds}:${v}`, indicator_id: id, geo_level: level, geo_id: r.gid, race: 'all', year: Number(year), served_value: r.value, api_value: apiV, api_moe: null, abs_diff: ver.abs_diff, rel_diff: ver.rel_diff, root_cause: ver.root_cause, severity: ver.severity, pipeline_step: 'declared numerator/denominator lines (specs) disagree with the Census-published table', proposed_fix: `compare the spec lines with ${v}'s definition`, note: `Census-published ${v}`, source_file: r.src, status: ver.status });
    }
  }
  console.log('xcheck', level, year);
}
fs.writeFileSync(path.join(OUT, 'ledger.jsonl'), ledger.map((r) => JSON.stringify(r)).join('\n') + (ledger.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'counts.json'), JSON.stringify(counts));
const tot = {}; for (const [k, v] of Object.entries(counts.cells)) { const s = k.split('|')[4]; tot[s] = (tot[s] || 0) + v; }
console.log(JSON.stringify(tot), 'ledger', ledger.length);
