import shared from './data-standard-constants.json';
/**
 * Unit inference and number formatting for the Results page, extracted from
 * components/results-client.tsx so the rules can be unit-tested.
 */

import { formatIndicatorValue, type IndicatorMeta } from './indicator-registry';
import { isKnownGeo, placeShardIdForFips } from './geo-name';
import { publishedValue, type GuardRow } from './data-guards';
import { getRaceLabel, raceSlug } from './canonical/race';
import { resolvePlaceSlug } from './place-alias';
import { pooledAreaKey, pooledAreaShardId, POOLED_AREA_LEVEL } from './pooled-areas';

const FRACTION_NAMED_PCT_MEASURES =
  /^(pct_(low|midlow|midhigh|high)pov_(all|prim|mid|high)schls|p_student_cat_of_total_cat|pct_future_ready_lc|pct_in_high_poverty_neighborhood|race_p_hrnt)$/;

/**
 * Infer a comparable unit dimension from measure + indicator_id.
 * Returns a value in lib/equity-gap.ts COMPARABLE_UNIT_DIMS where the pair should be ratio-able.
 */
export function inferUnit(measure: string, indicatorId: string): string {
  const m = measure ?? '';
  const id = (indicatorId ?? '').toLowerCase();

  // Several Child Opportunity Index ids contain "income" but hold a z-score / quintile / percentile
  // rank, not dollars: classify by measure before the dollar-id heuristic below.
  if (/^z_?score$/i.test(m)) return 'zscore';
  if (/^quintile$/i.test(m)) return 'quintile';
  if (/pctile_rank$/i.test(m) || /percentile_rank$/i.test(m)) return 'percentile';

  // IPUMS income-growth-RATE measures and the staging income_growth_p* ids are fractions, not dollars.
  if (/ernincgro\d+th_ipums/i.test(m) || /^income_growth_p\d+/i.test(id.replace(/^nea\./, ''))) {
    return 'fraction';
  }

  // nea_health_brfss_income: `measure` is a dollar-bracket LABEL, the value is a 0-100 share.
  if (id === 'nea_health_brfss_income' || id === 'brfss.household_income_under_25000' ||
      id === 'brfss.household_income_100000_or_more') {
    return 'percent_0_100';
  }

  if (/dlrs/i.test(m) || /wage/i.test(m) || /^median_household_income$/i.test(m) ||
      /^per_capita_income$/i.test(m) || /^median_dollars$/i.test(m) || /^hh_income/i.test(m) ||
      id.includes('income') || id.includes('wage') || id.includes('earning') ||
      id.includes('salary') || id.includes('revenue') || id.includes('median_earn') ||
      id.includes('mhi')) {
    return 'usd';
  }

  if (id.includes('rate_per_100k') || id.includes('mortality') || id.includes('incarcera')) {
    return 'rate_per_100k';
  }

  // 2026-12-19 (Results UX review): measures named with a bare "p" prefix before an upper-case
  // letter or digit (pPOV_100_ipums, pAge_ipums, pCRDC_schdisc, ...) are 0-1 PROPORTIONS. Verified
  // across every public/data/*.json row: all 33 such measures have a maximum value <= 1.0
  // (e.g. pPOV_100_ipums = 0.1234 for "All"). They were classified 'percent_0_100', so a 12.3%
  // poverty rate displayed as "0.1%" and its Rate Diff as "+0.13 pts" instead of "+13.00 pts".
  // 'pct_*' and '*_pct' measures are genuine 0-100 percents and stay below. A distinct unit
  // ('proportion', not 'fraction') keeps growth-rate fractions out of the comparable set.
  if (!/^pct/i.test(m) && (/^p[A-Z0-9]/.test(m) || /^p[a-z]+[A-Z]/.test(m))) {
    return 'proportion';
  }
  // Capital-P IPUMS proportions (Pemp_civ_16pls_ipums max 0.8, PVEHICHH_ZERO_ipums max 0.3).
  if (/^P(emp|VEHICHH)\w*_ipums$/.test(m)) return 'proportion';

  // 2026-12-19: 20 measures carry a "pct_"/"p_" name but store 0-1 proportions (verified over every
  // public/data row: max <= 1.0 each, and no other id uses these names as 0-100 percents): the 16
  // School Poverty tier x school-level measures, pct_in_high_poverty_neighborhood,
  // p_student_cat_of_total_cat (chronic absenteeism), pct_future_ready_lc, race_p_hrnt (SS005).
  // They rendered as e.g. "0.3%" instead of 28%.
  if (FRACTION_NAMED_PCT_MEASURES.test(m)) return 'proportion';

  if (/^pct[_A-Z]/i.test(m) || /^p_/.test(m) || /^race_p_/i.test(m)) {
    return 'percent_0_100';
  }

  // '_pct'-suffixed measures are 0-100 percentages.
  if (/_pct$/i.test(m)) {
    return 'percent_0_100';
  }

  // Rows with no `measure`: 'pct_' / '_pct' ids are 0-100 percentages ("150pct" threshold ids are not).
  if (/pct_/.test(id) || /_pct$/.test(id)) {
    return 'percent_0_100';
  }

  if (/^n[A-Z0-9]/.test(m) || /^n_/.test(m) || /^race_n_/i.test(m)) {
    return 'count';
  }

  if (id.includes('index') || id.includes('score') || id.includes('gini')) {
    return 'index';
  }

  return 'count'; // safe default — avoids mixed_units false-positives
}

export function fmt(n: number | null | undefined): string {
  if (n == null) return 'N/A';
  if (Math.abs(n) >= 10_000)
    return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (Math.abs(n) >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

/** Rate Diff is a difference in the indicator's own unit, so every value is tagged with it. */
export function formatRateDiffWithUnit(value: number, unit: string): string {
  const sign = value >= 0 ? '+' : '';
  switch (unit) {
    case 'usd':
      // The minus belongs before the currency symbol ("-$2,505", not "$-2,505").
      return `${value < 0 ? '-' : sign}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;
    case 'percent_0_100':
      return `${sign}${value.toFixed(2)} pts`;
    case 'rate_per_100k':
      return `${sign}${fmt(value)} per 100k`;
    case 'index':
      return `${sign}${fmt(value)} idx`;
    case 'zscore':
      return `${sign}${value.toFixed(2)} σ`;
    case 'quintile':
      return `${sign}${fmt(value)} quintile`;
    case 'percentile':
      return `${sign}${fmt(value)} pctile`;
    case 'fraction':
    case 'proportion':
      return `${sign}${(value * 100).toFixed(2)} pts`;
    case 'years':
      return `${sign}${value.toFixed(1)} yrs`;
    case 'ratio':
      return `${sign}${value.toFixed(2)}×`;
    case 'count':
    default:
      return `${sign}${fmt(value)}`;
  }
}

/**
 * Formats an absolute value (no leading +/- and no "pts" suffix).
 * When the row carries its registry metadata (`meta`, attached by applyIndicatorRegistry) the registry's own
 * formatter is used, so a value reads the same on every page (unit text, decimals, thousands separators).
 * The unit switch below is only the fallback for ids the registry does not know.
 */
export function formatValueWithUnit(value: number, unit: string, meta?: IndicatorMeta): string {
  if (meta) return formatIndicatorValue(meta, value);
  switch (unit) {
    case 'usd':
      return `$${Math.round(value).toLocaleString('en-US')}`;
    case 'percent_0_100':
      return `${value.toFixed(1)}%`;
    case 'rate_per_100k':
      return `${fmt(value)} /100k`;
    case 'index':
      return `${fmt(value)} idx`;
    case 'zscore':
      return `${value.toFixed(2)} σ`;
    case 'quintile':
      return `Q${fmt(value)}`;
    case 'percentile':
      return `${fmt(value)} pctile`;
    case 'fraction':
    case 'proportion':
      return `${(value * 100).toFixed(1)}%`;
    case 'years':
      return `${value.toFixed(1)} yrs`;
    case 'ratio':
      return `${value.toFixed(2)}×`;
    case 'count':
    default:
      return fmt(value);
  }
}

/**
 * True when a measure is an absolute headcount (not a rate or share), so dividing one race's value
 * by another's is a population-size artifact rather than a disparity. Callers null out every metric
 * that divides by a reference value for these rows.
 */
export function isAbsoluteCountMeasure(measure: string | undefined, indicatorId: string | undefined): boolean {
  const ABSOLUTE_COUNT_MEASURES = new Set([
    'mean_employment', 'employment_count', 'emp_count', 'total_employment', 'num_in_at_flood_risk', 'num_in_uhi_band',
    // 2026-12-19 (Results UX review): Nebraska JJ 2025 headcounts, all integer-valued in
    // geo_indicators_social_justice_jj2025.json. Their *_pct / *_per_100_placed siblings are real rates and stay ratio-able.
    'petitions_filed', 'adjudicated_count', 'adjudicated', 'placed_on_probation', 'motions_to_revoke',
    'probation_revoked', 'placed_out_of_home', 'satisfactory_release', 'recidivated', 'not_recidivated',
    'juvenile_court_cases', 'without_counsel',
  ]);
  if (ABSOLUTE_COUNT_MEASURES.has(measure ?? '')) return true;
  // IPUMS count measures: 'n'+UPPER (nEMP_ipums, nHHOWN_ipums, ...) and 'N'+letters (NMALL_ipums,
  // Nemp_civ_16pls_ipums). Verified over every public/data row: all 11 are integer-valued headcounts
  // (maxima in the millions); their p-prefixed siblings are the real proportions.
  // (the optional "__dimension" suffix is how the export encodes a split such as nEMP_ipums__emp_meas01_4)
  if (/^(n[A-Z]|N[a-zA-Z])\w*_ipums(__\w+)?$/.test(measure ?? '')) return true;
  if (/(total_population|acs_total_pop|pep_population|population_count)/i.test(indicatorId ?? '')) return true;
  if (/^n[A-Z0-9]/.test(measure ?? '') && /(wage|salary|earn)/i.test(indicatorId ?? '')) return true;
  // qwi.avg_employment rows carry no `measure` (unit "count"); NE State Avg is the literal sum of every race's headcount.
  if (indicatorId === 'qwi.avg_employment') return true;
  // 2026-12-19: justice.arrests rows are labeled measure "proportion" but hold raw NIBRS arrest counts
  // (45 to 21,535, geo_indicators_criminal_justice.json); a Black/White "rate ratio" of those is just population size.
  if (indicatorId === 'justice.arrests') return true;
  // 2026-12-20: dollar totals / firm counts / payroll by owner race (ABS, CBP, Nonemployer Statistics) are
  // sums over differently-sized groups, so a Black/White ratio of them is just business population size.
  // The indicator registry already marks these comparableAcrossRaces:false; this is the safety net for
  // when the registry fails to load or a renamed id has not been registered yet.
  if (/^(abs_(employer|nonemployer)_(firm_)?(payroll|receipts|firms|employment)|cbp_(annual_payroll|employment|establishments)|nonemployer_(receipts|establishments))$/.test(indicatorId ?? '')) return true;
  return false;
}

/**
 * True when the positive values in a comparison group span more than 1000x, which for race-group
 * rates means mixed scales (dollars next to a 0-1 share, a count next to a rate) rather than a real
 * disparity. Metrics that divide by a reference value (IoD, worst group) are suppressed for such rows;
 * one such row produced an Index of Disparity of 117,831,025 on a ZIP page.
 */
export function hasScaleMismatch(values: Array<number | null | undefined>): boolean {
  const pos = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (pos.length < 2) return false;
  return Math.max(...pos) / Math.min(...pos) > 1000;
}

/**
 * Raw `unit` strings carried by data rows (surveyed over every public/data row, 2026-12-19) mapped
 * onto this module's vocabulary. Unmapped strings (usd_per_hour, usd_quarterly, ratio, ...) are returned as-is
 * so rows that must not be merged with annual dollars or percents stay in their own bucket.
 * Empty/missing returns undefined so the caller falls back to inferUnit().
 */
export function normalizeRawUnit(u: string | null | undefined): string | undefined {
  const v = (u ?? '').trim().toLowerCase();
  if (!v) return undefined;
  switch (v) {
    case 'percent': case '%': case 'pct': case 'rate': case 'per_100': case 'percent_0_100':
      return 'percent_0_100';
    case 'dollars': case 'usd':
      return 'usd';
    case 'per_100k': case 'per 100,000': case 'rate_per_100k':
      return 'rate_per_100k';
    case 'persons': case 'count': case 'deaths':
      return 'count';
    case 'rate_of_change':
      return 'fraction';
    default:
      return v;
  }
}

/** The unit a row should display in: its own (normalized) unit, else inferred from measure and id. */
export function unitOf(r: { unit?: string | null; measure?: string; indicator_id: string }): string {
  return normalizeRawUnit(r.unit) ?? inferUnit(r.measure ?? '', r.indicator_id);
}

/** Registry unit -> this module's display vocabulary (public/data/indicator_registry.json, lib/indicator-registry.ts). */
export function registryUnitToDisplay(u: string): string {
  switch (u) {
    case 'percent_change': return 'percent_0_100';
    // a headcount of jobs is a plain count: no currency symbol, never compared across races
    case 'jobs': return 'count';
    default: return u;
  }
}

type RegistryLike = {
  get(indicatorId: string, measure?: string): { unit: string; comparableAcrossRaces: boolean; hidden?: boolean; domain?: string; supersededBy?: string } | undefined;
  /** THE reader label (lib/indicator-registry.ts); optional so a minimal registry stub still works. */
  label?(indicatorId: string, measure?: string): string;
};

/**
 * Applies the indicator metadata registry, which is authoritative over name-based inference: sets each row's
 * unit, flags rows whose values must never be divided across races (_notComparable), attaches the registry's
 * reader label (_label) and metadata (_meta, used by formatValueWithUnit), and drops hidden denominator rows.
 * The registry also names each indicator's ONE domain, which replaces the tag the row's data file or shard
 * carried (those tags are older spellings and sometimes wrong, e.g. a file-wide 'other' or 'zcta').
 * Ids the registry does not know are returned untouched, so inference stays the fallback.
 *
 * Rows are tagged IN PLACE and the same array elements are returned (a statewide load holds 100k+ rows, and
 * these rows are created by the load that calls this, so copying each one would only cost allocations).
 */
export function applyIndicatorRegistry<T extends { indicator_id: string; measure?: string; unit?: string; domain?: string; _notComparable?: boolean; _label?: string; _meta?: IndicatorMeta }>(
  rows: T[],
  registry: RegistryLike,
): T[] {
  const out: T[] = [];
  // registry.get() is a pure function of (indicator, measure) and a load has ~100k+ rows over a few
  // thousand distinct pairs, so resolve each pair once.
  type Resolved = { meta: ReturnType<RegistryLike['get']>; label?: string };
  const byIndicator = new Map<string, Map<string, Resolved>>();
  for (const row of rows) {
    let perMeasure = byIndicator.get(row.indicator_id);
    if (!perMeasure) { perMeasure = new Map(); byIndicator.set(row.indicator_id, perMeasure); }
    const mKey = row.measure ?? '';
    let res = perMeasure.get(mKey);
    if (res === undefined) {
      const meta = registry.get(row.indicator_id, row.measure);
      res = { meta, label: meta && registry.label ? registry.label(row.indicator_id, row.measure) : undefined };
      perMeasure.set(mKey, res);
    }
    const meta = res.meta;
    if (!meta) { out.push(row); continue; }
    if (meta.hidden) continue;
    row.unit = registryUnitToDisplay(meta.unit);
    if (typeof meta.domain === 'string' && meta.domain) row.domain = meta.domain;
    row._notComparable = meta.comparableAcrossRaces === false;
    row._meta = meta as IndicatorMeta;
    if (res.label) row._label = res.label;
    out.push(row);
  }
  return out;
}

/**
 * Drops the cells of a superseded indicator when its replacement ("keeper", registry `supersededBy`) already has
 * the same cell, so one measurement never shows twice under two ids. A superseded row stays only where the keeper
 * has no cell for that geography, year, race and measure: it is then the only record of the number. A keeper cell
 * that is suppressed still counts as present: the keeper's own suppression decision stands. Rows must already
 * carry `_meta` (applyIndicatorRegistry). Returns the same array when nothing is superseded.
 */
export function dropSupersededCells<T extends { indicator_id: string; measure?: string; geography_id?: string; year?: number | string | null; race_group?: string; _meta?: { supersededBy?: string } }>(
  rows: T[],
): T[] {
  let any = false;
  for (const r of rows) { if (r._meta?.supersededBy) { any = true; break; } }
  if (!any) return rows;
  const cellKey = (id: string, r: T) => `${id}|${r.geography_id ?? ''}|${r.year ?? ''}|${r.race_group ?? ''}|${r.measure ?? ''}`;
  const keeperIds = new Set<string>();
  for (const r of rows) { const k = r._meta?.supersededBy; if (k) keeperIds.add(k); }
  const keeperCells = new Set<string>();
  for (const r of rows) { if (keeperIds.has(r.indicator_id)) keeperCells.add(cellKey(r.indicator_id, r)); }
  return rows.filter(r => {
    const keeper = r._meta?.supersededBy;
    return !keeper || !keeperCells.has(cellKey(keeper, r));
  });
}

/**
 * Data files (as the registry names them: "geo_indicators_tract.json", "pipeline_staging/x.json") that hold at
 * least one indicator whose registry domain is among `wanted`. Both sides are folded with `fold` (the UI filter's
 * slug resolver) before comparing, so a request for the merged Housing & Infrastructure tab reaches files whose
 * ids the registry files under housing or infrastructure.
 */
export function filesHoldingDomains(
  registry: { ids(): string[]; get(id: string): { domain?: string } | undefined },
  wanted: string[],
  fold: (slug: string) => string,
): Set<string> {
  const want = new Set(wanted.map(fold));
  const out = new Set<string>();
  for (const id of registry.ids()) {
    const meta = registry.get(id) as { domain?: string; files?: string[] } | undefined;
    if (!meta?.domain || !meta.files?.length || !want.has(fold(meta.domain))) continue;
    for (const f of meta.files) out.add(f);
  }
  return out;
}

/**
 * Older spellings of a domain that bookmarked /results links and the search page still send, mapped to the
 * domain the registry and the catalog now use. Only spellings that name a different slug belong here; the
 * Housing + Infrastructure and Civic merges are the UI filter's job (lib/canonical/domains.ts).
 */
const REQUESTED_DOMAIN_ALIASES: Record<string, string> = {
  justice: 'criminal_justice',
  demographic: 'demographics',
};
export function normalizeRequestedDomain(slug: string): string {
  const s = (slug ?? '').trim().toLowerCase();
  return REQUESTED_DOMAIN_ALIASES[s] ?? s;
}

/**
 * Nebraska's state FIPS ("31") names the same place as "NE": the header already says "Nebraska (Statewide)"
 * for it (lib/geo-name.ts), but the statewide search paths (state shard, statewide row match, baseline
 * wording) key on "NE" only, so ?geo=31 showed the statewide header over a county/ZIP-sized result set.
 * Only a bare two-digit "31" with no geography type, or type "state", is folded; any other geoType keeps
 * its own meaning.
 *
 * The same goes for a 7-digit Census place code (3137000 = Omaha, the id the source files use): with no type or a
 * place type it names the same place as the place id (city_omaha), so it is folded to that id and the page loads the
 * place's own shard exactly as ?geo=city_omaha does. Without this the code matched only the few legacy rows whose
 * composite id ends in it (7 indicators for Omaha, against 363). A 7-digit code that is not a Nebraska place is left
 * as it is, and isRecognizableGeo then says it could not be found.
 */
export function normalizeGeoParam(geo: string, geoType: string | undefined): string {
  const g = (geo ?? '').trim();
  const t = (geoType ?? '').trim().toLowerCase();
  if (g === '31' && (t === '' || t === 'state')) return 'NE';
  if (/^\d{7}$/.test(g) && (t === '' || /^(place|city|cdp)$/.test(t))) return placeShardIdForFips(g) ?? g;
  return g;
}

/**
 * The /results URL contract for the place: `?geo=<id>` plus an optional `&geoType=` (`level=` is accepted as an
 * alias). Forms: 'NE' or '31' = the state; 5-digit 31xxx = county; 5-digit 68xxx/69xxx = ZIP (ZCTA); 11-digit
 * 31xxxxxxxxx = census tract (auto-detected, so geoType is optional); 'City:Omaha' / 'Omaha' + geoType=city = a
 * place; 7-digit 31xxxxx = a Census place code, folded to the place id by normalizeGeoParam (3137000 = city_omaha);
 * a county name + geoType=county. The explicit type, when given, always wins; `level` is only the fallback
 * for a missing geoType. Returns the type to use ('' when the id alone decides, as for ZIP and county, which the
 * loader tells apart by id).
 */
export function resolveGeoLevel(geo: string, geoType: string | undefined, level?: string | null): string {
  const raw = (geoType || level || '').trim().toLowerCase();
  if (raw) return raw === 'census_tract' || raw === 'census tract' ? 'tract' : raw;
  if (pooledAreaKey(geo)) return POOLED_AREA_LEVEL; // rural_pool_<key>: a pooled rural / urban area needs no type
  return /^31\d{9}$/.test((geo ?? '').trim()) ? 'tract' : '';
}

/**
 * Some source rows describe a whole Nebraska county but carry a different geo_type (geo_indicators_housing_expanded.json
 * codes Douglas County's eviction filings as type 5, county subdivision, under a 17-digit code ending in the county FIPS).
 * Counted as county data when the geoType filter is off and dropped when it is on, so one county gave two different
 * indicator counts by URL form. Returns the 5-digit county FIPS when the row's own name ("Douglas County") and the
 * county that FIPS names agree and the level says something else, else null. `countyName(fips)` is the full name
 * ("Douglas County, Nebraska") or the fips itself for an unknown county.
 */
export function countyFipsOfMislabeledRow(
  level: string | null | undefined,
  rowName: string | null | undefined,
  rawId: string | null | undefined,
  countyName: (fips5: string) => string,
): string | null {
  if (level === 'county' || !level) return null;
  const name = (rowName ?? '').replace(/,.*$/, '').trim();
  if (!/ County$/i.test(name)) return null;
  const id = String(rawId ?? '');
  if (!/^\d{6,}$/.test(id)) return null;
  const fips = id.slice(-5);
  if (!/^31\d{3}$/.test(fips)) return null;
  return countyName(fips).toLowerCase().startsWith(name.toLowerCase() + ',') ? fips : null;
}

/**
 * Whether the geo value is a place /results can look up at all: lib/geo-name.ts isKnownGeo, the same test the server-rendered title and heading use. False ->
 * the page says "we could not find that place" and lists the accepted forms instead of the generic "no data" message, and does not load data. A
 * well-formed id for a place that exists but has no data is still "recognised": that is a data gap, not a mistyped URL. A value of the right shape
 * that names no place (zzz, 99999, a tract number that does not exist) is not.
 */
export function isRecognizableGeo(geo: string, geoType?: string): boolean {
  return isKnownGeo(geo, geoType);
}

/**
 * True when a dollar income value is the Census open-ended bottom-bracket artifact rather than a real
 * median. ACS reports a median that falls in the open-ended bottom bracket as the bracket floor (e.g. the
 * identical $2,499 across 6+ ZIP codes), and no MOE/sample-size field exists on these rows to detect it more
 * precisely, so this is a disclosed floor heuristic: $5,000 is above every confirmed artifact and far below
 * any plausible median household income or median earnings, even for a small low-income subgroup.
 *
 * Matches median household income ids and the dollar median-earnings ids only. 'earnings_ratio' ids
 * (e.g. acs_earnings_ratio_female_to_male_ftyr) are 0-1 ratios and are deliberately NOT matched.
 */
export function isBracketFloorIncome(indicatorId: string | undefined, value: unknown): boolean {
  if (typeof value !== 'number' || !(value > 0) || !(value < 5000)) return false;
  const id = indicatorId ?? '';
  return id.includes('median_household_income') || id.includes('mhi') || id.includes('household_income') || id.includes('median_earnings');
}

/**
 * True when an estimate is too unreliable to display: its coefficient of variation exceeds 40%
 * (docs/data-standard.md suppresses CV > 0.40). The source `moe` is a 90% margin of error in the value's own
 * unit, so SE = moe / 1.645 and CV = SE / value (ZIP 68801 Black unemployment 31.8% with a 22.6 pt margin:
 * CV 0.43, which rendered as "7.79x Large gap"). Needs a positive value and a positive moe; anything else is
 * not judged here.
 */
export function isUnreliableByCv(value: unknown, moe: unknown): boolean {
  const v = typeof value === 'string' ? parseFloat(value) : value;
  const m = typeof moe === 'string' ? parseFloat(moe) : moe;
  if (typeof v !== 'number' || typeof m !== 'number' || !Number.isFinite(v) || !Number.isFinite(m)) return false;
  if (!(v > 0) || !(m > 0)) return false;
  return m / 1.645 / v > 0.4;
}

/**
 * True for a percentage estimated at exactly 0 whose margin of error exceeds {@link shared}.ZERO_PCT_MAX_MOE_PTS
 * points (9, set once in lib/data-standard-constants.json, shared with the pipeline's `zeroPctHighMoe`): "0.0% ± 17"
 * says only that no sampled household qualified, not that none exist, and a zero has no coefficient of variation for
 * {@link isUnreliableByCv} to judge. A proportion's margin counts x100. Zeros with a margin of 9 points or less are
 * real information and stay shown. The pipeline will flag these rows itself (fix F97); until that wave ships this
 * applies the same rule at display time. It matters because a suppressed cell must not count as the "latest year
 * with data" (tract 31055000600, households with income of $100,000 or more, showed 0.0% while every later year
 * was suppressed).
 */
export function isZeroWithWideMoe(value: unknown, moe: unknown, unit: string | undefined): boolean {
  if (unit !== 'percent_0_100' && unit !== 'proportion') return false;
  const v = typeof value === 'string' ? parseFloat(value) : value;
  const m = typeof moe === 'string' ? parseFloat(moe) : moe;
  if (typeof v !== 'number' || typeof m !== 'number' || !Number.isFinite(v) || !Number.isFinite(m)) return false;
  return v === 0 && (unit === 'proportion' ? m * 100 : m) > shared.ZERO_PCT_MAX_MOE_PTS;
}

/**
 * True when a share's reference value is so small that dividing by it is noise rather than a gap
 * (statewide School Poverty: 0.3% vs a 0.0% state average read as "38.51x Large gap"). Used to keep
 * such rows out of the "Biggest gaps" cards; the table still shows them with their real values.
 */
export function isUnstableBase(refValue: number, unit: string): boolean {
  if (unit === 'proportion') return refValue < 0.005;
  if (unit === 'percent_0_100') return refValue < 0.5;
  return false;
}

/**
 * True when per-race values add up to a whole (about 100% of a total, or 1.0 as a proportion), which is
 * how a composition ("share of all employees / executives / graduates") looks: each race's slice of one
 * total. Dividing slices by a state average is meaningless (an NHPI share of 0.1% against a 14.3% =
 * 100/7 "average" is not a 0.01x gap), so such indicators are treated as not comparable across races
 * until the registry declares them so. Needs 4+ groups so two-group coincidences never trigger it.
 */
export function looksLikeCompositionShare(values: number[], unit: string): boolean {
  if (values.length < 4) return false;
  const sum = values.reduce((a, b) => a + b, 0);
  if (unit === 'percent_0_100') return Math.abs(sum - 100) <= 3;
  if (unit === 'proportion') return Math.abs(sum - 1) <= 0.03;
  return false;
}

/**
 * True for indicators whose id says they are a race's share of some total ("eeo1_share_executives",
 * "arrest_share_race", "race_share_2023", "racial_composition"): a composition, not a rate, so a ratio
 * against the state average is not a gap. A few share-named indicators are real rates for one group and are
 * exempted. The indicator registry should carry this as comparableAcrossRaces=false; this covers ids it lacks.
 */
export function isCompositionShareIndicator(indicatorId: string | undefined): boolean {
  if (!indicatorId) return false;
  const base = indicatorId.split('.').pop() ?? indicatorId;
  if (/foreign_born|pre1940|lila|_black_share$/i.test(base)) return false;
  return /(^|_)share(_|$)/i.test(base) || /(^|_)composition(_|$)/i.test(base);
}

/**
 * Which per-geography shard(s) (public/data/geo_shards/<level>/<id>.json, lib/geo-shard.ts) hold a search's
 * rows, best guess first. The caller keeps the first candidate the shard index lists. Ids follow the shard
 * builder: 5-digit county FIPS / ZCTA, "31" for the state, 11-digit tract, and for places the page's own
 * normalisation of the geography id ("City:Omaha" -> "city_omaha").
 */
export function shardCandidates(
  geo: string,
  geoType: string | undefined,
  countyFipsFromName: string | null,
  knownCountyFips: (fips: string) => boolean,
): Array<{ level: string; id: string }> {
  const type = (geoType ?? '').toLowerCase();
  if (geo.toUpperCase() === 'NE' || type === 'state') return [{ level: 'state', id: '31' }];
  if (countyFipsFromName) return [{ level: 'county', id: countyFipsFromName }];
  const pool = pooledAreaKey(geo, type);
  if (pool) return [{ level: POOLED_AREA_LEVEL, id: pooledAreaShardId(pool) }]; // pooled rural / urban area: region shard, never sliced
  if (/^\d{11}$/.test(geo)) return [{ level: 'tract', id: geo }];
  if (/^\d{5}$/.test(geo)) {
    if (type === 'zcta' || type === 'zip') return [{ level: 'zcta', id: geo }];
    if (type === 'county') return [{ level: 'county', id: geo }];
    return knownCountyFips(geo)
      ? [{ level: 'county', id: geo }, { level: 'zcta', id: geo }]
      : [{ level: 'zcta', id: geo }, { level: 'county', id: geo }];
  }
  if (/[A-Za-z]/.test(geo)) {
    const norm = geo.replace(/[\s:]+/g, '_').toLowerCase();
    // a twin place ("City:Archer CDP" beside "City:Archer") searches its sibling's shard: the shard builder files both spellings' rows there
    const cands = norm.startsWith('city_') ? [norm] : [`city_${norm}`, norm];
    return [...new Set(cands.map(resolvePlaceSlug))].map((id) => ({ level: 'place', id }));
  }
  return [];
}

// ── Suppression reasons (one glyph, a visible legend) ────────────────────────────────────────────────────

export type SuppressionCategory = 'small_sample' | 'coded' | 'zero_population' | 'not_published' | 'not_sampled' | 'county_only' | 'not_reported' | 'no_estimate';

/** One glyph for every suppressed cell; the category is in the cell's tooltip and the table's legend. */
export const SUPPRESSION_GLYPH = '\u2014\u2020';

/** Legend text per category, in the order the table's footnote lists them. */
export const SUPPRESSION_LEGEND: Record<SuppressionCategory, string> = {
  small_sample: 'Suppressed: small sample or unreliable estimate',
  coded: 'Top- or bottom-coded: the true value lies beyond the range the source reports',
  zero_population: 'Zero population in this group',
  not_published: 'Not published by the source for this geography and year',
  not_sampled: 'Not in the source\u2019s survey sample, so no figure exists for this geography',
  county_only: 'County-level estimate only: the source publishes no value for this place (County Health Rankings is county data)',
  not_reported: 'Not reported: the reporting agency did not submit data for this period, so this is a gap in the record, not a zero',
  no_estimate: 'No estimate: the figure for this group is withheld because the source\u2019s race coding was wrong, so it is not shown (and is not zero)',
};

/**
 * Collapses the data pipeline's suppression reason codes (shard `why` dictionary: low_n, high_moe,
 * api_bracket_floor, zero_population, api_no_estimate, ...) into the four reader-facing categories above.
 * Unknown or missing reasons read as "small sample or unreliable", the long-standing meaning of the glyph.
 */
export function suppressionCategory(reason: string | null | undefined, indicatorId?: string): SuppressionCategory {
  const r = (reason ?? '').toLowerCase();
  if (/county estimate|county_estimate|county_only/.test(r)) return 'county_only';
  if (/agency_not_reporting|agencies_not_reporting/.test(r)) return 'not_reported';
  // a value withheld because the source coded the group wrongly (the AIAN cells were White alone): no estimate, never a zero or a small-sample claim
  if (/race_mapping_error|pending_regeneration/.test(r)) return 'no_estimate';
  if (/zero_pop/.test(r)) return 'zero_population';
  if (/bracket|top_coded|bottom_coded|_cap$|_floor$/.test(r)) return 'coded';
  if (/not_in_.*sample|not_sampled|no_sampled/.test(r)) return 'not_sampled';
  if (/not_published|no_estimate|missing|incomplete|not_reporting|not_defined|unavailable|no_data/.test(r)) {
    // County jail figures come from a survey of a sample of jails: with no estimate, the county's jail was not sampled
    return isJailIndicator(indicatorId, undefined) ? 'not_sampled' : 'not_published';
  }
  return 'small_sample';
}

/** Why a value is not shown, as a clause for a sentence ("... are suppressed because <clause>"), per category. */
const UNPUBLISHED_CLAUSE: Record<SuppressionCategory, string> = {
  small_sample: 'the population is too small for a reliable figure',
  coded: 'the source reports only that they lie beyond its range',
  zero_population: 'no one in the group lives there',
  not_published: 'the source does not publish them for this place',
  not_sampled: 'this place is not in the source\u2019s survey sample',
  county_only: 'the source publishes only a county-level estimate, not a value for this place',
  not_reported: 'the reporting agency did not submit data for the period',
  no_estimate: 'the source\u2019s figure for this group is withheld until its race coding is corrected',
};

export interface UnpublishedSummary {
  /** rows the source reports for this place (one per indicator, group and year) */
  values: number;
  /** distinct indicators among them */
  indicators: number;
  /** the most common reason, as a clause: "the population is too small for a reliable figure" */
  because: string;
}

/**
 * What a place's rows are when none of them can be shown: the source reports `values` of them for `indicators`
 * indicators, and every one is suppressed or unreliable (publishedValue is null for all). Null when the place has no
 * rows at all (that is "no data", a different message) or when at least one row has a value to show. The page uses it
 * so a place such as Archer CDP (4 values, all an exact 0% or 100% from a handful of residents) does not read
 * "0 indicators with data" as if nothing had been reported.
 */
export function unpublishedSummary(rows: Array<GuardRow & { indicator_id: string }>): UnpublishedSummary | null {
  if (rows.length === 0) return null;
  const ids = new Set<string>();
  const byCategory = new Map<SuppressionCategory, number>();
  for (const r of rows) {
    if (publishedValue(r) != null) return null;
    ids.add(r.indicator_id);
    const c = suppressionCategory(r.suppression_reason, r.indicator_id);
    byCategory.set(c, (byCategory.get(c) ?? 0) + 1);
  }
  let top: SuppressionCategory = 'small_sample';
  let topN = -1;
  for (const [c, n] of byCategory) if (n > topN) { top = c; topN = n; }
  return { values: rows.length, indicators: ids.size, because: UNPUBLISHED_CLAUSE[top] };
}

// ── Reader-facing source and measure labels ─────────────────────────────────────────────────────────────

/** Words in a data file's name that say how it was built or at which level, not what it is; never shown to readers. */
const SOURCE_NOISE = new Set(['geo', 'indicators', 'allrace', 'r1', 'r2', 'v1', 'v2', 'v3', 'staging', 'canonical', 'extended', 'pipeline', 'data', 'full', 'coverage', 'state', 'county', 'zcta', 'place', 'tract', 'city', 'race']);
const SOURCE_ACRONYMS: Record<string, string> = { acs5: 'ACS 5-year', acs1: 'ACS 1-year', acs: 'ACS', qwi: 'QWI', bls: 'BLS', laus: 'LAUS', saipe: 'SAIPE', lodes: 'LODES', chr: 'CHR', cdc: 'CDC', hud: 'HUD', fbi: 'FBI', nces: 'NCES', ipums: 'IPUMS', eeo1: 'EEO-1', sahie: 'SAHIE', abs: 'ABS', cbp: 'CBP', epi: 'EPI' };

/** Reader-facing name of a geography level, for the source label of that level's shard. */
const SHARD_LEVEL_NAMES: Record<string, string> = { place: 'place', county: 'county', state: 'state', zcta: 'ZIP code', tract: 'tract' };

/**
 * A short source name from a data file url ("/data/geo_indicators_health_r1_allrace.json" -> "Health",
 * ".../geo_indicators_economics_acs5_labor_state_county_2015_2024.json" -> "Economics ACS 5-year Labor"):
 * file-name plumbing (geo_indicators, allrace, r1, v2, staging, level names, years) is dropped and known
 * acronyms are spelled right. Never returns an empty string.
 */
export function cleanSourceLabel(url: string): string {
  // A per-geography shard (/data/geo_shards/place/city_mccook.json, or the v2 tree) is the atlas's own compiled data for one
  // geography, so its path is never a source name ("Shards Mccook"): name it by level. Named apart from the legacy
  // geo_city_data.json ("Nebraska Equity Atlas compilation") so a Source choice between the two never offers identical names.
  const shard = /^\/data\/geo_shards(?:_v2\/s)?\/([a-z]+)\//.exec(url ?? '');
  if (shard) return `Nebraska Equity Atlas ${SHARD_LEVEL_NAMES[shard[1]] ?? 'geography'} data`;
  const base = (url ?? '').replace(/^\/data\//, '').replace(/\.json$/i, '');
  const words = base.split(/[_/\s]+/).filter(Boolean);
  const kept = words.filter(w => !SOURCE_NOISE.has(w.toLowerCase()) && !/^\d{4}$/.test(w));
  if (kept.length === 0) return words.length > 0 ? 'Nebraska Equity Atlas compilation' : 'Source';
  return kept.map(w => SOURCE_ACRONYMS[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Body of the "Small population: estimates may be unreliable" note. The group is named by its display label
 * ("American Indian/Alaska Native"), never the raw code ("aian"); aliases such as poc and multi resolve to their groups.
 */
export function smallPopulationNote(raceCode: string): string {
  const group = getRaceLabel(raceSlug({ code: raceCode, group: raceCode }));
  return `This area has a small ${group} population or limited survey sample. Many estimates may be suppressed or have wide margins of error. Avoid comparing small groups.`;
}

/** "Median Household Income Usd" -> "Median Household Income": a trailing unit word is not part of a measure's name. */
export function stripTrailingUnitWord(label: string): string {
  const out = label.replace(/\s+(usd|dollars|percent|pct|count)$/i, '').trim();
  return out || label;
}

/**
 * Indicators whose rates come from jail populations, which are small counts for most Nebraska counties:
 * a group's figure can swing widely from one year to the next on a handful of people.
 */
export function isJailIndicator(indicatorId: string | undefined, label: string | undefined): boolean {
  return /(^|[._])jail(_|$)/i.test(indicatorId ?? '') || /\bjail\b/i.test(label ?? '');
}

// ── Small-group warning (stat-ui; race-counts RC-03) ─────────────────────────────────────────────────────────

/** the group-by-race population COUNT series (race "all" = everyone); never a share, rate or any other id that merely contains "population" */
const POPULATION_COUNT_IDS = new Set(['acs5_b01001_population', 'acs5_2024.population', 'dec_pl94171_population']);

/**
 * True when the selected group is too small in this place for its estimates to be trusted: its OWN population count (one count series, one year, the group's row
 * against the place's "all" row) is under `minGroup` residents or under `minShare` of the place. Returns null when there is no such pair, so the caller
 * falls back to its other signals. (The old test took the first row of any id containing "population" for the group and the first such row of ANOTHER
 * race as the reference, so a share, a rate or a different year could stand in for either side.)
 */
export function groupTooSmall(
  rows: Array<{ indicator_id?: string; race_group: string; year?: number | string | null; value?: number | null; suppressed?: boolean | null }>,
  race: string,
  minGroup = 100,
  minShare = 0.02,
): boolean | null {
  const byKey = new Map<string, { group?: number; all?: number }>();
  for (const r of rows) {
    if (!r.indicator_id || !POPULATION_COUNT_IDS.has(r.indicator_id) || r.suppressed || typeof r.value !== 'number' || !Number.isFinite(r.value)) continue;
    const k = `${r.indicator_id}|${r.year ?? ''}`;
    const e = byKey.get(k) ?? {};
    if (r.race_group === race) e.group = r.value;
    else if (r.race_group === 'all') e.all = r.value;
    byKey.set(k, e);
  }
  let best: { year: number; group: number; all: number } | null = null;
  for (const [k, e] of byKey) {
    if (e.group == null || e.all == null || !(e.all > 0)) continue;
    const y = Number(k.split('|')[1]) || 0;
    if (!best || y > best.year) best = { year: y, group: e.group, all: e.all };
  }
  if (!best) return null;
  return best.group < minGroup || best.group / best.all < minShare;
}
