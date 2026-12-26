'use strict';
/**
 * nea_business_revenue_per_firm_all (legacy export of the 2012 Survey of Business Owners company summary): state + all counties, 2012.
 * Source: api.census.gov/data/2012/sbo/cs (RCPALL in $1,000 / FIRMALL). 2007 SBO is not served by the Census API (unverified).
 * Nominal value = RCPALL*1000/FIRMALL. The site value is compared with the nominal value and with CPI-U (2022/2012) inflated.
 */
const L = require('./census_nonacs_lib.cjs');
const CPI_2012 = 229.594, CPI_2022 = 292.655;   // CPI-U annual averages (BLS CUUR0000SA0); used only to explain a ratio
const FACTOR = CPI_2022 / CPI_2012;
const MAP = { all: ['96', '001'], white: ['92', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], multiracial: ['80', '001'], people_of_color: ['90', '001'], hispanic: ['00', '020'] };

async function run({ ledger, served, http, log }) {
  const src = {}; // `${lvl}|${id}` -> Map
  for (const lvl of ['state', 'county']) {
    const p = { get: 'NAME,FIRMALL,RCPALL,RACE_GROUP,SEX,ETH_GROUP,VET_GROUP,RCPSZFI,NAICS2012', for: lvl === 'state' ? 'state:31' : 'county:*', NAICS2012: '00' }; if (lvl === 'county') p.in = 'state:31';
    const rows = L.objs(await L.cget(http, `${L.BASE}/2012/sbo/cs`, p)).filter((r) => r.SEX === '001' && r.VET_GROUP === '001' && r.RCPSZFI === '001');
    for (const r of rows) {
      const id = lvl === 'state' ? '31' : '31' + r.county;
      for (const [race, [rg, eg]] of Object.entries(MAP)) {
        if (r.RACE_GROUP !== rg || r.ETH_GROUP !== eg) continue;
        const f = L.num(r.FIRMALL), v = L.num(r.RCPALL);
        const m = (src[`${lvl}|${id}`] ||= new Map()); m.set(`${race}|2012`, f && v ? v * 1000 / f : null);
      }
    }
  }
  let cells = 0; const ids = [['state', '31'], ...served.NE_COUNTIES.map((c) => ['county', c])];
  for (const [lvl, id] of ids) {
    const rows = (L.rowsOf(served, lvl, id, 'nea_business_revenue_per_firm_all') || []).filter((r) => r.year === 2012);
    const srcMap = src[`${lvl}|${id}`] || new Map();
    cells += L.compareCells({ ledger, family: 'SBO 2012', indicatorId: 'nea_business_revenue_per_firm_all', level: lvl, geoId: id, source: 'Census 2012 sbo/cs RCPALL/FIRMALL (nominal)', rows, srcMap, unit: 'usd', years: new Set([2012]),
      rootOverride: (k, sv, srcv) => {
        const race = k.split('|')[0];
        if (sv === null) return { root_cause: 'coverage_gap_served_missing', severity: 'medium' };
        if (srcv && sv && Math.abs(sv / (srcv * FACTOR) - 1) < 2e-4) return race === 'multiracial'
          ? { root_cause: 'race_category_mapping_error_some_other_race_labeled_multiracial', severity: 'high' }
          : { root_cause: 'unit_constant_dollars_cpi_2012_to_2022_undisclosed', severity: 'high' };
        return { root_cause: 'unreproducible_vs_sbo_2012', severity: 'medium' };
      },
      pipeline_step: 'scripts/data-pull/wiring/derive-business-revenue.mjs (legacy geo_indicators_economics__business_revenue.json)', proposed_fix: 'store nominal 2012 dollars (or state the constant-dollar year in the label); do not map SBO Some Other Race to multiracial' }).compared;
  }
  ledger.recordUnverified('SBO 2007', { series: 'nea_business_revenue_per_firm_all (year 2007)', reason: 'Census API has no 2007 SBO dataset (only /data/2012/sbo)', best_source: 'Census SBO 2007 tables via data.census.gov (bulk download)', credential: 'none; file download only' });
  L.flushNotes(ledger, log);
  log('sbo cells', cells, 'cpi factor', FACTOR.toFixed(5));
}
module.exports = { run };
