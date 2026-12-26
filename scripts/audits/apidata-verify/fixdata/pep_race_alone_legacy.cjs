'use strict';
/**
 * Package pep_race_alone_legacy: demographics.pep_* replacement rows on ONE race basis (race alone, any ethnicity; Hispanic origin separately),
 * with true under-18 (ages 0-17) and 65+ (ages 65-84 + 85+) from single-year-of-age PEP (api.census.gov/data/2025/pep/charv).
 * Alternative basis for White (alone, non-Hispanic) is written to rows_alt_white_nonhispanic.json.
 */
const { http, served, round, row, writePackage, servedValue, countyNames } = require('./_common.cjs');
const L = require('../sources/census_nonacs_lib.cjs');
const U = 'https://api.census.gov/data/2025/pep/charv';
const YEARS = [2020, 2021, 2022, 2023, 2024, 2025];
const GROUPS = { all: ['001', '0'], white: ['002', '0'], black: ['004', '0'], aian: ['006', '0'], asian: ['012', '0'], nhpi: ['050', '0'], multiracial: ['102', '0'], hispanic: ['001', '2'], white_nh: ['002', '1'] };
const SRC = 'Census Population Estimates Program, Vintage 2025, characteristics (api.census.gov/data/2025/pep/charv), MONTH=7 (July 1), SEX=0';
const AGE_UNDER18 = ['0001', ...Array.from({ length: 17 }, (_, i) => String(i + 1).padStart(2, '0') + '00')]; // ages 0..17
const AGE_65P = [...Array.from({ length: 20 }, (_, i) => String(i + 65).padStart(2, '0') + '00'), '8599']; // 65..84 + 85+
const AGE_65_RANGES = ['6569', '7074', '7579', '8084', '8599'];
const AGE_5YR = ['0401', '0509', '1014', '1519', '2024', '2529', '3034', '3539', '4044', '4549', '5054', '5559', '6064', '6569', '7074', '7579', '8084', '8599'];
const FLAG_BASIS = 'pep_race_alone_any_ethnicity;hispanic_origin_row_overlaps_race_rows_never_sum';

// data[level][geoId][group][year] = { total, under18, p65 }
async function pullGroup(level, group, year) {
  const [pg, h] = GROUPS[group];
  const p = { get: 'POP,AGE', for: level === 'state' ? 'state:31' : 'county:*', MONTH: '7', SEX: '0', POPGROUP: pg, HISP: h, YEAR: String(year) };
  if (level === 'county') p.in = 'state:31';
  const rs = L.objs(await L.cget(http, U, p));
  const by = {};
  for (const r of rs) { const id = level === 'state' ? '31' : '31' + r.county; (by[id] = by[id] || {})[r.AGE] = Number(r.POP); }
  return by;
}

(async () => {
  const names = countyNames();
  const data = { state: {}, county: {} };
  for (const level of ['state', 'county']) for (const group of Object.keys(GROUPS)) for (const y of YEARS) {
    const by = await pullGroup(level, group, y);
    for (const [id, ages] of Object.entries(by)) {
      const total = ages['0000']; if (total === undefined) continue;
      const rec = { total, under18: null, p65: null, how65: null };
      // single-year codes: 0001 (age 0), NN00 for ages 1..84, 8599 (85+); every other code is a published age RANGE and is never summed with them
      const single = Object.keys(ages).filter((c) => c === '0001' || c === '8599' || (/^\d\d00$/.test(c) && Number(c.slice(0, 2)) >= 1 && Number(c.slice(0, 2)) <= 84));
      if (single.length === 86) {
        const sumAll = single.reduce((a, c) => a + ages[c], 0);
        if (sumAll !== total) throw new Error(`single-year ages sum ${sumAll} != total ${total}: ${level} ${id} ${group} ${y}`);
        rec.under18 = AGE_UNDER18.reduce((a, c) => a + ages[c], 0);
        rec.p65 = AGE_65P.reduce((a, c) => a + ages[c], 0); rec.how65 = 'single_years_65_to_84_plus_85plus';
        if (ages['6599'] !== undefined && ages['6599'] !== rec.p65) throw new Error(`65+ mismatch vs range code 6599 ${level} ${id} ${group} ${y}`);
      } else if (AGE_65_RANGES.every((c) => ages[c] !== undefined)) {
        // county race groups are published in 5-year age ranges only: 65+ is exact (65-69..85+); under 18 is NOT formable (ranges 10-14 and 15-19 straddle 18)
        rec.p65 = AGE_65_RANGES.reduce((a, c) => a + ages[c], 0); rec.how65 = 'five_year_ranges_6569_to_8599';
        const ranges = Object.keys(ages).filter((c) => AGE_5YR.includes(c)).reduce((a, c) => a + ages[c], 0);
        if (ranges !== total) throw new Error(`5-year ranges sum ${ranges} != total ${total}: ${level} ${id} ${group} ${y}`);
      } // else: only the total is published (White non-Hispanic, race x Hispanic cells)
      ((data[level][id] = data[level][id] || {})[group] = data[level][id][group] || {})[y] = rec;
    }
  }
  console.log('pulled: state geos', Object.keys(data.state).length, 'county geos', Object.keys(data.county).length);

  const geoName = (level, id) => (level === 'state' ? 'Nebraska' : names[id]);
  const mk = (level, id, group, y, ind, extra) => row({
    indicator_id: ind.id, indicator: ind.label, domain: 'demographics', geography_level: level, geography_id: id, geography_name: geoName(level, id),
    race_group: group === 'white_nh' ? 'white' : group, year: y, unit: ind.unit, source: SRC, vintage: '2025', ...extra,
  });
  const IND = {
    total: { id: 'demographics.pep_population_total', label: 'Population (2020\u20132025)', unit: 'count' },
    share: { id: 'demographics.pep_population_share', label: 'Share of population', unit: 'percent' },
    p65: { id: 'demographics.pep_pct_65plus_by_race', label: 'Population ages 65 and older', unit: 'percent' },
    u18: { id: 'demographics.pep_pct_under18_by_race', label: 'Population under age 18', unit: 'percent' },
  };
  const rowsReplace = [], rowsAddState = [], rowsAddCounty = [], rowsAlt = [];
  const flagFor = (group, n) => (group === 'white_nh' ? 'pep_white_alone_non_hispanic;alternative_white_basis' : group === 'hispanic' ? 'pep_hispanic_origin_any_race;overlaps_race_rows_never_sum' : FLAG_BASIS) + (n < 100 ? ';group_population_lt_100_unreliable_for_shares' : '');
  const SERVED_GROUPS = { 'demographics.pep_population_total': new Set(['aian', 'asian', 'black', 'hispanic', 'multiracial', 'nhpi', 'white']) };
  for (const level of ['state', 'county']) for (const [id, g] of Object.entries(data[level])) for (const group of Object.keys(GROUPS)) for (const y of YEARS) {
    const c = g[group] && g[group][y]; if (!c) continue; const tot = g.all[y].total;
    const isAlt = group === 'white_nh';
    const push = (r, ind, keyYearGroup) => {
      if (isAlt) { rowsAlt.push(r); return; }
      if (level === 'state') {
        const sv = servedValue('state', '31', ind.id, r.race_group, y);
        (sv ? rowsReplace : rowsAddState).push(r);
      } else rowsAddCounty.push(r);
    };
    const common = (extra) => ({ quality_flag: flagFor(group, c.total), ...extra });
    if (group !== 'all') {
      push(mk(level, id, group, y, IND.total, common({ value: c.total, suppressed: false })), IND.total);
      push(mk(level, id, group, y, IND.share, common({ value: round((100 * c.total) / tot, 4), numerator: c.total, denominator: tot, suppressed: false })), IND.share);
    }
    // age shares: base group denominators are the group's own total population
    if (c.under18 !== null) push(mk(level, id, group, y, IND.u18, common({ value: c.total ? round((100 * c.under18) / c.total, 4) : null, numerator: c.under18, denominator: c.total, suppressed: !c.total, suppression_reason: 'zero_population' })), IND.u18);
    if (c.p65 !== null) push(mk(level, id, group, y, IND.p65, common({ value: c.total ? round((100 * c.p65) / c.total, 4) : null, numerator: c.p65, denominator: c.total, suppressed: !c.total, suppression_reason: 'zero_population' })), IND.p65);
  }
  // the 'all' count/share rows are not added (the active pep_v2025_population carries 'all'); the age rows for 'all' stay (reference line).
  // Alt file: only White NH rows for the four indicators; for total/share the NH rows are the served-style rows.
  // Restrict replacement vs addition of the *served* years/groups for the age series: served only 2025 black/hispanic/white.
  writePackage('pep_race_alone_legacy', {
    'rows.json': rowsReplace, 'rows_additions_state.json': rowsAddState, 'rows_additions_county.json': rowsAddCounty, 'rows_alt_white_nonhispanic.json': rowsAlt,
  });
  const cnt = (a) => a.reduce((m, r) => ((m[r.indicator_id] = (m[r.indicator_id] || 0) + 1), m), {});
  console.log('replace', rowsReplace.length, cnt(rowsReplace)); console.log('add state', rowsAddState.length, cnt(rowsAddState)); console.log('add county', rowsAddCounty.length); console.log('alt', rowsAlt.length);
  // headline numbers
  const s = data.state['31'];
  for (const gr of ['white', 'black', 'hispanic', 'aian', 'asian', 'nhpi', 'multiracial', 'all']) { const c = s[gr][2025]; console.log(gr, c.total, 'u18', round(100 * c.under18 / c.total, 2), '65+', round(100 * c.p65 / c.total, 2)); }
})().catch((e) => { console.error(e.message); process.exit(1); });
