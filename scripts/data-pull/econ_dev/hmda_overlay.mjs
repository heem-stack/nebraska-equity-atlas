// HMDA precision overlay (reliability ask: carry applications and denials).
// geo_indicators_housing_hmda_mortgage_2018_2025.json (producer: scripts/data-pull/housing/hmda.mjs) ships hmda_denial_rate with the denominator (decided
// applications = originated + approved-not-accepted + denied) but NOT the numerator (denied applications), and hmda_avg_loan_amount with n (originations) but
// no dispersion. This script re-reads the CFPB / FFIEC Data Browser aggregation responses that hmda.mjs already cached (NO network call; a cache miss is
// counted, never fetched), recomputes every denial rate and mean loan amount, checks them cell by cell against the served file, and writes an overlay
// of numerator / denominator for the denial rate (merge on indicator_id, geography_id, year, race_group). It does not modify the housing producer or its output.
// The mean loan amount: the Data Browser publishes only the sum and the count of originated loans, no standard deviation, so no interval can be built; the mean
// is the exact mean of all reported originations (a complete administrative count, not a sample). Recorded in the series definition; the overlay carries
// n (originations) and the dollar sum so the mean is reproducible.
// Run: node scripts/data-pull/econ_dev/hmda_overlay.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const BASE = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations';
const CACHE = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'hmda');
const YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
const RACES = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
const counties = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')).filter((r) => r.geography_type === 'county').map((r) => r.geography_id);
const served = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_indicators_housing_hmda_mortgage_2018_2025.json'), 'utf8').replace(/^\uFEFF/, ''));
const key = (r) => [r.indicator_id, r.geography_id, r.year, r.race_group].join('|');
const S = new Map(served.map((r) => [key(r), r]));

let miss = 0;
function cached(qs) {
  const url = `${BASE}?${qs}`;
  const cf = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex') + '.json');
  if (!fs.existsSync(cf)) { miss++; return null; }
  return JSON.parse(fs.readFileSync(cf, 'utf8'));
}
function pullGeo(geoParam, year) {
  const out = {}; let ok = true;
  const put = (g, a) => { (out[g] ??= {})[a.actions_taken] = { count: a.count, sum: a.sum }; };
  const base = `${geoParam}&years=${year}&actions_taken=1,2,3`;
  const a = cached(base); if (!a) return null;
  for (const x of a.aggregations) put('all', x);
  const h = cached(`${base}&ethnicities=Hispanic%20or%20Latino`); if (!h) return null;
  for (const x of h.aggregations) put('hispanic', x);
  const rev = Object.fromEntries(Object.entries(RACES).map(([g, v]) => [v, g]));
  const r = cached(`${base}&races=${Object.values(RACES).map(encodeURIComponent).join(',')}`); if (!r) return null;
  for (const x of r.aggregations) if (rev[x.races]) put(rev[x.races], x);
  return ok ? out : null;
}

const r2 = (x) => Math.round(x * 100) / 100;
const overlay = []; const st = { geos: 0, cells: 0, value_match: 0, value_mismatch: 0, den_match: 0, den_mismatch: 0, not_in_served: 0, avg_match: 0, avg_mismatch: 0, geo_cache_miss: 0 };
const mism = [];
const geos = [{ id: '31', q: 'states=NE' }, ...counties.map((id) => ({ id, q: `counties=${id}` }))];
for (const g of geos) for (const year of YEARS) {
  const d = pullGeo(g.q, year);
  if (!d) { st.geo_cache_miss++; continue; }
  st.geos++;
  for (const race of ['all', 'hispanic', ...Object.keys(RACES)]) {
    const x = d[race] ?? {};
    const n1 = x[1]?.count ?? 0, n2 = x[2]?.count ?? 0, n3 = x[3]?.count ?? 0; const dec = n1 + n2 + n3;
    if (dec === 0) continue;
    const row = S.get(key({ indicator_id: 'hmda_denial_rate', geography_id: g.id, year, race_group: race }));
    if (!row) { st.not_in_served++; continue; }
    st.cells++;
    const expVal = dec < 100 ? null : r2((100 * n3) / dec);
    if ((row.value ?? null) === expVal) st.value_match++; else { st.value_mismatch++; if (mism.length < 10) mism.push({ g: g.id, year, race, served: row.value, exp: expVal }); }
    if (row.denominator === dec) st.den_match++; else st.den_mismatch++;
    overlay.push({ indicator_id: 'hmda_denial_rate', geography_id: g.id, year, race_group: race, numerator: n3, denominator: dec, value: row.value ?? null, suppressed: dec < 100 });
    const a = S.get(key({ indicator_id: 'hmda_avg_loan_amount', geography_id: g.id, year, race_group: race }));
    if (a && n1 > 0 && x[1].sum) {
      const expA = n1 < 25 ? null : Math.round(x[1].sum / n1);
      if ((a.value ?? null) === expA && a.denominator === n1) st.avg_match++; else st.avg_mismatch++;
      overlay.push({ indicator_id: 'hmda_avg_loan_amount', geography_id: g.id, year, race_group: race, denominator: n1, dollar_sum: x[1].sum, value: a.value ?? null, suppressed: n1 < 25 });
    }
  }
}
const outDir = path.join(HERE, 'overlays'); fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, 'hmda_precision_overlay.json');
fs.writeFileSync(out + '.tmp', JSON.stringify({
  description: 'Precision fields for rows already served in geo_indicators_housing_hmda_mortgage_2018_2025.json. Merge on (indicator_id, geography_id, year, race_group). '
    + 'hmda_denial_rate: numerator = denied applications, denominator = decided applications. hmda_avg_loan_amount: denominator = originated loans, dollar_sum = their total amount; '
    + 'the Data Browser publishes no dispersion of loan amounts, so the mean has no interval (exact mean of all reported originations). Not a row file: never ingest as rows.',
  source: 'CFPB / FFIEC HMDA Data Browser API (aggregations), cached responses of scripts/data-pull/housing/hmda.mjs', stats: st, rows: overlay,
}));
fs.renameSync(out + '.tmp', out);
console.log(JSON.stringify({ ...st, cache_misses: miss, overlay_rows: overlay.length, first_mismatches: mism }));
