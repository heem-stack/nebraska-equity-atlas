#!/usr/bin/env node
/**
 * precision-repull-candidates.mjs (topic-reliability, read-only, light): which series in the carry list (series whose precision_basis promises moe / se / counts that the rows
 * do not carry) can be completed from the staged rows, and which need a source re-pull. Reads only the audit ledgers, the evidence file and the registry.
 *
 *   node scripts/audits/reliability/precision-repull-candidates.mjs [--dir <fix-reports>]
 * Writes <dir>/precision-repull-candidates.csv
 *   series, source_family, source, unit, basis, field_missing, staged_rows, staged_share_with_field, shard_rows, shard_share_with_field,
 *   action (carry_from_staged | repull_candidate | check_source_rows), source_can_supply (yes_verified | yes_unverified | no | unknown), api_route, evidence, if_not_available
 * source_can_supply: yes_verified = the field's existence was read from an official API/schema this session; yes_unverified = the route is the documented one but
 * its field names were not read here; no = the pipeline computes it from microdata (no published field); unknown = nothing established. Never a guessed value.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const dir = arg('dir', path.join(ROOT, 'reports', 'reliability'));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const E = JSON.parse(fs.readFileSync(path.join(dir, 'precision-basis-evidence.json'), 'utf8'));
const parse = (txt) => { const lines = txt.trim().split('\n'); const head = lines[0].replace(/\r$/, '').split(','); return lines.slice(1).map(l => { const cells = []; let cur = ''; let q = false; for (const ch of l.replace(/\r$/, '')) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; } cells.push(cur); return Object.fromEntries(head.map((h, i) => [h, cells[i]])); }); };

const staged = new Map(); // id -> { n, moe, num, den }
const stg = path.join(dir, 'staged-reliability-series.csv');
if (fs.existsSync(stg)) for (const r of parse(fs.readFileSync(stg, 'utf8'))) staged.set(r.series, { n: +r.n_values, moe: +r.rows_with_moe, num: +r.rows_with_numerator, den: +r.rows_with_denominator });
const shard = new Map();
const led = path.join(dir, 'reliability-ledger.csv');
for (const r of parse(fs.readFileSync(led, 'utf8'))) { const d = shard.get(r.series) ?? { n: 0, moe: 0, num: 0, den: 0 }; d.n += +r.n_values; d.moe += +(r.n_with_moe ?? 0); d.num += +(r.n_with_numerator ?? 0); d.den += +(r.n_with_denominator ?? 0); shard.set(r.series, d); }

// routes: what the source's own API / dataset can supply
const ROUTES = [
  { re: /U\.S\. Cancer Statistics|\bUSCS\b/i, idRe: /(late_stage|stage_[a-z_]*)_pct|\.stage_/, can: 'yes_verified', fields: 'payload Stage_byState_Data_byCancerSiteID_<site> (https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/<payload>): value, count, StageID, Suppression; NO lci/uci/population field: the denominator is the sum of count over the StageID values of the same site, geography, race, sex and age (derive it), numerator = count', route: 'CDC USCS DataViz JSON API, Stage_byState_Data_byCancerSiteID_<site> (county stage payloads: not read)', ev: 'cached payload read 2026-12-25 (field names verified)' },
  { re: /U\.S\. Cancer Statistics|\bUSCS\b/i, can: 'yes_verified', fields: 'payloads Explore_Inci_By_GeoID_28_CancerSiteID_<site> and Explore_Mort_By_GeoID_28_CancerSiteID_<site> (state + 93 counties) and TrendsMapData_*: value, lci, uci (95% limits), count (numerator), population (denominator), Suppression; carry moe = (uci - lci) / 2 at moe_level 0.95 (topic-cancer build_uscs.py already does this for the staged rows)', route: 'CDC USCS DataViz JSON API: https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/<payload> (public, no key)', ev: 'cached payload rows read 2026-12-25 (field names verified)' },
  { re: /American Community Survey|\bACS\b|\bacs[15]/i, can: 'yes_verified', route: 'Census API (api.census.gov/data/<year>/acs/acs5 or acs1): every estimate variable E has a margin-of-error variable M (read: B01001_001M is the MARGIN_OF_ERROR attribute of B01001_001E); a derived percent takes its numerator and denominator cells with their M and the ACS Handbook formulas (lib/reliability.ts aggregateEstimates / shareMoe)', ev: 'Census API variable metadata read 2026-12-25' },
  { re: /BRFSS Prevalence Data/i, can: 'yes_verified', route: 'data.cdc.gov dataset dttw-5yxu: columns confidence_limit_low, confidence_limit_high, sample_size', ev: 'resource JSON read 2026-12-25' },
  { re: /Pregnancy Risk Assessment/i, can: 'yes_verified', route: 'data.cdc.gov PRAMStat datasets (dnxe-zgxs, xyxp-dxa9, ese6-rqpq): Low/High_Confidence_Limit columns', ev: 'Socrata catalog + schema read 2026-12-25 (the sampled row carried no limits: nulls exist)' },
  { re: /Chronic Disease Indicators/i, can: 'yes_verified', route: 'data.cdc.gov dataset hksd-2xuw: lowconfidencelimit / highconfidencelimit fields (absent on count-type rows)', ev: 'schema read 2026-12-25; the sampled mortality-count row had no limits, so mortality rates may stay without' },
  { re: /PLACES|500 Cities/i, can: 'yes_verified', route: 'CDC PLACES datasets on data.cdc.gov publish 95% confidence limits (methodology page read: mean and 95% CI); confirm the column names (low_confidence_limit, high_confidence_limit) before the pull', ev: 'PLACES methodology page read 2026-12-25' },
  { re: /Disability and Health Data System|k62p-6esq/i, can: 'yes_verified', fields: 'data.cdc.gov k62p-6esq: low_confidence_limit, high_confidence_limit (95% CI), number, weightednumber, data_value_footnote_symbol; there is NO standard-error column, so the basis is moe (half-width of the limits, moe_level 0.95), not se; 10,836 of 11,712 Nebraska rows carry the limits', route: 'Socrata SODA API https://data.cdc.gov/resource/k62p-6esq.json (no key needed)', ev: 'dataset schema and Nebraska rows read 2026-12-25', basisFix: 'moe' },
  { re: /Behavioral Risk Factor|BRFSS/i, can: 'no', route: 'a pooled BRFSS series computed by the pipeline from public-use microdata has no published interval; a design-based standard error needs the survey weights, strata and PSU, which is not an API field', ev: 'rows carry no CI; BRFSS Prevalence Data (dttw-5yxu) carries limits for its own variables only', ifNot: 'leave precision_basis unset (unknown) unless the series is rebuilt from dttw-5yxu' },
  { re: /NAEP Technical Documentation|exclusion rates/i, can: 'no', fields: '', route: 'the technical-documentation participation and exclusion tables carry no standard error, count or sample size', ev: 'topic-education build_naep.mjs note and the Data Service API response (no such statistic)', ifNot: 'precision_basis source_publishes_none' },
  { re: /National Assessment of Educational Progress|\bNAEP\b/i, can: 'yes_verified', fields: 'NAEP Data Service API GetAdhocData.aspx with QCData=true: stdError (standard error), cellN (sample size), StatCV, isStatDisplayable, errorFlag; moe = 1.96 x stdError at moe_level 0.95 (topic-education build_naep.mjs already does this)', route: 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?type=data&subject=<s>&grade=<g>&subscale=<sc>&variable=<v>&jurisdiction=NE&stattype=MN:MN&Year=<y>&QCData=true (no key)', ev: 'live API response read 2026-12-25 (Grade 4 mathematics 2022: value, stdError, cellN, StatCV)' },
  { re: /Annual Business Survey/i, can: 'yes_verified', route: 'Census ABS API: relative standard error fields (*_S); moe = 1.645 x RSE x estimate (ABS methodology page read)', ev: 'ABS methodology page read 2026-12-25' },
  { re: /U\.S\. Cancer Statistics|\bUSCS\b/i, can: 'yes_unverified', route: 'CDC USCS data visualizations: counts and rates with 95% limits; the machine-readable route (data.cdc.gov USCS exports / the USCS data download) was not read', ev: 'USCS technical notes read 2026-12-25 (counts under 16 suppressed; rates = cases / population)' },
  { re: /Common Core of Data|IPEDS/i, can: 'yes_verified', fields: 'Urban Institute Education Data API (no key): CCD schools/ccd/enrollment/<year>/grade-<g>/race: enrollment (grade, race, sex dimensions), directory: ncessch, leaid, fips, county_code, free/reduced-lunch counts; IPEDS college-university/ipeds/admissions-enrollment/<year>: number_applied, number_admitted, number_enrolled_ft, number_enrolled_pt, number_enrolled_total (by unitid, sex)', route: 'https://educationdata.urban.org/api/v1/<path>/?fips=31', ev: 'live API responses read 2026-12-25 (field names verified)' },
  { re: /Civil Rights Data/i, can: 'unknown', route: 'CRDC data files and the Urban Institute API (schools/crdc/...) carry counts, but the CRDC pages and the series-specific endpoints were not read', ev: 'CRDC page script-only 2026-12-25' },
  { re: /Home Mortgage Disclosure|HMDA/i, can: 'yes_verified', fields: 'CFPB/FFIEC Data Browser API /v2/data-browser-api/view/aggregations?states=NE&years=<y>&actions_taken=1,3&races=<race>: count and sum by actions_taken (1 originated, 3 denied): numerator = denied count, denominator = originated + denied (+ other actions as the series definition says)', route: 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations (no key)', ev: 'live API response read 2026-12-25 (count 387 denied / 856 originated for Black applicants, NE 2023)' },
  { re: /\bFBI\b|Crime Data Explorer/i, can: 'yes_verified', fields: 'FBI CDE API (api.data.gov key via X-Api-Key header, read in-process only) /summarized/state/NE/<offense>?from=MM-YYYY&to=MM-YYYY&type=counts: offenses.actuals (counts), populations.population, populations.participated_population (covered population), tooltips[Percent of Population Coverage]; /agency/byStateAbbr/NE: ori, is_nibrs, nibrs_start_date. Nebraska population coverage by year 2010-2024: 93-97% except 2021 73.3% and 2023 84.9%', route: 'https://api.usa.gov/crime/fbi/cde/<endpoint> (key header); no /participation/* endpoint exists (404)', ev: 'live API responses read 2026-12-25 (the 503s of earlier today cleared)', ifNot: 'a reported count is a lower bound where coverage is below 100%: do not call it exact_count without the coverage figure' },
  { re: /Medicaid|Medicare|\bCMS\b/i, can: 'unknown', route: 'data.medicaid.gov / data.cms.gov dataset APIs: counts are published, but the API metadata pages were script-only and could not be read', ev: 'pages unreadable 2026-12-25', ifNot: 'rates and shares stay unset until numerator and denominator are carried' },
  { re: /Vital Statistics|NCHS|WONDER|NVSS/i, can: 'unknown', route: 'CDC WONDER (API) and data.cdc.gov NCHS datasets publish death and birth counts (suppressed under 10 or 20); the dataset-specific fields were not read', ev: 'NVSS page read 2026-12-25 (state-run registration; completeness not stated)', ifNot: 'leave unset' },
];

const rows = [['series', 'source_family', 'source', 'unit', 'basis', 'field_missing', 'staged_rows', 'staged_share_with_field', 'shard_rows', 'shard_share_with_field', 'action', 'source_can_supply', 'api_route', 'api_fields_verified', 'evidence', 'if_not_available']];
const ri = rows[0].indexOf('api_route'); // api_fields_verified goes right after api_route
const sum = { total: 0, carry_from_staged: 0, repull_candidate: 0, check_source_rows: 0, byCan: {} };
const share = (a, n) => (n ? (a / n).toFixed(2) : '');
for (const c of E.carry) {
  const e = reg[c.id] ?? {}; const src = e.source ?? ''; const s = staged.get(c.id); const h = shard.get(c.id);
  const fields = c.basis === 'counts' ? ['numerator', 'denominator'] : c.basis === 'se' ? ['se'] : ['moe'];
  const has = (d, f) => (d ? (f === 'moe' || f === 'se' ? d.moe : f === 'numerator' ? d.num : d.den) / (d.n || 1) : 0);
  const missingStaged = s ? fields.filter(f => has(s, f) < 0.5) : fields;
  // staged-audit skips staged files already folded into the shards, so 'no staged rows' does not mean the source rows lack the field. v1 shards keep moe in the row extra (so a moe
  // missing from the shard rows was missing from the source rows), but drop numerator, denominator and se: for those the SOURCE rows (the folded geo_indicators_*.json) must be checked.
  const shardLacksMoe = h && fields.includes('moe') && has(h, 'moe') < 0.5;
  const action = s ? (missingStaged.length ? 'repull_candidate' : 'carry_from_staged') : (shardLacksMoe ? 'repull_candidate' : fields.includes('moe') ? 'check_source_rows' : 'check_source_rows');
  const route = ROUTES.find(r => (r.re.test(src) || r.re.test(c.id)) && (!r.idRe || r.idRe.test(c.id)));
  const can = action === 'carry_from_staged' ? 'n/a (staged rows carry it)' : (route?.can ?? 'unknown');
  const srcFiles = (e.files ?? []).join(' ');
  const fam = (E.evidence[c.id]?.rule) ?? '';
  rows.push([c.id, fam, src.slice(0, 80), e.unit ?? '', c.basis, (action === 'carry_from_staged' ? [] : action === 'check_source_rows' ? fields : missingStaged).join('+'), s?.n ?? 0, s ? share(Math.max(s.moe, Math.min(s.num, s.den)), s.n) : '', h?.n ?? 0, h ? share(Math.max(h.moe, Math.min(h.num, h.den)), h.n) : '',
    action, can, action === 'carry_from_staged' ? 'stat-datawriter carries the staged row field into the shard (v2 columns)' : action === 'check_source_rows' ? `read the folded source rows first (${srcFiles || 'registry lists no source file for this id: find the geo_indicators_*.json that holds it'}): if they carry ${fields.join('+')} datawriter carries it; if not, re-pull via: ${route?.route ?? 'no route established for this source'}` : (route?.route ?? 'no route established for this source'), action === 'carry_from_staged' ? '' : (route?.ev ?? ''),
    action === 'carry_from_staged' ? '' : (route?.ifNot ?? (can === 'yes_verified' || can === 'yes_unverified' ? 'if the pull lacks the field: set precision_basis unknown (unset) or source_publishes_none, never a guessed value' : 'leave precision_basis unset (unknown) and flag'))]);
  rows[rows.length - 1].splice(ri + 1, 0, action === 'carry_from_staged' ? '' : (route?.fields ?? ''));
  sum.total++; sum[action]++; if (action !== 'carry_from_staged') sum.byCan[can] = (sum.byCan[can] ?? 0) + 1;
}
const csv = (rr) => rr.map(r => r.map(x => (typeof x === 'string' && /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'precision-repull-candidates.csv'), csv(rows));
console.log(JSON.stringify(sum));
