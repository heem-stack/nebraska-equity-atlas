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

// Race identity: raceth_label/race_group are both human-readable strings
// across every file inspected (even files that ALSO carry a numeric
// raceth code alongside raceth_label) -- normalizing case/whitespace on
// the label is far more reliable than trying to cross-walk numeric race
// codes between files that may use different code systems.
export function raceKey(row) {
  const label = row.raceth_label ?? row.race_group ?? row.raceth ?? 'norace';
  return String(label).trim().toLowerCase();
}

export function identityKey(row) {
  const mk = metricKey(String(row.indicator_id ?? row.indicator ?? ''));
  // grade_code is a real extra dimension on school-level demographics rows
  // (geo_indicators_demographics_part1/2/3.json) -- without it, every grade
  // at the same school/race/measure collapses onto one key and looks like a
  // same-file "duplicate" that's really just a different grade.
  const extra = row.grade_code != null ? `|grade:${row.grade_code}` : '';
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
