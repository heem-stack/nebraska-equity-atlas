'use strict';
/**
 * hmda: independent verification of HMDA series against the CFPB/FFIEC Data Browser API (open, no key).
 *  - hmda_loan_decisions / hmda_originations / hmda_denial_rate / hmda_avg_loan_amount (state + sample of counties, 2018-2025)
 *  - cfpb_hmda_mortgage_denial_rate_ne_2024 (legacy fold), mortgage_denial_rate (2022 legacy), economics.hmda_home_purchase_denial_race_2024/2025
 * Race groups are mapped here independently: HMDA applicant race (any ethnicity) for white/black/asian/aian/nhpi/multiracial("2 or more minority races"),
 * Hispanic = applicant ethnicity "Hispanic or Latino" (any race).
 */
const B = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations';
const CSV = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/csv';
const RACES = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
const YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];

async function pull(http, geoQ, year) {
  const out = {};
  const put = (g, a) => { (out[g] = out[g] || {})[a.actions_taken] = { count: a.count, sum: a.sum }; };
  const base = { ...geoQ, years: year, actions_taken: '1,2,3' };
  for (const a of (await http.get(B, { params: base })).aggregations) put('all', a);
  for (const a of (await http.get(B, { params: { ...base, ethnicities: 'Hispanic or Latino' } })).aggregations) put('hispanic', a);
  const rev = Object.fromEntries(Object.entries(RACES).map(([g, v]) => [v, g]));
  for (const a of (await http.get(B, { params: { ...base, races: Object.values(RACES).join(',') } })).aggregations) if (rev[a.races]) put(rev[a.races], a);
  return out;
}

async function coreSeries({ ledger, http, served, log }) {
  const counties = served.countySample(Number(process.env.HMDA_COUNTIES || 20));
  const geos = [['state', '31', { states: 'NE' }], ...counties.map((c) => ['county', c, { counties: c }])];
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  for (const year of YEARS) {
    for (const [lv, gid, q] of geos) {
      if (!served.hasShard(lv, gid)) continue;
      const data = await pull(http, q, year);
      for (const race of ['all', 'hispanic', ...Object.keys(RACES)]) {
        const d = data[race] || {};
        const n1 = d[1] ? d[1].count : 0, n2 = d[2] ? d[2].count : 0, n3 = d[3] ? d[3].count : 0; const dec = n1 + n2 + n3;
        const exp = {
          hmda_loan_decisions: dec > 0 ? dec : null,
          hmda_originations: dec > 0 ? n1 : null,
          hmda_denial_rate: dec >= 100 ? Math.round(((100 * n3) / dec) * 100) / 100 : null,
          hmda_avg_loan_amount: n1 >= 25 && d[1].sum ? Math.round(d[1].sum / n1) : null,
        };
        for (const [iid, src] of Object.entries(exp)) {
          const rows = served.rowsFor(lv, gid, iid).filter((r) => r.race === race && Number(r.year) === year);
          const unit = iid === 'hmda_denial_rate' ? 'percent' : iid === 'hmda_avg_loan_amount' ? 'dollars' : 'count';
          const cand = {};
          if (iid === 'hmda_denial_rate' && dec > 0) { cand.denominator_covered_pop = Math.round(((100 * n3) / (n1 + n3 || 1)) * 100) / 100; cand.denominator_total_pop = Math.round(((100 * n3) / dec) * 100) / 100; }
          if (!rows.length) {
            if (src !== null && dec >= 0) ledger.record({ family: `hmda_${lv}`, series_id: iid, indicator_id: iid, source: 'CFPB HMDA Data Browser aggregations', geo_level: lv, geo_id: gid, race, year, served: null, source_value: src, unit, pipeline_step: 'scripts/data-pull/housing/hmda.mjs (coverage)' });
            continue;
          }
          for (const r of rows) {
            if (r.suppressed && r.value === null) {
              // the suppression is only legitimate when the documented rule applies (decisions<100 for the rate, originations<25 for the amount)
              ledger.record({ family: `hmda_${lv}_suppressed_note`, indicator_id: iid, source: 'HMDA', geo_level: lv, geo_id: gid, race, year, served: 0, source_value: 0, unit: 'count' });
              if (src !== null) ledger.record({ family: `hmda_${lv}_suppressed_but_source_ok`, series_id: iid, indicator_id: iid, source: 'HMDA', geo_level: lv, geo_id: gid, race, year, served: null, source_value: src, unit });
              continue;
            }
            ledger.record({ family: `hmda_${lv}`, series_id: iid, indicator_id: iid, source: 'CFPB HMDA Data Browser aggregations (actions 1,2,3)', geo_level: lv, geo_id: gid, race, year, served: r.value, source_value: src, unit, candidates: cand, pipeline_step: 'scripts/data-pull/housing/hmda.mjs' });
          }
        }
      }
    }
    log(`HMDA ${year} done`);
  }
}

async function legacySeries({ ledger, http, served, log }) {
  // (a) cfpb_hmda_mortgage_denial_rate_ne_2024: state, same universe as hmda_denial_rate but WITHOUT the n<100 suppression
  const d24 = await pull(http, { states: 'NE' }, 2024);
  const d22 = await pull(http, { states: 'NE' }, 2022);
  const rate = (d) => { const n1 = d[1] ? d[1].count : 0, n2 = d[2] ? d[2].count : 0, n3 = d[3] ? d[3].count : 0; const dec = n1 + n2 + n3; return { dec, v: dec ? Math.round(((100 * n3) / dec) * 100) / 100 : null }; };
  for (const r of served.rowsFor('state', '31', 'cfpb_hmda_mortgage_denial_rate_ne_2024')) {
    const x = rate(d24[r.race] || {});
    ledger.record({ family: 'hmda_legacy_cfpb_2024', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CFPB HMDA aggregations 2024', geo_level: 'state', geo_id: '31', race: r.race, year: r.year, served: r.value, source_value: x.v, unit: 'percent', pipeline_step: 'legacy fold_housing (source tag cx__src_trackc__cfpb_hmda_2024_ne_aggregations)' });
    if (x.dec > 0 && x.dec < 100 && !r.suppressed) ledger.record({ family: 'hmda_legacy_cfpb_2024_unsuppressed_small_n', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CFPB HMDA 2024: decisions=' + x.dec + ' (<100) but served unsuppressed while hmda_denial_rate suppresses the same cell', geo_level: 'state', geo_id: '31', race: r.race, year: r.year, served: r.value, source_value: null, unit: 'percent', pipeline_step: 'legacy fold_housing: no small-n rule; sibling hmda_denial_rate suppresses (decisions<100)', proposed_fix: 'apply the decisions<100 suppression, or retire in favour of hmda_denial_rate' });
  }
  // (b) mortgage_denial_rate 2022 (proportion) with served numerator/denominator
  for (const r of served.rowsFor('state', '31', 'mortgage_denial_rate')) {
    const prop = (g) => { const x = rate(d22[g] || {}); return x.v === null ? null : Math.round(x.v * 100) / 10000; };
    const own = d22[r.race] ? prop(r.race) : null;
    const hit = Object.keys(d22).find((g) => g !== r.race && prop(g) !== null && Math.abs(prop(g) - r.value) <= 0.00006);
    const c = ledger.record({ family: 'hmda_legacy_mortgage_denial_rate_2022', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CFPB HMDA aggregations 2022', geo_level: 'state', geo_id: '31', race: r.race, year: r.year, served: r.value, source_value: own, unit: 'proportion', pipeline_step: 'legacy fold_housing mortgage_denial_rate (2022)' });
    if (!c.match && hit && !(own !== null && Math.abs(own - r.value) <= 0.00006)) {
      const row = ledger.rows[ledger.rows.length - 1];
      row.root_cause = 'race_category_mapping_error'; row.severity = 'high';
      row.proposed_fix = `served race '${r.race}' (${r.value}) equals the HMDA 2022 rate of group '${hit}' (${prop(hit)}); the legacy labels are shifted (asian->other, nhpi->multiracial, 2+minority->people_of_color). Re-key by the HMDA group.`;
    }
  }
  // (c) home-purchase denial = denied / (originated + denied), loan_purposes=1, via the CSV view for each race group (two filters allowed)
  const pc = {};
  const csvCounts = async (year, params) => {
    const t = await http.get(CSV, { params: { states: 'NE', years: year, loan_purposes: 1, ...params }, raw: true, timeoutMs: 300000 });
    const L = t.split(/\r?\n/); const H = L[0].split(','); const ia = H.indexOf('action_taken'); const cnt = {};
    for (const l of L.slice(1)) { if (!l) continue; const c = l.split(','); cnt[c[ia]] = (cnt[c[ia]] || 0) + 1; }
    return cnt;
  };
  const agg = await (async () => {
    const o = {};
    for (const year of [2024, 2025]) {
      const a = await http.get(B, { params: { states: 'NE', years: year, loan_purposes: 1, actions_taken: '1,3' } });
      const m = {}; for (const x of a.aggregations) m[x.actions_taken] = x.count; o[year] = m;
    }
    return o;
  })();
  for (const year of [2024, 2025]) {
    const iid = `economics.hmda_home_purchase_denial_race_${year}`;
    const exp = {};
    const m = agg[year]; exp.all = (100 * m[3]) / (m[1] + m[3]);
    for (const [g, name] of Object.entries(RACES)) {
      if (g === 'multiracial') continue;
      const c = await csvCounts(year, { races: name });
      pc[`${year}|${g}`] = c; exp[g] = c[1] + c[3] > 0 ? (100 * (c[3] || 0)) / ((c[1] || 0) + (c[3] || 0)) : null;
    }
    const servedRows = served.rowsFor('state', '31', iid);
    const others = servedRows.filter((r) => r.race !== 'all' && r.value !== null).map((r) => r.value);
    const meanOthers = others.reduce((a, b) => a + b, 0) / others.length;
    for (const r of servedRows) {
      const c = ledger.record({ family: 'hmda_home_purchase_state', series_id: iid, indicator_id: iid, source: 'CFPB HMDA csv/aggregations, loan_purpose=1, denied/(originated+denied)', geo_level: 'state', geo_id: '31', race: r.race, year, served: r.value, source_value: exp[r.race] === undefined ? null : exp[r.race], unit: 'percent', pipeline_step: 'legacy fold_housing (source tag not in repo)' });
      if (!c.match && r.race === 'all' && Math.abs(r.value - meanOthers) < 0.0001) {
        const row = ledger.rows[ledger.rows.length - 1];
        row.root_cause = 'derived_from_derived_unweighted_mean_of_subgroup_rates'; row.severity = 'high';
        row.proposed_fix = `served all=${r.value.toFixed(4)} equals the unweighted mean of the group rates (${meanOthers.toFixed(4)}); HMDA home-purchase all-applicant denial rate is ${exp.all.toFixed(4)} (denied/(originated+denied), all races incl. joint/not available). Recompute 'all' from the all-applicant counts.`;
      }
    }
  }
  ledger.recordUnverified('hmda_multiyear_home_purchase', { series: 'economics.hmda_home_purchase_denial_race_2024/2025 multiracial', reason: 'no multiracial row served; Hispanic row absent (HMDA race/ethnicity are separate fields); noted only', bestSource: 'n/a', credential: 'none' });
}

async function run(ctx) {
  const which = (process.env.HMDA_PARTS || 'core,legacy').split(',');
  if (which.includes('core')) await coreSeries(ctx);
  if (which.includes('legacy')) await legacySeries(ctx);
}
module.exports = { run };
