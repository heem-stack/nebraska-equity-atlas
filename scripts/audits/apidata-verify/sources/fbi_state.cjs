'use strict';
/**
 * FBI Crime Data Explorer, Nebraska STATE level: arrests by race (all offenses and by offense), hate-crime incidents and
 * known offenders, SHR homicide victims/offenders; counts, rates per 100,000 (denominators re-pulled from Census PEP),
 * reporting-coverage flags, and the offense-ID -> indicator mapping.
 *
 * Host: the keyless CDE host (cde.ucr.cjis.gov/LATEST) serves the same backend as the api.data.gov gateway
 * (api.usa.gov/crime/fbi/cde). The gateway returns 503 for heavy /arrest/* and /shr/* routes (observed 2026-12-23); /hate-crime works on both
 * and is cross-checked below.
 */
const B = 'https://cde.ucr.cjis.gov/LATEST';
const GW = 'https://api.usa.gov/crime/fbi/cde';
const CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Multiple: 'multiracial', Unknown: 'unknown' };
const BIAS = { 'Anti-White': 'white', 'Anti-Black or African American': 'black', 'Anti-American Indian or Alaska Native': 'aian', 'Anti-Asian': 'asian', 'Anti-Native Hawaiian or Other Pacific Islander': 'nhpi', 'Anti-Hispanic or Latino': 'hispanic', 'Anti-Multiple Races, Group': 'multiracial' };
const POP5 = ['white', 'black', 'aian', 'asian', 'nhpi'];

// offense group -> {ids pulled by the pipeline, independent target from the /all response}
const GROUPS = {
  homicide: { ids: [11, 12], t: [['Offense Name', 'Murder and Nonnegligent Homicide'], ['Offense Name', 'Manslaughter by Negligence']] },
  rape_legacy_definition: { ids: [20], t: [['Offense Name', 'Rape (Legacy)']] },
  robbery: { ids: [30], t: [['Offense Name', 'Robbery']] },
  aggravated_assault: { ids: [50], t: [['Offense Name', 'Aggravated Assault']] },
  simple_assault: { ids: [55], t: [['Offense Name', 'Simple Assault']] },
  larceny_theft: { ids: [70], t: [['Offense Name', 'Larceny']] },
  arson: { ids: [110], t: [['Offense Name', 'Arson']] },
  stolen_property: { ids: [210], t: [['Offense Name', 'Stolen Property']] },
  vandalism: { ids: [220], t: [['Offense Name', 'Vandalism']] },
  weapons: { ids: [230], t: [['Offense Name', 'Weapons']] },
  drug_all: { ids: [150, 152, 153, 154, 155, 157, 158, 159, 160], t: [['Offense Category', 'Drug/Narcotic Offenses']] },
  drug_sale_manufacturing: { ids: [152, 153, 154, 155], t: [['Offense Name', 'Drug Sale/Manufacturing']] },
  dui: { ids: [260], t: [['Offense Name', 'Drive Under the Influence']] },
  liquor_law: { ids: [270], t: [['Offense Name', 'Liquor Law Violations']] },
  disorderly_conduct: { ids: [290], t: [['Offense Name', 'Disorderly Conduct']] },
  vagrancy: { ids: [300], t: [['Offense Name', 'Vagrancy']] },
  family_offenses: { ids: [250], t: [['Offense Category', 'Family Offenses, Nonviolent']] },
  fraud: { ids: [190], t: [['Offense Name', 'Fraud']] },
  all_other: { ids: [310], t: [['Offense Name', 'All Other Offenses']] },
  forgery_counterfeiting: { ids: [180], t: [['Offense Name', 'Counterfeiting/Forgery']] },
  embezzlement: { ids: [200], t: [['Offense Name', 'Embezzlement']] },
  sex_offenses_nonforcible: { ids: [240], t: [['Offense Category', 'Sex Offenses, Non-forcible']] },
  human_trafficking: { ids: [101], t: [['Offense Name', 'Human Trafficking']] },
};
// burglary / motor vehicle theft: ids 60 and 90 are mapped by the pipeline from 2019 totals; verify both ways
const BURG_MVT = { burglary: ['Offense Name', 'Burglary'], motor_vehicle_theft: ['Offense Name', 'Motor Vehicle Theft'] };

async function run({ ledger, http, served, log }) {
  const SRC = 'FBI CDE (api.data.gov gateway; keyless host mirror)';
  const years = Array.from({ length: 35 }, (_, i) => 1991 + i);
  const sv = (id) => served.loadServed('state', '31').rows.filter((r) => r.indicator_id === id);
  const svBy = (id) => { const m = new Map(); for (const r of sv(id)) m.set(`${r.race}|${r.year}`, r); return m; };
  const key = ['key', 'CENSUS_API_KEY'];

  // ---- independent denominators: Census PEP
  const pop = {}; // year -> {total,white,black,aian,asian,nhpi}
  const R19 = { 0: 'total', 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi' };
  const a19 = await http.get('https://api.census.gov/data/2019/pep/charagegroups', { params: { get: 'POP,RACE,DATE_CODE', HISP: '0', AGEGROUP: '0', for: 'state:31' }, secretParam: key });
  for (const r of a19.slice(1)) { const dc = +r[2]; if (dc >= 3 && dc <= 12 && R19[+r[1]]) (pop[2007 + dc] ||= {})[R19[+r[1]]] = +r[0]; }
  const PG = { '001': 'total', '002': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi' };
  for (let y = 2020; y <= 2025; y++) {
    try {
      const a = await http.get('https://api.census.gov/data/2025/pep/charv', { params: { get: 'POP,POPGROUP,MONTH', YEAR: String(y), AGE: '0000', SEX: '0', HISP: '0', for: 'state:31' }, secretParam: key });
      for (const r of a.slice(1)) { if (r[2] !== '7' || !PG[r[1]]) continue; (pop[y] ||= {})[PG[r[1]]] = +r[0]; }
    } catch (e) { log('PEP charv', y, e.message.slice(0, 80)); }
  }

  // ---- arrests totals + coverage per year
  const arr = {}, cov = {};
  for (const y of years) {
    try { arr[y] = await http.get(`${B}/arrest/state/NE/all`, { params: { from: `01-${y}`, to: `12-${y}`, type: 'totals' } }); } catch (e) { log('arrest', y, e.message.slice(0, 80)); }
    try {
      const c = await http.get(`${B}/arrest/state/NE/all`, { params: { from: `01-${y}`, to: `12-${y}`, type: 'counts' } });
      const covv = Object.values((c.tooltips || {})['Percent of Population Coverage']?.Nebraska || {}).filter((x) => x != null);
      const act = Object.values((c.actuals || {})['Nebraska Arrests'] || {}).filter((x) => x != null);
      const p = Object.values((c.populations || {}).population?.Nebraska || {})[0] ?? null;
      cov[y] = { pct: covv.length ? Math.round((covv.reduce((a, b) => a + b, 0) / covv.length) * 100) / 100 : null, monthly: act.length ? act.reduce((a, b) => a + b, 0) : null, fbiPop: p };
    } catch (e) { log('cov', y, e.message.slice(0, 80)); }
  }

  const cnt = svBy('nea_cj_fbi_arrests_count');
  const rate = svBy('nea_cj_fbi_arrest_rate_per100k');
  const OMAHA = (y) => y >= 2021 && y <= 2023;
  let suppressedByDesign = 0;
  const check = (fam, id, race, y, servedRow, srcVal, unit, extra = {}) => {
    if (servedRow && servedRow.suppressed) { suppressedByDesign++; return; }
    if (servedRow && servedRow.value === null) { suppressedByDesign++; return; }
    ledger.record({ family: fam, indicator_id: id, source: SRC, geo_level: 'state', geo_id: '31', race, year: y, served: servedRow ? servedRow.value : null, source_value: srcVal, unit,
      pipeline_step: extra.step || 'scripts/data-pull/justice/07_build_justice_files.py (FBI state)', proposed_fix: extra.fix || '', candidates: extra.candidates, servedNum: extra.servedNum, servedDen: extra.servedDen });
  };

  for (const y of years) {
    const a = arr[y]; if (!a) continue;
    const race = a['Arrestee Race'] || {};
    const nAll = Object.values(race).reduce((s, v) => s + (v || 0), 0);
    const c = cov[y] || {};
    // counts
    for (const [cat, slug] of Object.entries(CAT)) {
      const n = race[cat]; if (n == null) continue;
      if (slug === 'multiracial' && !n) continue;
      if ((slug === 'asian' || slug === 'nhpi') && y < 2013 && !n) continue;
      check('fbi_arrests_count', 'nea_cj_fbi_arrests_count', slug, y, cnt.get(`${slug}|${y}`), n, 'count');
    }
    check('fbi_arrests_count', 'nea_cj_fbi_arrests_count', 'all', y, cnt.get(`all|${y}`), nAll, 'count', { candidates: { other_race: race.White } });
    // rates (fresh count / fresh PEP)
    const p = pop[y];
    if (p) {
      for (const slug of [...POP5, 'all']) {
        if ((slug === 'asian' || slug === 'nhpi') && y < 2013) continue;
        const n = slug === 'all' ? nAll : race[Object.keys(CAT).find((k) => CAT[k] === slug)];
        if (n == null) continue;
        const den = slug === 'all' ? p.total : p[slug];
        const expected = Math.round((n / den) * 1e5 * 10) / 10;
        const row = rate.get(`${slug}|${y}`);
        const cand = {};
        if (c.fbiPop && slug === 'all') cand.denominator_covered_pop = Math.round((n / c.fbiPop) * 1e5 * 10) / 10;
        if (p.total && slug !== 'all') cand.denominator_total_pop = Math.round((n / p.total) * 1e5 * 10) / 10;
        check('fbi_arrest_rate', 'nea_cj_fbi_arrest_rate_per100k', slug, y, row, expected, 'per_100k', { candidates: cand, fix: 'recompute denominator from Census PEP race-alone (HISP=0) population for the same July-1 year' });
      }
    }
    // coverage-population systemic check (all-race): arrests come only from reporting agencies (mean monthly population coverage c.pct %),
    // but the served rate divides by the FULL-state PEP population. Compare with the rate on the covered population.
    if (p && c.pct != null && p.total && c.pct < 99) {
      const row = rate.get(`all|${y}`);
      if (row && !row.suppressed && row.value != null) {
        const coveredPop = p.total * (c.pct / 100);
        const covRate = Math.round((nAll / coveredPop) * 1e5 * 10) / 10;
        ledger.record({ family: 'fbi_rate_coverage_base', indicator_id: 'nea_cj_fbi_arrest_rate_per100k', source: SRC + ' (counts endpoint: Percent of Population Coverage)', geo_level: 'state', geo_id: '31', race: 'all', year: y,
          served: row.value, source_value: covRate, unit: 'per_100k', rootCause: 'wrong_denominator_or_population_base',
          pipeline_step: 'scripts/data-pull/justice/07_build_justice_files.py (rate = arrests from reporting agencies / full-state PEP population)',
          proposed_fix: `Reporting agencies cover ${c.pct}% of the state population in ${y}; the rate is understated by ${Math.round((1 - c.pct / 100) * 1000) / 10}%. Divide by covered population (PEP total x coverage) or flag every year with coverage < 99% (pipeline flags only < 90%).` });
      }
    }
    // quality flag: race completeness
    if (c.monthly) {
      const ratio = nAll / c.monthly;
      const row = cnt.get(`all|${y}`);
      const flag = row && row.extra && row.extra.quality_flag;
      const m = flag && /race_counts_cover_(\d+)pct/.exec(flag);
      if (ratio < 0.95 && !m) ledger.record({ family: 'fbi_flag', indicator_id: 'nea_cj_fbi_arrests_count', source: SRC, geo_level: 'state', geo_id: '31', race: 'all', year: y, served: null, source_value: Math.round(ratio * 100), unit: 'percent', pipeline_step: 'quality_flag', proposed_fix: 'missing race-completeness flag' });
      else if (m) ledger.record({ family: 'fbi_flag', indicator_id: 'nea_cj_fbi_arrests_count', source: SRC, geo_level: 'state', geo_id: '31', race: 'all', year: y, served: +m[1], source_value: Math.round(ratio * 100), unit: 'count', pipeline_step: 'quality_flag', proposed_fix: 'recompute race completeness flag' });
    }
  }

  // ---- Omaha PD reporting gap premise (agency-level)
  try {
    const ag = await http.get(`${B}/agency/byStateAbbr/NE`, {});
    const omaha = Object.values(ag).flat().find((x) => /OMAHA POLICE/i.test(x.agency_name));
    if (omaha) {
      for (const y of [2019, 2020, 2021, 2022, 2023, 2024]) {
        const d = await http.get(`${B}/arrest/agency/${omaha.ori}/all`, { params: { type: 'totals', from: `01-${y}`, to: `12-${y}` } }).catch(() => null);
        const n = d ? Object.values(d['Arrestee Race'] || {}).reduce((a, b) => a + (b || 0), 0) : null;
        log(`Omaha PD (${omaha.ori}) arrests ${y}: ${n}`);
      }
    }
  } catch (e) { log('omaha', e.message.slice(0, 80)); }

  // ---- hate crime state (+ gateway cross-check) and offenders
  const hc = svBy('nea_cj_fbi_hate_crime_incidents_count'), hr = svBy('nea_cj_fbi_hate_crime_incident_rate_per100k'), ho = svBy('nea_cj_fbi_hate_crime_offenders_count');
  for (const y of years) {
    let h; try { h = await http.get(`${B}/hate-crime/state/NE`, { params: { type: 'totals', from: `01-${y}`, to: `12-${y}` } }); } catch (e) { log('hate', y, e.message.slice(0, 60)); continue; }
    const bias = (h.incident_section || {}).bias || {};
    for (const [b, slug] of Object.entries(BIAS)) {
      if (!(b in bias)) continue;
      check('fbi_hate_incidents', 'nea_cj_fbi_hate_crime_incidents_count', slug, y, hc.get(`${slug}|${y}`), bias[b], 'count', { step: '07_build_justice_files.py hate' });
      if (pop[y] && POP5.includes(slug) && y >= 2010) {
        const v = Math.round((bias[b] / pop[y][slug]) * 1e5 * 100) / 100;
        check('fbi_hate_rate', 'nea_cj_fbi_hate_crime_incident_rate_per100k', slug, y, hr.get(`${slug}|${y}`), v, 'per_100k', { step: '07_build_justice_files.py hate rate' });
      }
    }
    const off = (h.bias_section || {}).offender_race || {};
    const tot = Object.values(off).reduce((s, v) => s + (v || 0), 0);
    for (const [cat, slug] of Object.entries(CAT)) if (off[cat]) check('fbi_hate_offenders', 'nea_cj_fbi_hate_crime_offenders_count', slug, y, ho.get(`${slug}|${y}`), off[cat], 'count', { step: '17c_fbi_hate_offender_state.py' });
    check('fbi_hate_offenders', 'nea_cj_fbi_hate_crime_offenders_count', 'all', y, ho.get(`all|${y}`), tot, 'count', { step: '17c_fbi_hate_offender_state.py' });
  }
  // gateway cross-check for hate (3 years)
  for (const y of [1999, 2012, 2019, 2024]) {
    try {
      const g = await http.get(`${GW}/hate-crime/state/NE`, { params: { type: 'totals', from: `01-${y}`, to: `12-${y}` }, secretParam: ['API_KEY', 'DATA_GOV_API_KEY'] });
      const k = await http.get(`${B}/hate-crime/state/NE`, { params: { type: 'totals', from: `01-${y}`, to: `12-${y}` } });
      const gv = JSON.stringify((g.incident_section || {}).bias), kv = JSON.stringify((k.incident_section || {}).bias);
      ledger.record({ family: 'fbi_gateway_vs_keyless', indicator_id: 'hate-crime bias block', source: 'api.usa.gov vs cde.ucr.cjis.gov', geo_level: 'state', geo_id: '31', race: 'all', year: y, served: gv === kv ? 1 : 0, source_value: 1, unit: 'count', pipeline_step: 'host equivalence' });
    } catch (e) { log('gateway hate', y, e.message.slice(0, 60)); }
  }

  // ---- SHR victims / offenders
  const shrV = svBy('nea_cj_fbi_shr_homicide_victims_count'), shrO = svBy('nea_cj_fbi_shr_homicide_offenders_count'), shrR = svBy('nea_cj_fbi_shr_homicide_victim_rate_per100k');
  for (const y of years) {
    let d; try { d = await http.get(`${B}/shr/state/NE`, { params: { type: 'totals', from: `01-${y}`, to: `12-${y}` } }); } catch (e) { log('shr', y, e.message.slice(0, 60)); continue; }
    for (const [side, map] of [['victim', shrV], ['offender', shrO]]) {
      const race = (d[side] || {}).race || {}, eth = (d[side] || {}).ethnicity || {};
      const tot = Object.values(race).reduce((s, v) => s + (v || 0), 0);
      const id = side === 'victim' ? 'nea_cj_fbi_shr_homicide_victims_count' : 'nea_cj_fbi_shr_homicide_offenders_count';
      check('fbi_shr', id, 'all', y, map.get(`all|${y}`), tot, 'count', { step: '17b_build_fbi_shr_file.py' });
      for (const [cat, slug] of Object.entries(CAT)) { const n = race[cat]; if (!n) continue; check('fbi_shr', id, slug === 'unknown' ? 'unknown' : slug, y, map.get(`${slug}|${y}`), n, 'count', { step: '17b_build_fbi_shr_file.py' }); }
      const hisp = eth['Hispanic or Latino']; if (hisp != null) check('fbi_shr', id, 'hispanic', y, map.get(`hispanic|${y}`), hisp, 'count', { step: '17b_build_fbi_shr_file.py (Hispanic from ethnicity block)' });
      if (side === 'victim' && y >= 2010 && pop[y]) {
        for (const slug of ['all', ...POP5]) {
          const n = slug === 'all' ? tot : race[Object.keys(CAT).find((k) => CAT[k] === slug)];
          if (n == null || (!n && slug !== 'all')) continue;
          const v = Math.round((n / (slug === 'all' ? pop[y].total : pop[y][slug])) * 1e5 * 100) / 100;
          check('fbi_shr_rate', 'nea_cj_fbi_shr_homicide_victim_rate_per100k', slug, y, shrR.get(`${slug}|${y}`), v, 'per_100k', { step: '17b_build_fbi_shr_file.py rate' });
        }
      }
    }
  }

  // ---- arrests by offense x race (sample years), mapping verification via the /all response
  const SAMPLE_YEARS = [2010, 2013, 2016, 2019, 2022, 2025];
  const groupId = (g) => `nea_cj_fbi_arrests_${g}`;
  const burgIds = {}; // resolve burglary / mvt ids from data
  for (const y of SAMPLE_YEARS) {
    const a = arr[y]; if (!a) continue;
    const tgtVal = (list) => list.reduce((s, [sec, k]) => s + ((a[sec] || {})[k] ?? 0), 0);
    const idsToPull = new Set(Object.values(GROUPS).flatMap((g) => g.pipelineIds || g.ids).concat([60, 90]));
    const byId = {};
    for (const i of idsToPull) {
      try { const d = await http.get(`${B}/arrest/state/NE/${i}`, { params: { type: 'totals', from: `01-${y}`, to: `12-${y}` }, timeout: 180000 }); byId[i] = d['Arrestee Race'] || {}; } catch (e) { log('offense', i, y, e.message.slice(0, 50)); }
    }
    const sumRace = (race, slug) => {
      if (slug === 'all') return Object.values(race).reduce((s, v) => s + (v || 0), 0);
      const cat = Object.keys(CAT).find((k) => CAT[k] === slug); return race[cat] || 0;
    };
    const resolveBM = () => {
      const s60 = sumRace(byId[60] || {}, 'all'), s90 = sumRace(byId[90] || {}, 'all');
      const b = tgtVal([BURG_MVT.burglary]), m = tgtVal([BURG_MVT.motor_vehicle_theft]);
      const near = (x, t) => Math.abs(x - t) <= Math.max(2, 0.03 * t);
      if (near(s60, b) && near(s90, m)) return { burglary: 60, motor_vehicle_theft: 90 };
      if (near(s90, b) && near(s60, m)) return { burglary: 90, motor_vehicle_theft: 60 };
      return null;
    };
    const bm = resolveBM();
    const defs = { ...GROUPS };
    if (bm) { defs.burglary = { ids: [bm.burglary], t: [BURG_MVT.burglary] }; defs.motor_vehicle_theft = { ids: [bm.motor_vehicle_theft], t: [BURG_MVT.motor_vehicle_theft] }; }
    else log('burglary/MVT id mapping could not be resolved independently for', y);
    for (const [g, def] of Object.entries(defs)) {
      if (!byId[def.ids[0]]) continue;
      const idSum = (slug) => def.ids.reduce((s, i) => s + sumRace(byId[i] || {}, slug), 0);
      // mapping check: id-sum vs named total in /all (independent of the id)
      const target = tgtVal(def.t);
      // pipeline's own id set vs the /all named total (independent of the id); the /all drug blocks double count in legacy years (sum of names > total arrests), so drug groups are skipped before 2020
      const pIds = def.pipelineIds || def.ids;
      const pSum = pIds.reduce((s2, i) => s2 + (i in byId ? sumRace(byId[i], 'all') : 0), 0);
      const isDrug = /^drug/.test(g);
      if (!(isDrug && y < 2020)) {
        const within = target ? Math.abs(pSum - target) / target <= 0.02 : pSum === 0;
        ledger.record({ family: 'fbi_offense_id_mapping', indicator_id: groupId(g) + '_count', source: SRC + ' (pipeline id set vs /all named total)', geo_level: 'state', geo_id: '31', race: 'all', year: y, served: within ? target : pSum, source_value: target, unit: 'count',
          pipeline_step: 'scripts/data-pull/justice/12_fbi_offense_state.py + 07b_build_fbi_offense_file.py (GROUPS id mapping)', rootCause: g === 'human_trafficking' ? 'wrong_offense_id_mapping_summed_unrelated_ids' : undefined, proposed_fix: g === 'human_trafficking' ? 'human_trafficking must use offense id 101 only: ids 141/142/143 are prostitution/gambling (2019: 18/6/3) or aliases of the same trafficking total (2022: 2 each), summing them overstates up to 28x' : 'remap offense ids' });
      }
      for (const slug of ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'unknown']) {
        if ((slug === 'asian' || slug === 'nhpi') && y < 2013) continue;
        const n = idSum(slug);
        const srow = svBy(groupId(g) + '_count').get(`${slug}|${y}`);
        check('fbi_arrests_by_offense', groupId(g) + '_count', slug, y, srow, n, 'count', { step: '07b_build_fbi_offense_file.py' });
        if (slug !== 'unknown' && pop[y]) {
          const den = slug === 'all' ? pop[y].total : pop[y][slug];
          const v = Math.round((n / den) * 1e5 * 10) / 10;
          check('fbi_arrests_by_offense_rate', groupId(g) + '_rate_per100k', slug, y, svBy(groupId(g) + '_rate_per100k').get(`${slug}|${y}`), v, 'per_100k', { step: '07b_build_fbi_offense_file.py rate' });
        }
      }
    }
  }
  ledger.counters = ledger.counters || {}; ledger.counters.suppressedByDesign = suppressedByDesign;
  log('fbi_state: suppressed-by-design rows skipped:', suppressedByDesign);
}
module.exports = { run };
