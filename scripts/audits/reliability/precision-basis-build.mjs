#!/usr/bin/env node
/**
 * precision-basis-build.mjs (topic-reliability). Decides the registry field `precision_basis` for every indicator that has none, ONLY from evidence:
 *   data       the rows themselves carry a margin of error / numerator + denominator (ledger columns written by audit.mjs and staged-audit.mjs)
 *   definition the registry definition (written by the topic session from the source documentation) states the confidence interval, margin of error or standard error
 *   family     the source's published methodology, one rule per source family (RULES below: agency, documentation URL, what it states)
 * Anything not established stays UNSET (unknown on the site, flagged) and is listed with the question its owner must answer. Nothing is guessed.
 * Vocabulary (decided by main): moe | se | counts | exact_count | modeled | source_publishes_none
 *
 *   node scripts/audits/reliability/precision-basis-build.mjs [--dir <fix-reports dir with the ledgers>]
 * Writes: scripts/audits/reliability/precision-basis.generated.json   { id: basis }   (what stat-datawriter's registry builder applies; a manifest value wins)
 *         <dir>/precision-basis-evidence.json                          per id: basis, tier, rule, evidence; rules summary; unresolved with owner question; carry list
 *         <dir>/precision-basis-carry-list.md                          the fields stat-datawriter must carry into shards / rows, per series
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const dir = arg('dir', path.join(ROOT, 'reports', 'reliability'));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const BASES = ['moe', 'se', 'counts', 'exact_count', 'modeled', 'source_publishes_none'];

// ── the series-level rule: counts and amounts from a complete count are exact; rates, shares and ratios built from them need the counts carried
const COUNT_UNITS = new Set(['count', 'usd']);
const RATE_UNITS = new Set(['percent_0_100', 'proportion', 'rate', 'rate_per_100k', 'ratio']);
const fromCounts = (unit) => (COUNT_UNITS.has(unit) ? 'exact_count' : RATE_UNITS.has(unit) ? 'counts' : null);

const ADMIN = /FBI|Crime Data Explorer|Civil Rights Data|CRDC|\bNCES\b|IPEDS|Common Core of Data|IDEA Section 618|\bOSEP\b|\bRSA\b|NIEER|Nebraska DHHS|Child Care Licensing|Emergency Health Systems|HRSA|Plan and Provider Enumeration|NPPES|\bCMS\b|Centers for Medicare|Medicare|Medicaid|\bSSA\b|OASDI|SSI Recipients|\bHUD\b|Point-in-Time|Qualified Census Tracts|\bEPA\b|ECHO|Safe Drinking Water|Toxics Release|Unregulated Contaminant|Cleanups in My Community|Air Quality System|OpenFEMA|NOAA NCEI Storm|Bureau of Justice Statistics|Census of Jails|Juvenile Justice and Delinquency|\bEAC\b|Election Administration|SAMHSA|NCHS|CDC WONDER|NVSS|VSRR|Vera Institute|Open Policing|Police Department|Home Mortgage Disclosure|HMDA|Equal Employment Opportunity|\bEEO-1\b/i;

const CMS_STATEMENT = /administrative|T-MSIS|\bTAF\b|reported (by|to)\b[^.]{0,40}CMS|enrolled in|enrollment|beneficiaries (enrolled|with|who)|claims|expenditures?|CMS-64|CMS-372|payments?/i;
const D = (agency, doc, url, says) => ({ agency, doc, url, says });

// RECON: per-series decisions from the 2026-12-25 reconcile of the carry list against the sources (fix-reports/precision-32-reconcile.csv). Each rests on something read this session:
// the live Census API (B01003_001M is -555555555 for Nebraska: a controlled total has no margin), the registry definition (EPA 90th-percentile compliance statistic, ACS-times-exposure
// derivation) and the ACS table lists (no race iteration of the ratio-of-income-to-poverty table). basis null = leave UNSET (flagged with the question).
const RECON = {
  'population.nebraska_total_2023': { basis: 'source_publishes_none', tier: 'family', v: 'api', agency: 'U.S. Census Bureau', doc: 'ACS 5-year API, B01003_001M read live for Nebraska 2023', url: 'https://api.census.gov/data/2023/acs/acs5', claim: 'B01003_001M = -555555555: the total is controlled to the population estimates and has no margin of error' },
  'nea_env_lead_p90_max': { basis: 'source_publishes_none', tier: 'definition', v: 'definition', agency: 'EPA SDWIS (ECHO bulk download)', doc: 'registry definition of the series', url: '', claim: 'the highest system-reported 90th-percentile tap-sample concentration in a county: a compliance statistic with no sampling interval in the source' },
  'nea_env_water_copper_p90_max': { basis: 'source_publishes_none', tier: 'definition', v: 'definition', agency: 'EPA SDWIS (ECHO bulk download)', doc: 'registry definition of the series', url: '', claim: 'the highest system-reported 90th-percentile tap-sample concentration in a county: a compliance statistic with no sampling interval in the source' },
  'nea_env_pm25_exposure_by_race': { basis: 'modeled', tier: 'decision', v: 'decision', agency: 'topic-reliability decision (derived series)', doc: 'registry source: ACS race-iteration tract counts x published tract exposure values', url: '', claim: 'a product of an ACS count and a modeled exposure surface; no published margin exists for the product' },
  'nea_sj_acs_pct_deep_poverty': { basis: null, why: 'deep poverty by race has no published ACS race-iteration cell (C17002 has no race iterations; B17001 and B17020 split only below and at or above poverty) and the generator is not in the repo', ask: 'owner: supply the source table or the microdata method; until then the series has no declared precision' },
  'nea_sj_acs_pct_elder_poverty': { basis: null, why: 'no candidate ACS formula reproduces the served values (AIAN: the B17001 formula gives 19.6, the series serves 23.62; stat-census 2026-12-25)', ask: 'owner: confirm the served definition and source for the 65+ poverty rate; until then no precision is declared' },
  'jail_rate': { basis: null, why: 'BJS count table and the population denominator are not carried and the BJS table was not read', ask: 'owner: carry the prisoner count and the population denominator, then set counts' },
  'justice.jail': { basis: null, why: 'BJS count table and the population denominator are not carried and the BJS table was not read', ask: 'owner: carry the prisoner count and the population denominator, then set counts' },
};
export const RULES = [
  { id: 'nea', test: (s) => /National Equity Atlas/i.test(s), basis: () => 'source_publishes_none',
    ev: D('PolicyLink / USC ERI, National Equity Atlas', 'Data and methodology', 'https://nationalequityatlas.org/about', 'values are calculated by PolicyLink from IPUMS ACS microdata; no margin of error or standard error is published with them') },
  { id: 'sae', test: (s, id) => /Small Area (Health Insurance|Income and Poverty)|\bSAHIE\b|\bSAIPE\b|Model Estimates of Poverty in Schools/i.test(s), basis: () => 'modeled',
    ev: D('U.S. Census Bureau SAHIE / SAIPE / MEPS', 'Small-area model estimates', 'https://www.census.gov/programs-surveys/sahie.html', 'model-based estimates that combine ACS with administrative records; published with model confidence intervals, not as observed counts') },
  { id: 'places', test: (s) => /CDC PLACES|PLACES: Local Data|500 Cities/i.test(s), basis: () => 'modeled',
    ev: D('CDC PLACES', 'PLACES methodology', 'https://www.cdc.gov/places/methodology/index.html', 'multilevel regression and poststratification model estimates, published with 95% confidence limits') },
  { id: 'vehss', test: (s) => /Vision and Eye Health Surveillance/i.test(s), basis: () => 'modeled',
    ev: D('CDC VEHSS', 'VEHSS modeled estimates', 'https://www.cdc.gov/vision-health-data/', 'composite modeled estimates (the registry definition names them modeled)') },
  { id: 'nchs-modeled-teen', test: (s, id) => /teen birth rates/i.test(s) && /modeled/i.test(id), basis: () => 'modeled',
    ev: D('CDC NCHS', 'Teen birth rates for U.S. counties, Bayesian small-area model', 'https://www.cdc.gov/nchs/data-visualization/teen-births/', 'county teen birth rates are model-based (the series id names it modeled)') },
  { id: 'airtox', test: (s, id) => /AirToxScreen|Air Toxics/i.test(s) || /^nea_env_airtox/.test(id), basis: () => 'modeled',
    ev: D('U.S. EPA AirToxScreen', 'AirToxScreen methods', 'https://www.epa.gov/AirToxScreen', 'concentrations and cancer risk are modeled from emissions inventories (no sampling); published without interval') },
  { id: 'pep', test: (s) => /Population Estimates Program/i.test(s), basis: () => 'modeled',
    ev: D('U.S. Census Bureau PEP', 'Census API variables list for the PEP population dataset', 'https://api.census.gov/data/2019/pep/population/variables.json', 'the dataset has the population variable (POP) and no margin-of-error or standard-error variable; the series definitions name the values modeled estimates') },
  { id: 'qwi-j2j', test: (s) => /Quarterly Workforce Indicators|Job-to-Job Flows/i.test(s), basis: () => 'source_publishes_none',
    ev: D('U.S. Census Bureau LEHD', 'LEHD data page', 'https://lehd.ces.census.gov/data/', 'tabulated, modeled administrative data, not a probability sample: no sampling error measure applies or is published') },
  { id: 'lodes', test: (s) => /LEHD Origin-Destination|LODES/i.test(s), basis: () => 'source_publishes_none',
    ev: D('U.S. Census Bureau LEHD', 'LEHD data page', 'https://lehd.ces.census.gov/data/', 'tabulated, modeled administrative data, not a probability sample: no sampling error measure applies or is published') },
  { id: 'mixed-derived', test: (s) => (/\b(SSA|CMS|Medicare)\b[^]*(Census Bureau ACS|American Community Survey)|Census Bureau ACS[^]*\b(SSA|CMS)\b/i.test(s) && !/^U\.S\. Census Bureau, American Community/i.test(s)) || (/^(U\.S\. )?(EPA|Environmental Protection|CDC|HRSA|SSA|CMS|Centers for Medicare|HUD|FEMA|FBI|Bureau of Justice|NOAA|National Equity Atlas)/i.test(s) && /\bACS\b|American Community Survey/i.test(s)), basis: () => null,
    stop: true, note: 'a rate whose numerator is an administrative count and whose denominator is an ACS estimate: the precision is the ACS denominator margin, which the series does not carry', ask: 'carry the ACS denominator MOE and the numerator count, then choose moe (denominator-driven) or counts' },
  { id: 'acs', test: (s) => /American Community Survey|\bACS\b|\bacs[15]\b/i.test(s), basis: () => 'moe',
    ev: D('U.S. Census Bureau ACS', 'Census API variable metadata: B01001_001M is the MARGIN_OF_ERROR attribute of B01001_001E; ACS General Handbook', 'https://api.census.gov/data/2023/acs/acs5/variables/B01001_001M.json', 'each estimate variable (E) has a margin-of-error variable (M); derived estimates take margins from the handbook formulas') },
  { id: 'abs-sbo', test: (s) => /Annual Business Survey/i.test(s), basis: () => 'moe',
    ev: D('U.S. Census Bureau ABS', 'ABS methodology: relative standard errors', 'https://www.census.gov/programs-surveys/abs/technical-documentation/methodology.html', 'the ABS publishes a relative standard error (RSE) for each estimate; a margin follows as 1.645 x RSE x estimate') },
  { id: 'decennial', test: (s, id) => /Decennial|PL 94-171|\bDHC\b|Redistricting|Census 20(10|20)/i.test(s) || /^(dec_|cen_)/.test(id), basis: (u) => (u === 'years' || u === 'ratio' ? 'exact_count' : fromCounts(u)),
    ev: D('U.S. Census Bureau Decennial Census', 'Census 2020 DHC / PL 94-171 technical documentation', 'https://www.census.gov/programs-surveys/decennial-census/decade/2020/planning-management/release/about-2020-data-products.html', 'a complete count with no sampling error (2020 adds disclosure-avoidance noise to small cells)') },
  { id: 'cbp-nes', test: (s) => /County Business Patterns/i.test(s), basis: (u) => fromCounts(u),
    ev: D('U.S. Census Bureau Business Register', 'CBP / NES methodology', 'https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html', 'administrative-records based counts with no sampling error (noise infusion protects small cells)') },
  { id: 'naep-exclusion', test: (s) => /NAEP Technical Documentation|Sample Design: weighted student response and exclusion/i.test(s), basis: () => 'source_publishes_none',
    ev: D('NCES NAEP technical documentation tables (participation and exclusion rates)', 'topic-education pipeline note (build_naep.mjs reliability_note)', 'https://nces.ed.gov/nationsreportcard/tdw/', 'the exclusion and participation rates are published to two decimals in the technical-documentation tables without a standard error, count or sample size (the Data Service API has no such statistic)') },
  { id: 'dhds', test: (s, id) => /Disability and Health Data System|k62p-6esq/i.test(s) || /^dd\.dhds\./.test(id), basis: () => 'moe',
    ev: D('CDC Disability and Health Data System (data.cdc.gov k62p-6esq)', 'dataset schema and Nebraska rows read 2026-12-25', 'https://data.cdc.gov/resource/k62p-6esq.json', 'columns low_confidence_limit and high_confidence_limit (95% CI), number, weightednumber; there is no standard-error column; 10,836 of 11,712 Nebraska rows carry the limits (the rest are suppressed)') },
  { id: 'naep', test: (s) => /National Assessment of Educational Progress|\bNAEP\b/i.test(s), basis: () => 'se',
    ev: D('NCES NAEP', 'NAEP Data Explorer and technical documentation', 'https://nces.ed.gov/nationsreportcard/', 'every NAEP estimate is published with a standard error (jackknife variance, complex sample design)') },
  { id: 'life-tables', test: (s) => /Life Tables|Life Expectancy Estimates Project|USALEEP/i.test(s), basis: () => 'se',
    ev: D('CDC NCHS', 'U.S. State Life Tables / USALEEP', 'https://www.cdc.gov/nchs/nvss/life-expectancy.htm', 'life expectancy is published with a standard error of e(x)') },
  { id: 'brfss-prevalence', test: (s) => /BRFSS Prevalence Data/i.test(s), basis: () => 'moe',
    ev: D('CDC BRFSS Prevalence and Trends Data (data.cdc.gov dttw-5yxu)', 'dataset columns Confidence_limit_Low, Confidence_limit_High, Sample_Size', 'https://data.cdc.gov/d/dttw-5yxu', 'each estimate is published with 95% confidence limits and the sample size') },
  { id: 'prams', test: (s) => /Pregnancy Risk Assessment Monitoring/i.test(s), basis: () => 'moe',
    ev: D('CDC PRAMS / PRAMStat', 'PRAMStat on data.cdc.gov', 'https://www.cdc.gov/prams/', 'weighted percentages are published with 95% confidence limits (the registry definition says so)') },
  { id: 'survey-by-definition', test: (s) => /Disability and Health Data System|National Survey of Children|Current Population Survey|Chronic Disease Indicators|County Health Rankings|BRFSS|Behavioral Risk Factor|Health Interview Survey|Environmental Public Health Tracking|KIDS COUNT|Kids Count|KidsCount|Opportunity Atlas|College Scorecard|EDFacts|ED Data Express|Nebraska Department of Education|ALICE|Breastfeeding|Nutrition, Physical Activity/i.test(s),
    basis: (u, def) => (/confidence (interval|limit)|\b95% CI\b|margin of error|\bMOE\b/i.test(def) ? 'moe' : /standard error/i.test(def) ? 'se' : null),
    ev: D('survey sources named in the series definition', 'registry definition written from the source documentation', '', 'the definition states that the source publishes confidence limits, a margin of error or a standard error'),
    stop: true, note: 'a survey or compiled source: its precision is established only when the series definition states it', ask: 'confirm from the source documentation whether it publishes a CI, MOE or SE (or counts) and say so in the series definition and precision_basis' },
  { id: 'uscs', test: (s) => /U\.S\. Cancer Statistics|\bUSCS\b/i.test(s), basis: (u) => fromCounts(u),
    ev: D('CDC U.S. Cancer Statistics (NPCR + SEER)', 'USCS Data Visualizations Tool technical notes', 'https://www.cdc.gov/united-states-cancer-statistics/technical-notes/', 'registry case counts (counts below 16 suppressed) and rates computed from counts and population; counts are published with the rates') },
  { id: 'nces-universe', test: (s) => /Common Core of Data|IPEDS/i.test(s), basis: (u, def) => ((RATE_UNITS.has(u) && /\bACS\b|American Community Survey/i.test(def)) ? null : fromCounts(u)),
    ev: D('NCES Common Core of Data / IPEDS', 'nces.ed.gov/ccd and nces.ed.gov/ipeds', 'https://nces.ed.gov/ccd/', 'CCD is a comprehensive annual database of all public elementary and secondary schools and districts; IPEDS gathers data from every institution that participates in federal student aid: universes, not samples; shares are computed from the published counts') },
  { id: 'admin-confirmed', test: (s) => /Census of Jails|Prisoners in \d{4}|National Prisoner Statistics|Home Mortgage Disclosure|\bHMDA\b|OpenFEMA|Safe Drinking Water/i.test(s), basis: (u, def) => ((RATE_UNITS.has(u) && /\bACS\b|American Community Survey/i.test(def)) ? null : fromCounts(u)),
    ev: D('BJS Census of Jails and National Prisoner Statistics; CFPB HMDA; FEMA OpenFEMA; EPA SDWIS', 'bjs.ojp.gov data collections, consumerfinance.gov/data-research/hmda, fema.gov/about/openfema/data-sets, epa.gov SDWIS federal reporting', 'https://bjs.ojp.gov/data-collection/census-jails', 'complete enumerations or mandatory reporting universes (all local jails; all state prison systems; covered lenders; all declarations; states report all regulated water systems) with no sampling error; shares are computed from the published counts') },
  { id: 'admin', test: (s) => ADMIN.test(s), basis: (u, def) => ((RATE_UNITS.has(u) && /\bACS\b|American Community Survey/i.test(def)) ? null : fromCounts(u)),
    ev: D('administrative and complete-count sources, NOT yet confirmed from an official page this session (FBI, NCES, CRDC, IPEDS, IDEA, CMS, SSA, HUD, EPA, FEMA, NOAA, HRSA, state agencies, NCHS vital records)', 'each agency\'s data documentation: reports every unit of the universe (all agencies, schools, institutions, licensed facilities, certificates)', '', 'a complete count or amount has no sampling error; a rate, share or ratio is computed from counts that the source publishes, so its precision is fixed by carrying numerator and denominator'),
    note: 'rate or share whose denominator is an ACS estimate, or a unit this rule does not cover', ask: 'carry the exact counts (numerator and denominator) and the denominator source, then set counts' },
];
const BEA_NOAA_NONE = [
  { id: 'composite-index', test: (s) => /National Risk Index|Environmental Justice Index|Social Vulnerability/i.test(s), basis: () => 'modeled',
    ev: D('FEMA National Risk Index; CDC/ATSDR Environmental Justice Index and Social Vulnerability Index', 'main decision 2026-12-25: composite indexes are modeled', '', 'derived composite scores and expected-loss values computed from many inputs; classed as modeled estimates by decision (source pages not read this session)') },
  { id: 'fbi', test: (s) => /\bFBI\b|Crime Data Explorer/i.test(s), basis: () => null, stop: true,
    note: 'FBI participation and NIBRS transition make coverage incomplete, so a definition alone does not establish a complete count; the FBI Crime Data API returned HTTP 503 (agency and participation endpoints) on 2026-12-25, so coverage fields could not be checked', ask: 'confirm agency participation/coverage per year (CDE agency and participation endpoints) before setting exact_count or counts' },
  { id: 'cms-definition', test: (s) => /Medicaid|Medicare|\bCMS\b|Centers for Medicare/i.test(s) && !/Census Bureau ACS|American Community Survey/i.test(s), stop: true,
    match: (def) => (def.match(CMS_STATEMENT) ?? [null])[0],
    basis: (u, def) => ((u === 'count' || u === 'usd' || u === 'years' || u === 'ratio') && CMS_STATEMENT.test(def) ? 'exact_count' : null),
    ev: D('CMS Medicaid / Medicare administrative data', 'the series definition states administrative or enrollment/claims counts (main decision 2026-12-25: accepted for counts, amounts, medians and ratios of administrative totals only)', '', 'definition-stated, not source-page-verified'),
    note: 'a CMS rate or share is only classifiable when numerator and denominator are carried, and a series whose definition makes no administrative or complete-count statement is not accepted', ask: 'carry numerator and denominator (then counts) or add the administrative-records statement to the series definition' },
  { id: 'composite-none', test: (s, id) => /U\.S\. Drought Monitor|Map of Radon Zones|ALICE Research/i.test(s) || /radon/i.test(id), basis: () => 'source_publishes_none',
    ev: D('FEMA NRI / CDC / EPA / USDM / United For ALICE', 'each product\'s technical documentation', '', 'derived composite scores, expert-authored maps or thresholds; no margin of error is published') },
];
RULES.unshift(...BEA_NOAA_NONE);

// verification of each rule's claim, from the fact-check done this session (official pages read by the web-fetch subagents, Census API variable metadata, data.cdc.gov dataset schemas):
//   fetched | api | definition  -> applied (written to precision-basis.generated.json)
//   not_verified                -> PENDING: computed and listed in precision-basis-evidence.json (pending), NOT applied until the claim is confirmed from an official page
const VERIF = {
  'composite-index': 'decision', 'naep-exclusion': 'definition', dhds: 'fetched', fbi: 'n/a', 'cms-definition': 'definition', 'composite-none': 'not_verified', nea: 'not_verified', sae: 'fetched', 'admin-confirmed': 'fetched', places: 'fetched', vehss: 'definition', 'nchs-modeled-teen': 'definition', airtox: 'not_verified',
  pep: 'api', 'qwi-j2j': 'fetched', lodes: 'fetched', 'mixed-derived': 'n/a', acs: 'api', 'abs-sbo': 'fetched', decennial: 'fetched', 'cbp-nes': 'fetched',
  naep: 'fetched', 'life-tables': 'not_verified', 'brfss-prevalence': 'fetched', prams: 'fetched', 'survey-by-definition': 'definition', uscs: 'fetched', 'nces-universe': 'fetched', admin: 'not_verified',
};
for (const R of RULES) R.v = VERIF[R.id] ?? 'not_verified';

// ── data evidence from the ledgers (rows that carry the precision field)
const parse = (txt) => { const lines = txt.trim().split('\n'); const head = lines[0].replace(/\r$/, '').split(','); return lines.slice(1).map(l => { const cells = []; let cur = ''; let q = false; for (const ch of l.replace(/\r$/, '')) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; } cells.push(cur); return Object.fromEntries(head.map((h, i) => [h, cells[i]])); }); };
// A series can be in the shards AND in its staged files (the shards are folded from them): the same rows, so the two are never added; the better coverage of the two counts.
const data = new Map(); // id -> { sh: { n, moe, num, den }, st: { n, moe, num, den } }
const addData = (id, origin, n, moe, num, den) => { const d = data.get(id) ?? {}; const o = d[origin] ?? { n: 0, moe: 0, num: 0, den: 0 }; o.n += n; o.moe += moe; o.num += num; o.den += den; d[origin] = o; data.set(id, d); };
const cover = (d, f) => { let best = 0; let n = 0; for (const o of Object.values(d ?? {})) { n = Math.max(n, o.n); if (o.n >= 1) best = Math.max(best, (f === 'cnt' ? Math.min(o.num, o.den) : o[f]) / o.n); } return { share: best, n }; };
const led = path.join(dir, 'reliability-ledger.csv');
if (fs.existsSync(led)) { const rows = parse(fs.readFileSync(led, 'utf8')); if (rows[0] && 'n_with_moe' in rows[0]) for (const r of rows) addData(r.series, 'sh', +r.n_values, +r.n_with_moe, +r.n_with_numerator, +r.n_with_denominator); else console.error('ledger has no n_with_moe columns: run audit.mjs first (data evidence skipped for shard series)'); }
const stg = path.join(dir, 'staged-reliability-series.csv');
if (fs.existsSync(stg)) for (const r of parse(fs.readFileSync(stg, 'utf8'))) addData(r.series, 'st', +r.n_values, +r.rows_with_moe, +r.rows_with_numerator, +r.rows_with_denominator);

// the earlier heuristic override (scripts/data-quality/precision-basis.json: values taken from my first CSV's asks, not from evidence) is already applied to the registry: those ids
// are decided again here; a value owned by a topic manifest is never touched
let OLD = {}; try { OLD = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'precision-basis.json'), 'utf8')); } catch { /* none */ }
const manIds = new Set(); const manDir = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
for (const f of fs.readdirSync(manDir).filter(x => x.endsWith('_indicator_metadata.json'))) { try { for (const [id, m] of Object.entries(JSON.parse(fs.readFileSync(path.join(manDir, f), 'utf8')))) if (m?.precision_basis) manIds.add(id); } catch { /* skip */ } }
const heuristic = (id, e) => !manIds.has(id) && OLD[id] != null && OLD[id] === e.precision_basis;

// ── decide
const out = {}; const evidence = {}; const unresolved = []; const conflicts = []; const pending = {};
const ruleCount = {};
for (const [id, e] of Object.entries(reg)) {
  if (manIds.has(id)) continue; // a topic manifest owns this value; every other id is decided here from evidence, whatever the registry holds (it may hold a value from an earlier build of this very file)
  const src = e.source ?? ''; const def = `${e.definition ?? ''} ${e.reviewNote ?? ''}`; const unit = e.unit ?? '';
  const d = data.get(id);
  let basis = null; let tier = null; let ev = null; let ruleId = null; let why = null; let ask = null;
  { const rc = RECON[id]; if (rc) { if (rc.basis) { basis = rc.basis; tier = rc.tier; ruleId = 'reconcile'; ev = { ...D(rc.agency, rc.doc, rc.url, rc.claim), verification: rc.v }; } else { why = rc.why; ask = rc.ask; } } }
  for (const R of (RECON[id] ? [] : RULES)) {
    if (!R.test(src, id)) continue;
    ruleId = R.id;
    const b = R.basis(unit, def);
    if (b && R.v === 'not_verified' && !((R.id === 'airtox' || R.id === 'nchs-modeled-teen') && /model/i.test(def))) { pending[id] = { basis: b, rule: R.id, evidence: R.ev, why: 'the claim behind this rule was not confirmed from an official page this session' }; break; } // a held decision is final: no later, more general rule may override it
    if (b) { basis = b; tier = (R.id === 'survey-by-definition' || R.id === 'cms-definition') ? 'definition' : R.id === 'composite-index' ? 'decision' : 'family'; ev = { ...R.ev, verification: R.id === 'cms-definition' ? 'definition-stated, not source-page-verified' : R.v, ...(R.match ? { matched: R.match(def) } : {}) }; break; }
    why = R.note ?? `the ${R.id} rule does not apply to unit '${unit || 'unspecified'}'`; ask = R.ask ?? null;
    if (R.stop) break; // the source is known to need per-series evidence: no later family rule may decide it
  }
  // data evidence: the rows themselves carry the field (the classifier trusts it first, so it is the strongest evidence)
  const dm = cover(d, 'moe'); const dc = cover(d, 'cnt');
  if (d && dm.n >= 20) {
    if (dm.share >= 0.5 && basis !== 'modeled') { if (basis && basis !== 'moe') conflicts.push({ id, rule: ruleId, ruleBasis: basis, dataBasis: 'moe', share: +dm.share.toFixed(2) }); basis = 'moe'; tier = 'data'; ev = D('the series\' own rows', 'ledger columns written by audit.mjs / staged-audit.mjs', '', `${(100 * dm.share).toFixed(0)}% of its rows carry a margin of error`); }
    else if (!basis && dc.share >= 0.5) { basis = 'counts'; tier = 'data'; ev = D('the series\' own rows', 'ledger columns written by audit.mjs / staged-audit.mjs', '', `${(100 * dc.share).toFixed(0)}% of its rows carry numerator and denominator`); }
  }
  if (basis) { out[id] = basis; evidence[id] = { basis, tier, rule: ruleId, evidence: ev }; ruleCount[`${tier}:${ruleId ?? 'rows'}`] = (ruleCount[`${tier}:${ruleId ?? 'rows'}`] ?? 0) + 1; }
  else if (pending[id]) { /* computed, held back: listed under pending */ }
  else unresolved.push({ id, source: src.slice(0, 90), unit, domain: e.domain, hidden: !!e.hidden, why: why ?? (src ? 'no documented precision rule for this source, and the rows do not carry the field' : 'no source recorded'), ask: ask ?? (src ? 'owner: confirm from the source documentation which of moe | se | counts | exact_count | modeled | source_publishes_none applies, and carry the field' : 'owner: register the source of this series first') });
}
for (const b of Object.values(out)) if (!BASES.includes(b)) throw new Error(`bad basis ${b}`);

fs.writeFileSync(path.join(ROOT, 'scripts', 'audits', 'reliability', 'precision-basis.generated.json'), JSON.stringify(Object.fromEntries(Object.entries(out).sort()), null, 1) + '\n');

// retract: ids the earlier heuristic file (scripts/data-quality/precision-basis.json, built from my first CSV, which held asks, not evidence) set but nothing here supports
const retractIds = new Set([...Object.keys(OLD).filter((id) => !manIds.has(id) && out[id] !== OLD[id]), ...Object.keys(reg).filter((id) => reg[id].precision_basis && !manIds.has(id) && out[id] !== reg[id].precision_basis)]);
// retract = every non-manifest value the registry (or the earlier heuristic file) holds that this evidence does not support or contradicts: remove or replace at the next registry build
const retract = [...retractIds].map((id) => ({ id, was: reg[id]?.precision_basis ?? OLD[id], evidenceSays: out[id] ?? null, pendingBasis: pending[id]?.basis ?? null }));

// carry list: what each series must carry for the classifier (moe | se | counts) and whether the rows already do
const carry = [];
// effective basis = what this pass establishes, else what the manifests / registry already carry (those ids were missing from the carry list before 2026-12-25)
const effective = { ...Object.fromEntries(Object.entries(reg).filter(([, e]) => e.precision_basis).map(([id, e]) => [id, e.precision_basis])), ...out };
for (const u of unresolved) if (!manIds.has(u.id)) delete effective[u.id]; // left unset by this pass (e.g. the four reconcile ids): not owed a field
for (const [id, b] of Object.entries(effective)) {
  if (!['moe', 'se', 'counts'].includes(b)) continue;
  const d = data.get(id);
  const has = b === 'moe' ? cover(d, 'moe').share >= 0.5 : b === 'counts' ? cover(d, 'cnt').share >= 0.5 : false;
  if (!has) carry.push({ id, basis: b, source: (reg[id]?.source ?? '').slice(0, 70), unit: reg[id]?.unit, n_values: Math.max(d?.sh?.n ?? 0, d?.st?.n ?? 0), rows_with_moe: Math.max(d?.sh?.moe ?? 0, d?.st?.moe ?? 0), rows_with_numerator: Math.max(d?.sh?.num ?? 0, d?.st?.num ?? 0), rows_with_denominator: Math.max(d?.sh?.den ?? 0, d?.st?.den ?? 0), carry: b === 'counts' ? 'numerator, denominator (v2 columns num, den)' : b === 'se' ? 'se (standard error in the value unit; v2 column moe with moe_level or row field se)' : 'moe (+ moe_level), v2 column moe' });
}
const byBasis = {}; for (const b of Object.values(out)) byBasis[b] = (byBasis[b] ?? 0) + 1;
const visible = (id) => !reg[id]?.hidden;
const summary = { generated: new Date().toISOString().slice(0, 10), registryIds: Object.keys(reg).length, alreadyHadBasis: manIds.size, established: Object.keys(out).length, byBasis, unresolved: unresolved.length, unresolvedVisible: unresolved.filter(u => !u.hidden).length, pendingConfirmation: Object.keys(pending).length, pendingVisible: Object.keys(pending).filter(visible).length, establishedVisible: Object.keys(out).filter(visible).length, conflicts: conflicts.length, retract: retract.length, carry: carry.length, rules: ruleCount };
const rulesDoc = RULES.map((R) => ({ id: R.id, evidence: R.ev ?? null, note: R.note ?? null }));
fs.writeFileSync(path.join(dir, 'precision-basis-evidence.json'), JSON.stringify({ summary, rules: rulesDoc, conflicts, retract, unresolved, pending, carry, evidence }, null, 1));

const md = [`# precision_basis: evidence-backed registry values and what to carry (generated ${summary.generated} by topic-reliability)\n`,
  `Registry ${summary.registryIds} ids; ${summary.alreadyHadBasis} already carry a basis (manifests / registry builder); this pass establishes ${summary.established} more (${summary.establishedVisible} visible): ${Object.entries(byBasis).map(([k, v]) => `${k} ${v}`).join(', ')}. ${summary.pendingConfirmation} more (${summary.pendingVisible} visible) are computed but PENDING: the rule's claim was not confirmed from an official page this session, so they are not in the override file (precision-basis-evidence.json, key pending; a value moves into the override once someone confirms the cited source). ${summary.unresolved} stay UNSET (${summary.unresolvedVisible} visible): no evidence, flagged with the owner's question in precision-basis-evidence.json. Tiers: data (rows carry the field), definition (the series definition states it), family (the source's methodology; rule list with agency, document and URL in precision-basis-evidence.json).\n`,
  `Registry override file for stat-datawriter: scripts/audits/reliability/precision-basis.generated.json (flat id -> basis; a manifest value wins). ${summary.retract} ids of the earlier heuristic file scripts/data-quality/precision-basis.json have no evidence: drop them (list under "retract").\n`,
  `## Carry into shards / rows (${carry.length} series whose basis promises a field the rows do not carry yet)\n`];
const groups = new Map(); for (const c of carry) { const k = `${c.basis}|${c.source}`; const g = groups.get(k) ?? []; g.push(c); groups.set(k, g); }
for (const [k, g] of [...groups].sort((a, b) => b[1].reduce((x, c) => x + c.n_values, 0) - a[1].reduce((x, c) => x + c.n_values, 0)).slice(0, 60)) {
  const [b, s] = k.split('|'); md.push(`- \`${b}\` ${s || '(no source)'}: ${g.length} series, ${g.reduce((x, c) => x + c.n_values, 0).toLocaleString('en-US')} values; carry ${g[0].carry}. e.g. ${g.slice(0, 3).map(c => `\`${c.id}\``).join(', ')}`);
}
fs.writeFileSync(path.join(dir, 'precision-basis-carry-list.md'), md.join('\n') + '\n');
const csv = (rows) => rows.map(r => r.map(c => (typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'precision-basis-pending.csv'), csv([['series', 'visible', 'domain', 'unit', 'source', 'basis_if_confirmed', 'rule', 'official_source_to_confirm', 'what_to_confirm'],
  ...Object.entries(pending).map(([id, p]) => [id, reg[id]?.hidden ? 'no' : 'yes', reg[id]?.domain ?? '', reg[id]?.unit ?? '', (reg[id]?.source ?? '').slice(0, 90), p.basis, p.rule, p.evidence?.url || p.evidence?.doc || '', p.evidence?.says ?? ''])]));
fs.writeFileSync(path.join(dir, 'precision-basis-unresolved.csv'), csv([['series', 'visible', 'domain', 'unit', 'source', 'why', 'owner_question'],
  ...unresolved.map((u) => [u.id, u.hidden ? 'no' : 'yes', u.domain ?? '', u.unit, u.source, u.why, u.ask])]));
console.log(JSON.stringify(summary));
