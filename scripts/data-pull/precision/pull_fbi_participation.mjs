// a4: FBI Crime Data Explorer agency-participation figures for Nebraska (work package S1).
// Decision on record (session tracker, FBI paragraph): counts are LOWER BOUNDS where agency participation is under 100%; no FBI series is exact_count;
// a rate should use the PARTICIPATED population as its denominator (basis counts), counts carry an on-site "agency participation under 100%" caveat.
// This generator checks that the API serves what that needs and stages it: for each offense / arrest endpoint and year it records the reported count
// (sum of monthly actuals), the state population, the participated (covered) population and the mean monthly "Percent of Population Coverage".
// Route (documented, key via header only): https://api.usa.gov/crime/fbi/cde/summarized/state/NE/<offense>?from=MM-YYYY&to=MM-YYYY&type=counts
//                                           https://api.usa.gov/crime/fbi/cde/arrest/state/NE/all?type=counts&from=MM-YYYY&to=MM-YYYY
// Key variable NAME: DATA_GOV_API_KEY (value read in-process, sent in the X-Api-Key header, never recorded).
// Output: <stage>/fbi/fbi-participation-NE.p2v1.json, fbi-participation-summary.csv, fbi-participation-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { getCached, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl } from './_lib.mjs';

const a = parseArgs();
const B = 'https://api.usa.gov/crime/fbi/cde';
const ENDPOINTS = [
  ['arrest_all', (y) => `${B}/arrest/state/NE/all?type=counts&from=01-${y}&to=12-${y}`, 'Nebraska Arrests'],
  ...['violent-crime', 'property-crime', 'homicide', 'rape', 'robbery', 'aggravated-assault', 'burglary', 'larceny', 'motor-vehicle-theft', 'arson']
    .map((o) => ['offense_' + o, (y) => `${B}/summarized/state/NE/${o}?from=01-${y}&to=12-${y}&type=counts`, 'Nebraska Offenses']),
];
const YEARS = a.years ? String(a.years).split(',').map(Number) : Array.from({ length: 16 }, (_, i) => 2010 + i);
const urls = new Set(); let pulled = { min: null, max: null }; let maxDataDate = null;
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const rows = []; const errors = [];
for (const [name, mk, actKey] of ENDPOINTS) {
  for (const y of YEARS) {
    const u = mk(y);
    let r;
    try { r = await getCached(u, { family: 'fbi', keyHeader: { name: 'X-Api-Key', env: 'DATA_GOV_API_KEY' }, allow404: true }); }
    catch (e) { errors.push([name, y, e.message.slice(0, 120)]); continue; }
    if (!r) { errors.push([name, y, 'http_400_404_not_served']); continue; }
    urls.add(sanitizeUrl(u));
    if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; }
    const b = r.body;
    maxDataDate = b.cde_properties?.max_data_date ?? maxDataDate;
    const actuals = Object.values(b.offenses?.actuals ?? b.actuals ?? {}).find(() => true) ? (b.offenses?.actuals ?? b.actuals)[actKey] ?? Object.values(b.offenses?.actuals ?? b.actuals)[0] : null;
    const vals = actuals ? Object.values(actuals).map(Number).filter(Number.isFinite) : [];
    const cov = Object.values(b.tooltips?.['Percent of Population Coverage']?.Nebraska ?? {}).map(Number).filter(Number.isFinite);
    const pop = Object.values(b.populations?.population?.Nebraska ?? {}).map(Number).filter(Number.isFinite);
    const pp = Object.values(b.populations?.participated_population?.Nebraska ?? {}).map(Number).filter(Number.isFinite);
    if (!pop.length) { errors.push([name, y, 'no_population_in_response']); continue; }
    rows.push([name, y, vals.length, vals.reduce((s, x) => s + x, 0), Math.round(mean(pop)), pp.length ? Math.round(mean(pp)) : null,
      cov.length ? Math.round(mean(cov) * 100) / 100 : null, cov.length ? Math.min(...cov) : null, pp.length && pop.length ? Math.round(10000 * mean(pp) / mean(pop)) / 100 : null]);
  }
}
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
let file = '', sha = '';
if (rows.length && !a.dry) {
  const w = writeStaged('fbi-participation-NE.p2v1.json', {
    _doc: STAGE_NOTE + ' Nebraska FBI CDE participation per endpoint-year. reported_count = sum of the monthly actuals; population / participated_population = mean of the monthly values; coverage_pct_mean = mean monthly "Percent of Population Coverage"; participated_over_population_pct = participated_population / population. A reported count is a LOWER BOUND wherever coverage is below 100.',
    series: 'fbi_cde_state_participation (supports the nea_cj_fbi_* rate series: basis counts with participated_population as the denominator)', version: 'p2v1',
    source: 'FBI Crime Data Explorer via api.usa.gov/crime/fbi/cde (key in X-Api-Key header, name DATA_GOV_API_KEY, never recorded)',
    source_url_template: `${B}/summarized/state/NE/<offense>?from=01-<year>&to=12-<year>&type=counts ; ${B}/arrest/state/NE/all?type=counts&from=01-<year>&to=12-<year>`,
    cde_max_data_date: maxDataDate, pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(),
    fills: { series: 'nea_cj_fbi_* (denominator = participated population; state all-race only)', field: 'denominator', cells: rows.length }, generated_by: 'scripts/data-pull/precision/pull_fbi_participation.mjs',
    key: ['endpoint', 'year'],
  }, ['endpoint', 'year', 'months_with_data', 'reported_count', 'population_mean', 'participated_population_mean', 'coverage_pct_mean', 'coverage_pct_min_month', 'participated_over_population_pct'], rows, { sub: 'fbi' });
  file = w.file; sha = w.sha1;
  fs.writeFileSync(path.join(STAGE_ROOT, 'fbi', 'fbi-participation-summary.csv'), csv([['endpoint', 'year', 'months_with_data', 'reported_count', 'population_mean', 'participated_population_mean', 'coverage_pct_mean', 'coverage_pct_min_month', 'participated_over_population_pct'], ...rows]));
  fs.writeFileSync(path.join(STAGE_ROOT, 'fbi', 'fbi-participation-errors.csv'), csv([['endpoint', 'year', 'error'], ...errors]));
  fs.writeFileSync(path.join(STAGE_ROOT, 'fbi', 'fbi-participation-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log('rows', rows.length, 'errors', errors.length, errors.slice(0, 6), 'file', file, sha, 'requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
