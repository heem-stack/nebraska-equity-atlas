/**
 * diagnose.mjs -- shared diagnosis of a series whose reliability is mostly unknown (topic-reliability, 2026-12-24).
 * resolution: 'flag_honestly' (the source publishes no precision: the site says so) | 'classifiable_after_ask' (the source publishes counts or an MOE: carry them).
 * Used by unknown-series.mjs for both the shard ledger and the staged files.
 */
function diagnoseBase({ id, fam, unit, source = '', hasNum = false, hasDen = false, hasMoe = false, staged = false }) {
  const composite = /^(index|percentile|zscore|quintile)$/.test(unit);
  const rate = /rate|percent|proportion|share|ratio/.test(unit);
  const src = source || '';
  if (fam === 'qwi') return ['QWI publishes no margin of error or standard error (values are noise-infused; only suppression flags)', 'flag_honestly', 'stat-ui', 'badge "Reliability not reported" with the note "Census Quarterly Workforce Indicators add noise to protect confidentiality and publish no margin of error"; no data ask'];
  if (composite) return ['composite score (index, percentile, z-score or quintile): no sampling error is defined', 'flag_honestly', 'stat-ui', 'label "Composite index: no margin of error"; never rank it against observed rates'];
  if (/National Equity Atlas|PolicyLink/i.test(src)) return ['derived from IPUMS ACS microdata by PolicyLink: no margin of error is published', 'flag_honestly', 'stat-census / stat-datawriter', 'replace by the ACS API series that carries MOE where the same measure exists (ACS B/C tables); otherwise keep and flag "Reliability not reported"'];
  if (/Bureau of Economic Analysis|\bBEA\b/i.test(src)) return ['BEA regional estimates are derived national-accounts estimates: BEA publishes no margin of error', 'flag_honestly', 'stat-ui', 'badge "Reliability not reported" with the note "Derived estimate; the Bureau of Economic Analysis publishes no margin of error"; no data ask'];
  if (/NOAA|nClimDiv|climate/i.test(src)) return ['interpolated climate-division value: no margin of error is published', 'flag_honestly', 'stat-ui', 'badge "Reliability not reported" (derived from a gridded model)'];
  if (/Environmental Justice Index|Social Vulnerability|National Risk Index|\bEJI\b|\bSVI\b|\bNRI\b/i.test(src)) return ['derived composite or rank from many inputs: no margin of error is published', 'flag_honestly', 'stat-ui', 'badge "Reliability not reported"; never rank it against observed rates'];
  if (/radon/i.test(src) || /radon/i.test(id)) return ['radon test statistics from voluntary tests: no sampling frame, no margin of error', 'flag_honestly', 'stat-ui', 'badge "Reliability not reported" with the note "Voluntary tests; not a random sample"'];
  if (fam === 'abs') return staged
    ? ['Annual Business Survey rows staged without a margin of error', 'classifiable_after_ask', 'topic-econ-dev / stat-datawriter', `carry the ABS relative standard error (RSE) or moe for ${id} from the ABS API (fields *_S) into the staged rows`]
    : ['Annual Business Survey values without the published relative standard error', 'classifiable_after_ask', 'stat-datawriter', 'integrate the staged geo_indicators_econdev_abs_*.json, which carries moe and rse_percent, so these rows get moe'];
  if (fam === 'crdc' && rate) return ['CRDC percent of students: numerator (students with the outcome) and denominator (enrollment) were dropped when aggregated', 'classifiable_after_ask', 'stat-datawriter', 'carry numerator and denominator from the CRDC school file into the place, ZIP, tract and county aggregates (sum of school counts), then the NCHS proportion rule applies'];
  if (fam === 'pep') return ['Population Estimates Program value: a component-method estimate with no published margin of error; classified as a modeled estimate', 'flag_honestly', 'stat-ui', 'badge "Modeled estimate" with the note "Population estimate from administrative records; the Census Bureau publishes no margin of error"; no data ask'];
  if (fam === 'decennial' && /^(years|ratio)$/.test(unit)) return ['median or ratio computed from the complete decennial count: no numerator or denominator to carry and no sampling error', 'flag_honestly', 'stat-ui', 'classified reliable by the library (complete_derived, disclosure-noise caveat from 2020); no data ask'];
  if (fam === 'decennial') return ['rate or percent from exact decennial counts without the counts', 'classifiable_after_ask', 'stat-datawriter', `carry the numerator and denominator (exact 2010/2020 counts) for ${id}`];
  if (fam === 'fbi') return ['FBI rate without arrests and covered population', 'classifiable_after_ask', 'stat-datawriter', `carry numerator = the matching *_count series value and denominator = covered population (geo_indicators_criminal_justice_fbi_cde_covered_pop_*) for ${id}`];
  if (fam === 'nchs') return ['rate without death or case counts and population', 'classifiable_after_ask', 'stat-datawriter / topic session', `carry counts and population from the CDC or USCS source (counts are published where 10 or more; below that the cell is suppressed) for ${id}`];
  if (fam === 'hmda') return ['HMDA mean or rate without application counts', 'classifiable_after_ask', 'stat-datawriter', `carry the number of applications (denominator) and denials (numerator) for ${id}`];
  if (fam === 'acs') return ['ACS-derived value without its margin of error', 'classifiable_after_ask', 'stat-census / stat-datawriter', `re-pull ${id} from the ACS API with its MOE (every ACS estimate has one) or supersede it by the acs5_* series that carries moe`];
  if (!src) return ['no source recorded and no precision fields', 'classifiable_after_ask', 'stat-datawriter', `register the source of ${id} in the registry and carry moe or numerator/denominator`];
  if (rate) return [`rate or share from ${src.slice(0, 50)} without MOE or counts${hasNum !== hasDen ? ' (only one of numerator/denominator)' : ''}`, 'classifiable_after_ask', 'stat-datawriter / topic session', `carry numerator and denominator (or moe) for ${id}`];
  return [`value from ${src.slice(0, 50)} without MOE or counts`, 'classifiable_after_ask', 'stat-datawriter / topic session', `carry the source standard error or counts for ${id}${hasMoe ? '' : ''}`];
}

/**
 * the registry `precision_basis` the owner must set for a series (vocabulary decided by main: moe | se | counts | exact_count | modeled | source_publishes_none),
 * derived from the diagnosis. '' = the source is not recorded: register it first, then choose.
 */
export function basisFor({ id, fam, unit, source = '' }, d) {
  const src = source || '';
  if (fam === 'pep') return 'modeled';
  if (fam === 'decennial' && /^(years|ratio)$/.test(unit)) return 'exact_count';
  if (d[1] === 'flag_honestly') return 'source_publishes_none';
  if (fam === 'abs') return 'moe';
  if (fam === 'acs') return 'moe';
  if (['crdc', 'decennial', 'fbi', 'nchs', 'hmda'].includes(fam)) return 'counts';
  if (!src) return '';
  return /rate|percent|proportion|share|ratio/.test(unit) ? 'counts' : 'se';
}

export function diagnose(args) {
  const d = diagnoseBase(args);
  return [...d, basisFor(args, d)];
}
