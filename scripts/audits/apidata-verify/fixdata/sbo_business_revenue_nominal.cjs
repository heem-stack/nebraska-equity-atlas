'use strict';
/**
 * Package sbo_business_revenue_nominal: nominal 2012 dollars for nea_business_revenue_per_firm_all (all firms) and
 * nea.business_revenue_per_firm 2012 (employer firms), from api.census.gov/data/2012/sbo/cs (Survey of Business Owners 2012).
 * 'multiracial' served label is SBO RACE_GROUP 80 'Some other race' -> relabelled to race_group 'other'.
 */
const { http, served, round, row, writePackage, countyNames } = require('./_common.cjs');
const L = require('../sources/census_nonacs_lib.cjs');
const U = 'https://api.census.gov/data/2012/sbo/cs';
const MAP = { all: ['96', '001'], white: ['92', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], other: ['80', '001'], people_of_color: ['90', '001'], hispanic: ['00', '020'] };
const LAB = { all: 'All firms classifiable by gender, ethnicity, race and veteran status', white: 'Nonminority-owned (White non-Hispanic proxy)', black: 'Black', aian: 'Native American', asian: 'Asian American', nhpi: 'Pacific Islander', other: 'Some other race', people_of_color: 'People of color (minority-owned)', hispanic: 'Latino' };
const SRC = 'Census Survey of Business Owners 2012, Company Summary (api.census.gov/data/2012/sbo/cs), NAICS2012=00, SEX=001, VET_GROUP=001, RCPSZFI=001; nominal 2012 dollars = RCPALL($1,000) x 1000 / FIRMALL';
const SRC_EMP = 'Census Survey of Business Owners 2012, Company Summary (api.census.gov/data/2012/sbo/cs), NAICS2012=00, SEX=001, VET_GROUP=001, RCPSZFI=001; nominal 2012 dollars = RCPPDEMP($1,000) x 1000 / FIRMPDEMP (employer firms)';

(async () => {
  const names = countyNames();
  const src = {}; // id -> race -> {...}
  for (const level of ['state', 'county']) {
    const p = { get: 'NAME,FIRMALL,RCPALL,FIRMALL_S,RCPALL_S,FIRMPDEMP,RCPPDEMP,FIRMPDEMP_S,RCPPDEMP_S,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,RCPSZFI,NAICS2012', for: level === 'state' ? 'state:31' : 'county:*', NAICS2012: '00' };
    if (level === 'county') p.in = 'state:31';
    const rows = L.objs(await L.cget(http, U, p)).filter((r) => r.SEX === '001' && r.VET_GROUP === '001' && r.RCPSZFI === '001');
    for (const r of rows) {
      const id = level === 'state' ? '31' : '31' + r.county;
      for (const [race, [rg, eg]] of Object.entries(MAP)) if (r.RACE_GROUP === rg && r.ETH_GROUP === eg) (src[id] = src[id] || {})[race] = r;
    }
  }
  console.log('geos', Object.keys(src).length);
  const out = { replace: [], add: [], emp_replace: [], emp_add: [] };
  const cmp = [];
  const servedMult = [];
  for (const id of Object.keys(src)) {
    const level = id === '31' ? 'state' : 'county';
    for (const race of Object.keys(MAP)) {
      const r = src[id][race]; if (!r) continue;
      const firms = L.num(r.FIRMALL), rcp = L.num(r.RCPALL);
      if (!firms) continue; // no firms: source publishes nothing for the cell
      const withheld = !rcp; // RCPALL 0 with firms>0 is the SBO withheld/disclosure placeholder (receipts cannot be zero with firms present)
      const v = withheld ? null : round((rcp * 1000) / firms, 2);
      const key = (rrow) => rrow;
      const servedRaces = { all: 'all', white: 'white', black: 'black', aian: 'aian', asian: 'asian', nhpi: 'nhpi', other: 'multiracial', people_of_color: 'people_of_color', hispanic: 'hispanic' };
      const sv = served.rowsFor(level, id, 'nea_business_revenue_per_firm_all').find((x) => x.year === 2012 && x.race === servedRaces[race]);
      const rseF = r.FIRMALL_S, rseR = r.RCPALL_S;
      const flag = [`sbo_2012_nominal_dollars`, race === 'other' ? 'relabelled_from_multiracial;sbo_some_other_race' : race === 'white' ? 'sbo_nonminority_proxy_for_white' : race === 'hispanic' ? 'sbo_hispanic_any_race' : race === 'all' ? 'sbo_classifiable_firms_excludes_publicly_held' : 'sbo_race_group_any_ethnicity', `rse_firms_pct=${rseF}`, `rse_receipts_pct=${rseR}`, Number(rseR) >= 40 || Number(rseF) >= 40 ? 'rse_ge_40_pct_unreliable' : null, withheld ? 'receipts_withheld_by_source' : null].filter(Boolean).join(';');
      const rr = row({ indicator_id: 'nea_business_revenue_per_firm_all', indicator: 'Average business revenue per firm', domain: 'economics', geography_level: level, geography_id: id, geography_name: level === 'state' ? 'Nebraska' : names[id], race_group: race, raceth_label: LAB[race], year: 2012, value: v, unit: 'usd', numerator: rcp ? rcp * 1000 : null, denominator: firms, suppressed: withheld, suppression_reason: 'not_published', quality_flag: flag, source: SRC, vintage: '2012' });
      (sv ? out.replace : out.add).push(rr);
      if (sv) { const ratio = sv.value && v ? sv.value / v : null; servedMult.push({ id, race, served: sv.value, nominal: v, ratio }); cmp.push({ geo: id, race, served_value: sv.value, nominal: v, ratio: ratio && Math.round(ratio * 1e6) / 1e6 }); }
      // employer-firm basis (nea.business_revenue_per_firm 2012)
      const ef = L.num(r.FIRMPDEMP), er = L.num(r.RCPPDEMP);
      const svE = served.rowsFor(level, id, 'nea.business_revenue_per_firm').find((x) => x.year === 2012 && x.race === servedRaces[race]);
      if (svE) {
        const ev = ef && er ? round((er * 1000) / ef, 2) : null;
        const er2 = row({ indicator_id: 'nea.business_revenue_per_firm', indicator: 'Average revenue per firm', domain: 'economics', geography_level: level, geography_id: id, geography_name: level === 'state' ? 'Nebraska' : names[id], race_group: race, raceth_label: LAB[race], year: 2012, value: ev, unit: 'usd', numerator: er ? er * 1000 : null, denominator: ef || null, suppressed: ev === null, suppression_reason: 'not_published', quality_flag: `sbo_2012_nominal_dollars;employer_firms_only;relabelled_from_multiracial;sbo_some_other_race;rse_firms_pct=${r.FIRMPDEMP_S};rse_receipts_pct=${r.RCPPDEMP_S}`, source: SRC_EMP, vintage: '2012' });
        out.emp_replace.push(er2); cmp.push({ geo: id, race, id_series: 'nea.business_revenue_per_firm', served_value: svE.value, nominal: ev, ratio: ev && Math.round((svE.value / ev) * 1e6) / 1e6 });
      }
    }
  }
  writePackage('sbo_business_revenue_nominal', { 'rows.json': [...out.replace, ...out.emp_replace], 'rows_additions_counties.json': out.add, 'comparison_vs_served.json': cmp });
  console.log('replace', out.replace.length, 'emp replace', out.emp_replace.length, 'additions', out.add.length);
  console.table(cmp.filter((c) => c.geo === '31'));
  const ratios = cmp.filter((c) => c.ratio).map((c) => c.ratio); console.log('ratio min/max', Math.min(...ratios), Math.max(...ratios), 'n', ratios.length);
  const unmatched = served.rowsFor('state', '31', 'nea_business_revenue_per_firm_all').filter((x) => x.year === 2012 && x.value !== null && !cmp.some((c) => c.geo === '31' && !c.id_series));
  console.log('served 2012 rows total (3 counties+state):', ['31', '31055', '31109', '31153'].map((id) => (id === '31' ? served.rowsFor('state', id, 'nea_business_revenue_per_firm_all') : served.rowsFor('county', id, 'nea_business_revenue_per_firm_all')).filter((x) => x.year === 2012 && x.value !== null).length));
})().catch((e) => { console.error(e.message); process.exit(1); });
