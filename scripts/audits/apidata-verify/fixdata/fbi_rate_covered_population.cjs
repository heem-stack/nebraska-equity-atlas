'use strict';
/**
 * Package fbi_rate_covered_population: coverage-adjusted state all-race FBI arrest rates, new ids '<served rate id>_covered_pop'.
 * rate = arrests (served numerator: arrests reported by the reporting agencies, race-attributed sum) / (PEP total population x mean monthly Percent of Population Coverage) x 100,000.
 * Years with mean coverage < 99% only; suppression of the served row (Omaha PD non-reporting 2021-2023, coverage < 80%) carries over.
 */
const fs = require('fs'); const path = require('path');
const { http, round, row, writePackage, served } = require('./_common.cjs');
const B = 'https://cde.ucr.cjis.gov/LATEST';
const key = ['key', 'CENSUS_API_KEY'];
const rd = (f) => JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));

(async () => {
  const YEARS = Array.from({ length: 16 }, (_, i) => 2010 + i);
  // 1) coverage per year (counts endpoint, same query shape as the audit module so cached responses are reused)
  const cov = {}, monthly = {};
  for (const y of YEARS) {
    const c = await http.get(`${B}/arrest/state/NE/all`, { params: { from: `01-${y}`, to: `12-${y}`, type: 'counts' } });
    const v = Object.values((c.tooltips || {})['Percent of Population Coverage']?.Nebraska || {}).filter((x) => x != null);
    const act = Object.values((c.actuals || {})['Nebraska Arrests'] || {}).filter((x) => x != null);
    if (v.length !== 12) throw new Error('coverage months != 12 in ' + y);
    cov[y] = Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100;
    monthly[y] = act.reduce((a, b) => a + b, 0);
  }
  // 2) independent PEP total population (July 1)
  const pop = {};
  const a19 = await http.get('https://api.census.gov/data/2019/pep/charagegroups', { params: { get: 'POP,RACE,DATE_CODE', HISP: '0', AGEGROUP: '0', for: 'state:31' }, secretParam: key });
  for (const r of a19.slice(1)) { const dc = +r[2]; if (dc >= 3 && dc <= 12 && +r[1] === 0) pop[2007 + dc] = +r[0]; }
  for (let y = 2020; y <= 2025; y++) {
    const a = await http.get('https://api.census.gov/data/2025/pep/charv', { params: { get: 'POP,POPGROUP,MONTH', YEAR: String(y), AGE: '0000', SEX: '0', HISP: '0', for: 'state:31' }, secretParam: key });
    for (const r of a.slice(1)) if (r[2] === '7' && r[1] === '001') pop[y] = +r[0];
  }
  // 3) served rate rows (read-only) -> numerators
  const all = [...rd('geo_indicators_criminal_justice_fbi_cde_state_2025.json'), ...rd('geo_indicators_criminal_justice_fbi_cde_offense_state_2025.json')]
    .filter((r) => /^nea_cj_fbi_arrest(s_.+)?_rate_per100k$/.test(r.indicator_id) && r.race_group === 'all' && r.year >= 2010);
  const out = []; const audit = []; const tieNotes = new Set();
  for (const r of all) {
    const y = r.year; const c = cov[y];
    if (c === undefined || c >= 99) continue;
    if (r.denominator !== pop[y]) throw new Error(`served denominator ${r.denominator} != fresh PEP ${pop[y]} (${y})`);
    const servedCov = r.agency_population_coverage_pct ?? Number((/\(([\d.]+)% pop coverage\)/.exec(r.quality_flag || '') || [])[1]);
    if (!Number.isNaN(servedCov) && servedCov !== undefined && Math.abs(servedCov - c) > 0.0101) throw new Error(`served coverage ${servedCov} != fresh ${c} (${r.indicator_id} ${y})`);
    if (!Number.isNaN(servedCov) && servedCov !== c) tieNotes.add(`${y}: fresh mean ${c} vs served ${servedCov} (monthly mean is an exact .005 tie; the served 2-decimal value is used)`);
    const cv = Number.isNaN(servedCov) ? c : servedCov;
    const coveredPop = Math.round(pop[y] * cv / 100);
    const raw = r.suppressed ? null : round((r.numerator / coveredPop) * 1e5, 1);
    const isAllOffense = r.indicator_id === 'nea_cj_fbi_arrest_rate_per100k';
    const sup = !!r.suppressed;
    const flagParts = [`covered_population_basis;agency_population_coverage_pct=${cv};denominator=PEP_total_population_${pop[y]}_x_coverage`, 'numerator=arrests_reported_by_agencies_race_attributed_same_as_served_rate'];
    if (isAllOffense && monthly[y]) flagParts.push(`race_completeness_pct=${Math.round((1000 * r.numerator) / monthly[y]) / 10}_of_${monthly[y]}_total_reported_arrests`);
    if (sup) flagParts.push('suppressed_as_served_omaha_pd_not_reporting_or_coverage_lt80');
    out.push(row({ indicator_id: r.indicator_id + '_covered_pop', indicator: r.indicator.replace(/ residents of the same race/, ' residents of the covered population') + ', covered-population basis', domain: 'criminal_justice', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska', race_group: 'all', raceth_label: 'All', year: y, value: raw, unit: 'per_100k', numerator: r.numerator, denominator: coveredPop, suppressed: sup, suppression_reason: 'agency_not_reporting', quality_flag: flagParts.join(';'), source: 'FBI Crime Data Explorer (cde.ucr.cjis.gov/LATEST/arrest/state/NE/all?type=counts: Percent of Population Coverage) + Census PEP total population', vintage: String(y) }));
    audit.push({ id: r.indicator_id, year: y, coverage: cv, served_rate: r.value, covered_rate: raw, ratio: raw && r.value ? Math.round((raw / r.value) * 1e4) / 1e4 : null });
  }
  // all-offense variant on the total reported arrests (race completeness effect), separate additive file
  const alt = [];
  for (const y of YEARS) {
    const c = cov[y]; if (c >= 99) continue;
    const srow = all.find((r) => r.indicator_id === 'nea_cj_fbi_arrest_rate_per100k' && r.year === y);
    if (!srow || srow.suppressed) continue; // Omaha-gap years stay suppressed
    const coveredPop = Math.round(pop[y] * c / 100);
    alt.push(row({ indicator_id: 'nea_cj_fbi_arrest_rate_per100k_covered_pop_all_reported_arrests', indicator: 'Arrests per 100,000 residents of the covered population, all arrests reported by agencies incl. arrests with no race recorded (all offenses)', domain: 'criminal_justice', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska', race_group: 'all', raceth_label: 'All', year: y, value: round((monthly[y] / coveredPop) * 1e5, 1), unit: 'per_100k', numerator: monthly[y], denominator: coveredPop, suppressed: false, quality_flag: `covered_population_basis;agency_population_coverage_pct=${c};numerator=sum_of_monthly_total_arrests_reported_by_agencies_no_race_filter;served_race_attributed_count=${srow.numerator}`, source: 'FBI Crime Data Explorer arrest/state/NE/all?type=counts (actuals + Percent of Population Coverage) + Census PEP total population', vintage: String(y) }));
  }
  writePackage('fbi_rate_covered_population', { 'rows.json': out, 'rows_additions_total_arrests_basis.json': alt, 'coverage_by_year.json': Object.fromEntries(YEARS.map((y) => [y, { mean_monthly_coverage_pct: cov[y], pep_total: pop[y], total_arrests_monthly_sum: monthly[y] }])), 'comparison_vs_served.json': audit });
  console.log('rows', out.length, 'unsuppressed', out.filter((r) => !r.suppressed).length, 'alt', alt.length, 'ids', new Set(out.map((r) => r.indicator_id)).size);
  console.log('coverage', JSON.stringify(cov)); console.log('tie notes', [...tieNotes]);
  console.table(audit.filter((a) => a.id === 'nea_cj_fbi_arrest_rate_per100k'));
})().catch((e) => { console.error(e.message); process.exit(1); });
