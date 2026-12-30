// source-verify / lib / bea-recipe.mjs  (pure)
// Breadcrumb recipe of every BEA Regional API series (the backend in lib/backends/bea.mjs), for the manifest builder (lib/manifest.mjs).
// Everything comes from the series' own spec in manifest/bea-specs.json (table, line, geography code, unit multiplier, numerator and denominator of a
// share), which was generated from the pull's metadata. Transform ids are the contract's (scripts/data-pull/_shared/recipe-contract.json).
const GEN = ['scripts/data-pull/econ_dev/bea/api_build.py', 'scripts/data-pull/econ_dev/bea/api_pull.py', 'scripts/data-pull/econ_dev/bea/bea_lib.py'];
const LEVELS = { cs: ['state', 'county'], s: ['state'], c: ['county'], m: ['state'], us: ['state'] };
const GEO_NOTE = {
  cs: 'state: GeoFips 31000; county: the 93 Nebraska county FIPS codes',
  s: 'state: GeoFips 31000', c: 'county: the 93 Nebraska county FIPS codes',
  m: 'metro / nonmetro portion of Nebraska (GeoFips 31998 / 31999) served on the state geography',
  us: 'national series (United States) served on the state geography',
};

/** recipe body (without series_id) for a registry series whose bea-specs.json entry is `spec` (api: true) */
export function beaRecipe(id, entry = {}, spec) {
  const dataset = spec.dataset || 'Regional';
  const share = spec.kind === 'share';
  const sel = share ? { numerator: { table: spec.num.table, line: spec.num.line }, denominator: { table: spec.den.table, line: spec.den.line } } : { table: spec.table, line: spec.line };
  const mult = Number.isInteger(spec.mult) ? spec.mult : 0;
  const tid = share ? 'share_pct' : mult ? 'other' : 'published_value';
  const formula = share ? '100 * DataValue(numerator line) / DataValue(denominator line), each as published (unit multiplier applied)' : mult ? `DataValue x 10^${mult} (UNIT_MULT ${mult}: the published unit is ${spec.bea_unit || 'scaled'}; the pipeline serves whole units)` : 'DataValue as published';
  return {
    source: { system: 'bea-regional', api: 'apps.bea.gov/api/data', dataset },
    request: { template: `https://apps.bea.gov/api/data?method=GetData&datasetname=${dataset}&TableName={table}&LineCode={line|ALL}&GeoFips={geo}&Year=ALL&ResultFormat=JSON` + '&{credential supplied at run time, never recorded}', note: 'LineCode=ALL accepts one geography; county pulls use one request per line over all counties (lib/backends/bea.mjs)' },
    vintage: { rule: spec.quarterly ? 'served year and quarter = the BEA period (YYYYQn); a BEA release revises earlier values, so the fetch time and table release date are recorded' : 'served year = the BEA calendar year; a BEA release revises earlier values, so the fetch time and table release date are recorded' },
    geography: { levels: LEVELS[spec.geos] || ['state', 'county'], note: GEO_NOTE[spec.geos] || null },
    selection: sel,
    transform: { id: tid, formula },
    rounding: { decimals: Number.isInteger(entry.decimals) ? entry.decimals : 0, tolerance: share ? 'shares are stored round(x, 6); published values are stored unrounded: the tolerance is the precision the value is written with' : 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'administrative_estimate_no_margin', fields: [], note: 'BEA publishes no margin of error; a (D) disclosure comes back as 0 in the county tables, and a served null with a suppression flag against it is NULL_CONFIRMED' },
    generator: GEN,
  };
}
