/**
 * Shared identity-key logic for the duplicate-fact scanners
 * (duplicate-scan.mjs, duplicate-scan-live.mjs) and for
 * check-duplicate-data.mjs (the enforcing CI version).
 *
 * The row schema is NOT uniform across public/data/*.json -- different
 * pipeline export passes used different field names for the same concept
 * (confirmed against components/results-client.tsx's own RawRow type and
 * its resolveGeo()/normalizeRace()/classifyGeoLevel() normalization, which
 * the real render path already does for exactly this reason). A naive key
 * using only geo_code_long/GEO_NAME/raceth collapses every ZCTA row in a
 * `geography_id`-schema file onto the same "nogeo" bucket and produces
 * thousands of false "duplicates" that are really just distinct rows the
 * key failed to tell apart -- so this mirrors that normalization rather
 * than re-inventing a narrower one.
 */

// --- mirrors lib/canonical/indicator-id.ts metricKey() -- keep in sync ---
const TRAILING_DATESTAMP = /_\d{8}$/;
export function metricKey(raw) {
  if (typeof raw !== 'string') return String(raw);
  const dot = raw.indexOf('.');
  if (dot !== -1) return raw.slice(dot + 1);
  return raw.replace(TRAILING_DATESTAMP, '');
}

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

// Geography identity: prefer a real numeric/FIPS/ZCTA code field over a
// human-readable name field, since two differently-formatted name strings
// for the same place (or two different places sharing a generic name) are
// both plausible and a code is the only unambiguous identity.
export function geoKey(row) {
  if (row.geo_code_long) return `code:${row.geo_code_long}`;
  if (row.geography_id) return `code:${row.geography_id}`;
  if (row.geo_id) return `code:${row.geo_id}`;
  if (row.GEO_NAME) return `name:${row.GEO_NAME}`;
  if (row.geography_name) return `name:${row.geography_name}`;
  if (row.geo_code) return `code:${row.geo_code}`;
  return 'nogeo';
}

export function geoTypeKey(row) {
  return row.geo_type ?? row.geography_level ?? 'notype';
}

// --- mirrors components/results-client.tsx's RACE_ALIASES -- keep in sync.
// Without this, two files using synonymous-but-differently-spelled labels
// for the same race ("Hispanic" vs "Latino", confirmed live between
// geo_indicators_education_crdc_allrace.json and geo_indicators_education_
// allrace_v2.json) never collide in the identity key even though the real
// render path treats them as identical -- a false negative, not a false
// positive, and the harder kind to notice since nothing LOOKS wrong.
const RACE_ALIASES = {
  'black, non-hispanic': 'black', 'black alone': 'black', 'black or african american': 'black',
  'african american': 'black', 'black/african american': 'black', 'black alone, not hispanic': 'black',
  'white, non-hispanic': 'white', 'white alone': 'white', 'white alone, not hispanic': 'white',
  'white, not hispanic': 'white', 'non-hispanic white': 'white', 'white alone, non-hispanic': 'white',
  'hispanic or latino': 'hispanic', 'hispanic, all races': 'hispanic', 'hispanic': 'hispanic',
  'latinx': 'hispanic', 'latino': 'hispanic', 'latina': 'hispanic', 'latin american': 'hispanic',
  'american indian and alaska native': 'aian', 'aian alone': 'aian', 'american indian': 'aian',
  'american indian/alaska native': 'aian', 'american indian / alaska native': 'aian',
  'native american': 'aian', 'alaska native': 'aian',
  'american indian/alaska native alone': 'aian', 'american indian / alaska native alone': 'aian',
  'aian alone, not hispanic': 'aian',
  'hispanic (any race)': 'hispanic', 'hispanic or latino (any race)': 'hispanic', 'hispanic/latino': 'hispanic',
  'asian alone': 'asian', 'asian or pacific islander': 'asian', 'asian american': 'asian',
  'asian alone, not hispanic': 'asian', 'asian and pacific islander': 'asian', 'asian nh': 'asian',
  'asian non-hispanic': 'asian',
  'native hawaiian and other pacific islander': 'nhpi', 'nhpi alone': 'nhpi', 'pacific islander': 'nhpi',
  'native hawaiian': 'nhpi', 'native hawaiian or pacific islander': 'nhpi', 'native hawaiian/pacific islander': 'nhpi',
  'native hawaiian / pacific islander': 'nhpi', 'native hawaiian / pacific islander alone': 'nhpi',
  'nhpi alone, not hispanic': 'nhpi', 'nhpi nh': 'nhpi', 'nhpi non-hispanic': 'nhpi',
  'two or more races': 'multiracial', 'multiracial': 'multiracial', 'multi': 'multiracial',
  'mixed/other': 'multiracial', 'two or more': 'multiracial', 'multiple races': 'multiracial',
  'two or more races, not hispanic': 'multiracial', 'other/two+ races': 'multiracial',
  'multiracial nh': 'multiracial', 'multiracial, non-hispanic': 'multiracial', 'multiracial non-hispanic': 'multiracial',
  'aian nh': 'aian', 'aian non-hispanic': 'aian', 'american indian non-hispanic': 'aian',
  'american indian or alaskan native, non-hispanic': 'aian', 'american indian or alaska native, non-hispanic': 'aian',
  'asian, non-hispanic': 'asian',
  'total / all races': 'all', 'total/all races': 'all',
  'native': 'aian', 'native_american': 'aian', 'pacific_islander': 'nhpi',
  'ne_state_avg': 'all', 'total': 'all', 'tot': 'all', 'grand total': 'all', 'all races': 'all',
  'all groups': 'all', 'overall total': 'all', 'overall': 'all', 'all students': 'all',
  'as': 'asian', 'bl': 'black', 'wh': 'white', 'hi': 'hispanic', 'am': 'aian',
  'two_or_more': 'multiracial', 'black_nh': 'black',
  'people of color': 'people_of_color',
  'nebraska average': 'all', 'ne average': 'all', 'ne state average': 'all', 'state average': 'all',
  'nebraska': 'all',
  'white/non-hispanic': 'white', 'white non-hispanic': 'white', 'white (non-hispanic)': 'white',
  'white alone, not hispanic or latino': 'white',
  'nhpi': 'nhpi', 'aian': 'aian',
  'poc': 'people_of_color',
  'black or african american alone, not hispanic or latino': 'black',
  'american indian and alaska native alone, not hispanic or latino': 'aian',
  'asian alone, not hispanic or latino': 'asian',
  'native hawaiian and other pacific islander alone, not hispanic or latino': 'nhpi',
  'two or more races, not hispanic or latino': 'multiracial',
  'other/multiracial': 'multiracial', 'white_nh': 'white',
  'unknown/not reported': 'other', 'some other race alone': 'other',
  'asian + pacific islander': 'asian', 'asian + nhpi': 'asian',
};

// Race identity: raceth_label/race_group are both human-readable strings
// across every file inspected (even files that ALSO carry a numeric
// raceth code alongside raceth_label) -- normalizing through the same
// alias table the real render path uses is far more reliable than either
// a bare lowercase compare or trying to cross-walk numeric race codes
// between files that may use different code systems.
export function raceKey(row) {
  const label = row.raceth_label ?? row.race_group ?? row.raceth ?? 'norace';
  const lower = String(label).trim().toLowerCase();
  return RACE_ALIASES[lower] ?? lower;
}

// Extra real dimensions found on some nea_* IPUMS-derived files that are NOT
// captured by (metric, geo, year, race, measure) alone. Without these, rows
// that are genuinely different cells (a different age bracket, poverty-
// status band, industry sector, or firm type) collapse onto the same key and
// look like a same-file "duplicate" or a cross-file "conflict" with wildly
// disagreeing values -- confirmed on geo_indicators_economics__wages_median.json
// (pov_escat01/agecat01 fully explain what a prior pass misdiagnosed as a
// "dropped NAICS dimension" bug) and geo_indicators_economics__business_
// revenue.json (the `industry` field IS the NAICS 2-digit sector code that
// pass claimed was dropped -- it has 19 real values: '00','11','21','22',...
// '81', the standard NAICS-2017 2-digit sectors -- it was never dropped from
// the data, just never read by the identity key or the render path).
const EXTRA_DIMENSION_FIELDS = ['grade_code', 'pov_escat01', 'agecat01', 'industry', 'firm_type01', 'sex', 'immig', 'ed_acs03', 'racethd', 'emp_meas01'];

export function identityKey(row) {
  const mk = metricKey(String(row.indicator_id ?? row.indicator ?? ''));
  const extra = EXTRA_DIMENSION_FIELDS.filter((f) => row[f] != null)
    .map((f) => `|${f}:${row[f]}`)
    .join('');
  return [mk, geoTypeKey(row), geoKey(row), String(row.year ?? 'noyear'), raceKey(row), row.measure ?? 'nomeasure'].join('||') + extra;
}

export function classifyCluster(entries) {
  const distinctRawIds = new Set(entries.map((e) => e.row.indicator_id ?? e.row.indicator));
  const values = entries.map((e) => num(e.row.value)).filter((v) => v !== null);
  let maxAbsDiff = 0;
  let maxRelDiff = 0;
  for (let i = 0; i < values.length; i++) {
    for (let j = i + 1; j < values.length; j++) {
      const abs = Math.abs(values[i] - values[j]);
      const rel = abs / (Math.max(Math.abs(values[i]), Math.abs(values[j])) || 1);
      maxAbsDiff = Math.max(maxAbsDiff, abs);
      maxRelDiff = Math.max(maxRelDiff, rel);
    }
  }
  let bucket;
  if (distinctRawIds.size === 1) {
    bucket = 'TRUE_DUPLICATE_SAME_ID';
  } else if (values.length < 2) {
    bucket = 'UNVERIFIABLE_MISSING_VALUES';
  } else if (maxAbsDiff < 0.0051 || maxRelDiff < 0.01) {
    bucket = 'LIKELY_TRUE_DUPLICATE_VALUES_AGREE';
  } else if (maxRelDiff > 0.5) {
    bucket = 'LIKELY_FALSE_POSITIVE_OR_CONFLICT_LARGE_GAP';
  } else {
    bucket = 'NEEDS_REVIEW_MODERATE_GAP';
  }
  return { bucket, distinctRawIds: [...distinctRawIds], maxAbsDiff, maxRelDiff };
}

export function sampleRow(file, row) {
  return {
    file,
    indicator_id: row.indicator_id,
    indicator: row.indicator,
    value: row.value,
    year: row.year,
    geo: geoKey(row),
    geo_type: geoTypeKey(row),
    race: raceKey(row),
    measure: row.measure,
    source: row.source,
    domain: row.domain,
  };
}
