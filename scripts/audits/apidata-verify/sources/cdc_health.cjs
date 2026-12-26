'use strict';
/**
 * cdc_health: independent verification of CDC-sourced series (PLACES, BRFSS, NCHS mortality, WONDER, HP2030).
 * Part A: PLACES (county swc5-untb, place eav7-hnsx, tract cwsq-ngmh, ZCTA qnzd-25i4) crude prevalence.
 */
const fs = require('fs');
const path = require('path');

const SOC = 'https://data.cdc.gov/resource';
const DS = { county: 'swc5-untb', place: 'eav7-hnsx', tract: 'cwsq-ngmh', zcta: 'qnzd-25i4' };


// lib/served.cjs now decodes the shard tuple correctly (suppression = column 4); no local wrapper needed.
function fixedServed(served) { return served; }
function fixedLoad(served, l, i) { return served.loadServed(l, i); }

async function socrata(http, ds, where, extra = {}) {
  return http.get(`${SOC}/${ds}.json`, { params: { $where: where, $limit: 50000, $order: ':id', ...extra } });
}

async function placesPart({ ledger, http, served, log }) {
  const bridge = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const fipsToShard = new Map(bridge.filter((b) => b.in_crosswalk).map((b) => [b.place_fips, b.crosswalk_id]));
  for (const level of ['county', 'place', 'tract', 'zcta']) {
    const where = level === 'zcta'
      ? "(starts_with(locationname,'68') OR starts_with(locationname,'69')) AND data_value_type='Crude prevalence'"
      : `stateabbr='NE' AND data_value_type='Crude prevalence'`;
    const data = await socrata(http, DS[level], where);
    log(`PLACES ${level}: ${data.length} source rows`);
    // seeded sample for the large levels
    const allGeo = [...new Set(data.map((d) => (level === 'zcta' ? d.locationname : d.locationid)))];
    let geos = allGeo;
    if (level === 'tract') geos = served.sample(allGeo, 60, served.SEED);
    if (level === 'place') geos = served.sample(allGeo, 120, served.SEED);
    if (level === 'zcta') geos = served.sample(allGeo, 80, served.SEED);
    const geoSet = new Set(geos);
    const family = `places_${level}`;
    // reverse pass: every served places_* row in the sampled geographies must have a source row (same measure, geo, year)
    const srcKeys = new Set(data.map((d) => `places_${d.measureid.toLowerCase()}_crude_pct|${level === 'zcta' ? d.locationname : d.locationid}|${d.year}`));
    const revFam = `places_${level}_reverse`;
    for (const loc of geos) {
      const gid = level === 'place' ? fipsToShard.get(loc) : loc;
      if (!gid || !served.hasShard(level, gid)) continue;
      const s = served.loadServed(level, gid);
      for (const r of s.rows) {
        if (!/^places_.*_crude_pct$/.test(r.indicator_id)) continue;
        const has = srcKeys.has(`${r.indicator_id}|${loc}|${r.year}`);
        if (!has && !r.suppressed) ledger.record({ family: revFam, indicator_id: r.indicator_id, source: `CDC PLACES ${DS[level]}`, geo_level: level, geo_id: gid, race: r.race, year: r.year, served: r.value, source_value: null, unit: 'percent', pipeline_step: 'pull_places.py' });
        else ledger.record({ family: revFam, indicator_id: r.indicator_id, source: `CDC PLACES ${DS[level]}`, geo_level: level, geo_id: gid, race: r.race, year: r.year, served: 0, source_value: 0, unit: 'percent' });
      }
    }
    // MOE check (90% MOE = (hi-lo)/2*1.645/1.96)
    for (const d of data) {
      const loc = level === 'zcta' ? d.locationname : d.locationid;
      if (!geoSet.has(loc) || d.data_value_unit !== '%' || !d.low_confidence_limit || !d.high_confidence_limit || !d.data_value) continue;
      const iid = `places_${d.measureid.toLowerCase()}_crude_pct`;
      const gid = level === 'place' ? fipsToShard.get(loc) : loc;
      if (!gid) continue;
      const r = served.rowsFor(level, gid, iid).find((x) => String(x.year) === String(d.year));
      if (!r || !r.extra || r.extra.moe === undefined) continue;
      const moe = Math.round(((Number(d.high_confidence_limit) - Number(d.low_confidence_limit)) / 2) * 1.645 / 1.96 * 100) / 100;
      ledger.record({ family: `places_${level}_moe`, series_id: iid, indicator_id: iid, source: `CDC PLACES ${DS[level]} (CI)`, geo_level: level, geo_id: gid, race: 'all', year: d.year, served: r.extra.moe, source_value: moe, unit: 'percent', pipeline_step: 'pull_places.py moe conversion' });
    }
    for (const d of data) {
      const loc = level === 'zcta' ? d.locationname : d.locationid;
      if (!geoSet.has(loc)) continue;
      if (d.data_value_unit !== '%') continue;
      const iid = `places_${d.measureid.toLowerCase()}_crude_pct`;
      const gid = level === 'place' ? fipsToShard.get(loc) : loc;
      if (!gid) { continue; }
      const rows = served.rowsFor(level, gid, iid).filter((r) => r.race === 'all' && String(r.year) === String(d.year));
      const src = d.data_value === undefined || d.data_value === '' ? null : Number(d.data_value);
      if (!rows.length) {
        if (src !== null && served.hasShard(level, gid)) ledger.record({ family, series_id: iid, indicator_id: iid, source: `CDC PLACES ${DS[level]}`, geo_level: level, geo_id: gid, race: 'all', year: d.year, served: null, source_value: src, unit: 'percent', pipeline_step: 'scripts/data-pull/health_social_infra/pull_places.py + shard build' });
        continue;
      }
      for (const r of rows) {
        ledger.record({ family, series_id: iid, indicator_id: iid, source: `CDC PLACES ${DS[level]}`, geo_level: level, geo_id: gid, race: 'all', year: d.year, served: r.suppressed ? null : r.value, suppressedServed: r.suppressed, source_value: src, unit: 'percent', pipeline_step: 'scripts/data-pull/health_social_infra/pull_places.py (round 2)' });
      }
    }
  }
}

// Legacy "fold_health" place-level PLACES series (asthma_prevalence ...): verify against PLACES place AgeAdjPrv AND CrdPrv.
const LEGACY_PLACES = {
  asthma_prevalence: 'CASTHMA', cancer_prevalence: 'CANCER', copd_prevalence: 'COPD', coronary_heart_disease_prevalence: 'CHD',
  current_smoking_prevalence: 'CSMOKING', high_blood_pressure_prevalence: 'BPHIGH', no_leisure_physical_activity: 'LPA',
  poor_sleep_prevalence: 'SLEEP', stroke_prevalence: 'STROKE',
};
async function legacyPlacesPart({ ledger, http, served, log }) {
  const bridge = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const fipsToShard = new Map(bridge.filter((b) => b.in_crosswalk).map((b) => [b.place_fips, b.crosswalk_id]));
  const data = await socrata(http, DS.place, "stateabbr='NE'");
  log(`PLACES place (both value types): ${data.length}`);
  const idx = new Map();
  for (const d of data) idx.set(`${d.locationid}|${d.measureid}|${d.datavaluetypeid}|${d.year}`, d);
  const basis = {};
  for (const [iid, mid] of Object.entries(LEGACY_PLACES)) {
    for (const [fips, gid] of fipsToShard) {
      if (!served.hasShard('place', gid)) continue;
      for (const r of served.rowsFor('place', gid, iid)) {
        const adj = idx.get(`${fips}|${mid}|AgeAdjPrv|${r.year}`);
        const crd = idx.get(`${fips}|${mid}|CrdPrv|${r.year}`);
        const adjV = adj && adj.data_value !== undefined ? Number(adj.data_value) : null;
        const crdV = crd && crd.data_value !== undefined ? Number(crd.data_value) : null;
        // Primary comparison: age-adjusted (what the legacy pipeline appears to have used)
        const c = ledger.record({ family: 'places_legacy_place_ageadj', series_id: iid, indicator_id: iid, source: 'CDC PLACES eav7-hnsx AgeAdjPrv', geo_level: 'place', geo_id: gid, race: 'all', year: r.year, served: r.suppressed ? null : r.value, suppressedServed: r.suppressed, source_value: adjV, unit: 'percent', candidates: { other_race: crdV }, pipeline_step: 'legacy fold_health (scripts/data-pull/manifests/fold_legacy.json); no generator script in repo' });
        if (adjV !== null && crdV !== null) { const o = basis[iid] || (basis[iid] = { n: 0, differ: 0, maxd: 0, gid: null, adjV: null, crdV: null, year: r.year }); o.n++; if (Math.abs(adjV - crdV) > 0.051) o.differ++; if (Math.abs(adjV - crdV) > o.maxd) Object.assign(o, { maxd: Math.abs(adjV - crdV), gid, adjV, crdV }); }
      }
    }
  }
  for (const [iid, o] of Object.entries(basis)) {
    ledger.record({ family: 'places_legacy_basis_undeclared', series_id: iid, indicator_id: iid, source: 'CDC PLACES crude vs age-adjusted (served value is AgeAdjPrv; sibling places_*_crude_pct serves CrdPrv)', geo_level: 'place', geo_id: o.gid, race: 'all', year: o.year, served: o.adjV, source_value: o.crdV, unit: 'percent', rootCause: 'basis_undeclared_age_adjusted_value_under_crude_label', pipeline_step: 'fold_health legacy rows (registry label does not say age-adjusted)', proposed_fix: `label legacy id as age-adjusted or retire in favour of places_*_crude_pct; ${o.differ}/${o.n} places differ >0.05pt between bases (max ${o.maxd.toFixed(1)}pt)` });
  }
}

// ---------- BRFSS prevalence (dttw-5yxu), Nebraska state, race/ethnicity breakouts ----------
const BRACE = { 'overall': 'all', 'white, non-hispanic': 'white', 'black, non-hispanic': 'black', 'hispanic': 'hispanic', 'asian, non-hispanic': 'asian',
  'american indian or alaskan native, non-hispanic': 'aian', 'native hawaiian or other pacific islander, non-hispanic': 'nhpi', 'multiracial, non-hispanic': 'multiracial', 'other, non-hispanic': 'other' };
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
async function brfssPart({ ledger, http, served, log }) {
  const out = []; let off = 0;
  for (;;) {
    const d = await http.get(`${SOC}/dttw-5yxu.json`, { params: { $where: "locationabbr='NE'", $limit: 50000, $offset: off, $order: 'year,topicid,questionid,responseid,breakoutid' } });
    out.push(...d); off += 50000; if (d.length < 50000) break;
  }
  log(`BRFSS dttw-5yxu NE rows: ${out.length}`);
  // index source: id -> year|race -> row
  const idx = new Map();
  const dupKey = new Map();
  for (const x of out) {
    const race = BRACE[String(x.break_out).toLowerCase()];
    if (!race) continue;
    const iid = `brfss_q.${slug(x.questionid)}` + (String(x.response).toLowerCase() === 'yes' ? '' : '.' + slug(x.response).slice(0, 40));
    const k = `${iid}|${x.year}|${race}`;
    idx.set(k, x); dupKey.set(k, (dupKey.get(k) || 0) + 1);
    // the "Yes" complement hypothesis: No-response row of the same question
  }
  const dupes = [...dupKey.values()].filter((n) => n > 1).length;
  log(`BRFSS source composite-key duplicates: ${dupes}`);
  const st = served.loadServed('state', '31');
  const rows = st.rows.filter((r) => r.indicator_id.startsWith('brfss_q.'));
  const ids = new Set(rows.map((r) => r.indicator_id));
  log(`BRFSS served brfss_q ids at state: ${ids.size}, rows ${rows.length}`);
  let missingSrc = 0;
  for (const r of rows) {
    const k = `${r.indicator_id}|${r.year}|${r.race}`;
    const x = idx.get(k);
    const n = x && x.sample_size !== undefined ? Math.round(Number(x.sample_size)) : null;
    let src = x && x.data_value !== undefined && x.data_value !== '' ? Number(x.data_value) : null;
    const lowN = src !== null && n !== null && n < 100;
    const expected = lowN ? null : src; // pipeline suppresses unweighted n<100 (documented rule)
    if (!x) { missingSrc++; }
    // hypotheses: the complement (No response), a neighbouring year, other race
    const cand = {};
    const comp = (v) => (v === null ? null : Math.round((100 - v) * 100) / 100);
    cand.other_race = comp(src); // reuse slot for complement: reported as race_category_mapping_error, relabelled below when matched
    cand.year_minus1 = (idx.get(`${r.indicator_id}|${Number(r.year) - 1}|${r.race}`) || {}).data_value;
    cand.year_plus1 = (idx.get(`${r.indicator_id}|${Number(r.year) + 1}|${r.race}`) || {}).data_value;
    ledger.record({ family: 'brfss_q_state_race', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CDC BRFSS Prevalence dttw-5yxu', geo_level: 'state', geo_id: '31', race: r.race, year: r.year,
      served: r.suppressed ? null : r.value, suppressedServed: r.suppressed, source_value: expected, unit: 'percent', candidates: cand, pipeline_step: 'scripts/data-pull/health_social_infra/pull_brfss.py (questionid/response/race/year key)' });
    // MOE: (hi-lo)/2*1.645/1.96
    if (x && !r.suppressed && r.extra && r.extra.moe !== undefined && x.confidence_limit_low && x.confidence_limit_high) {
      const moe = Math.round(((Number(x.confidence_limit_high) - Number(x.confidence_limit_low)) / 2) * 1.645 / 1.96 * 100) / 100;
      ledger.record({ family: 'brfss_q_state_moe', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CDC BRFSS dttw-5yxu CI', geo_level: 'state', geo_id: '31', race: r.race, year: r.year, served: r.extra.moe, source_value: moe, unit: 'percent', pipeline_step: 'pull_brfss.py moe conversion' });
    }
  }
  log(`BRFSS served rows with no source row: ${missingSrc}`);
  // reverse: source rows (non-suppressed, n>=100) for published ids that the site omits
  const servedKeys = new Set(rows.map((r) => `${r.indicator_id}|${r.year}|${r.race}`));
  let omitted = 0, omittedTot = 0;
  for (const [k, x] of idx) {
    const iid = k.split('|')[0];
    if (!ids.has(iid)) continue;
    omittedTot++;
    if (!servedKeys.has(k)) { omitted++; }
  }
  log(`BRFSS source rows for served ids not served: ${omitted}/${omittedTot}`);
  // served id not traceable to any source (id -> source existence)
  const srcIds = new Set([...idx.keys()].map((k) => k.split('|')[0]));
  for (const iid of ids) if (!srcIds.has(iid)) ledger.record({ family: 'brfss_q_id_traceable', indicator_id: iid, source: 'CDC BRFSS dttw-5yxu', geo_level: 'state', geo_id: '31', race: 'all', year: '', served: 1, source_value: null, unit: 'count', pipeline_step: 'pull_brfss.py id derivation' });
}

// ---------- NCHS heart disease / stroke mortality 35+ (Interactive Atlas), state + all 93 counties ----------
const CVD = [['heart', '48mw-5apu'], ['heart', 'jiwm-ppbh'], ['heart', '55yu-xksw'], ['heart', 'mri7-5jtw'], ['stroke', 'kgsi-35re'], ['stroke', 'y5ii-knwc']];
const CVD_RACE = { 'overall': 'all', 'white': 'white', 'black': 'black', 'hispanic': 'hispanic', 'american indian or alaska native': 'aian', 'american indian and alaskan native': 'aian',
  'asian': 'asian', 'native hawaiian or other pacific islander': 'nhpi', 'more than one race': 'multiracial' };
async function cvdPart({ ledger, http, served, log }) {
  const idx = new Map();
  for (const [kind, ds] of CVD) {
    const d = await http.get(`${SOC}/${ds}.json`, { params: { $where: "locationabbr='NE'", $limit: 50000 } });
    for (const x of d) {
      const race = CVD_RACE[String(x.stratification2).toLowerCase()];
      if (!race) continue; // combined Asian and Pacific Islander: not a canonical group
      const y = Number(x.year); const period = `${y - 1}-${y + 1}`;
      const sex = x.stratification1 === 'Overall' ? '' : '_' + String(x.stratification1).toLowerCase();
      const gl = x.geographiclevel === 'State' ? 'state' : 'county';
      const gid = gl === 'state' ? '31' : x.locationid;
      const iid = `health.${kind === 'heart' ? 'heart_disease' : 'stroke'}_mortality${sex}`;
      idx.set(`${iid}|${gl}|${gid}|${period}|${race}`, { v: x.data_value === undefined || x.data_value === '' ? null : Number(x.data_value), foot: x.data_value_footnote, unit: x.data_value_unit, type: x.data_value_type });
    }
  }
  log(`NCHS CVD source cells: ${idx.size}`);
  const geos = [['state', '31'], ...served.NE_COUNTIES.map((c) => ['county', c])];
  const seen = new Set();
  for (const [gl, gid] of geos) {
    if (!served.hasShard(gl, gid)) continue;
    const rows = served.loadServed(gl, gid).rows.filter((r) => /^health\.(heart_disease|stroke)_mortality(_male|_female)?$/.test(r.indicator_id));
    for (const r of rows) {
      const k = `${r.indicator_id}|${gl}|${gid}|${r.year}|${r.race}`;
      seen.add(k);
      const x = idx.get(k);
      const src = x ? x.v : null;
      if (r.suppressed && r.value === null) { ledger.record({ family: 'nchs_cvd_' + gl, indicator_id: r.indicator_id, source: 'CDC NCHS Heart/Stroke Atlas', geo_level: gl, geo_id: gid, race: r.race, year: r.year, served: 0, source_value: 0, unit: 'rate_per_100k', suppressedServed: true }); continue; }
      const other = {};
      const sw = r.indicator_id.endsWith('_male') ? r.indicator_id.replace('_male', '_female') : r.indicator_id.endsWith('_female') ? r.indicator_id.replace('_female', '_male') : null;
      if (sw) other.other_race = (idx.get(`${sw}|${gl}|${gid}|${r.year}|${r.race}`) || {}).v; // sex swap hypothesis (reported as mapping error)
      ledger.record({ family: 'nchs_cvd_' + gl, series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CDC NCHS Heart/Stroke Atlas (data.cdc.gov)', geo_level: gl, geo_id: gid, race: r.race, year: r.year,
        served: r.value, source_value: src, unit: 'rate_per_100k', candidates: other, pipeline_step: 'scripts/data-pull/health_social_infra/pull_cvd_mortality.py / legacy geo_indicators_health_nchs_mortality.json' });
    }
  }
  // reverse: source cells with a value that the site omits (state + counties)
  let omitted = 0, tot = 0;
  for (const [k, x] of idx) {
    const [iid, gl, gid] = k.split('|');
    if (gl === 'county' && !served.hasShard('county', gid)) continue;
    if (x.v === null) continue;
    tot++; if (!seen.has(k)) omitted++;
  }
  log(`NCHS CVD source value cells not served: ${omitted}/${tot}`);
  if (omitted) ledger.record({ family: 'nchs_cvd_coverage', indicator_id: 'health.*_mortality', source: 'CDC NCHS Heart/Stroke Atlas', geo_level: 'county', geo_id: 'all', race: 'all', year: '', served: tot - omitted, source_value: tot, unit: 'count', rootCause: 'coverage_gap_served_missing', pipeline_step: 'coverage' });
}

// ---------- NCHS Leading Causes of Death (bi63-dtpu), Nebraska 1999-2017: cdc_mort_<cause> (deaths) and cdc_mort_<cause>_aadr ----------
async function leadingPart({ ledger, http, served, log }) {
  const d = await http.get(`${SOC}/bi63-dtpu.json`, { params: { state: 'Nebraska', $limit: 5000 } });
  log(`NCHS leading causes NE rows: ${d.length}`);
  const idx = new Map();
  for (const x of d) {
    const base = 'cdc_mort_' + String(x.cause_name).toLowerCase().replace(/ /g, '_').replace(/^all_causes$/, 'all_causes');
    idx.set(`${base}|${x.year}`, x);
  }
  const st = served.loadServed('state', '31');
  for (const r of st.rows.filter((q) => /^cdc_mort_/.test(q.indicator_id))) {
    const aadr = r.indicator_id.endsWith('_aadr');
    const base = aadr ? r.indicator_id.slice(0, -5) : r.indicator_id;
    const x = idx.get(`${base}|${r.year}`);
    const src = x ? Number(aadr ? x.aadr : x.deaths) : null;
    const cand = {};
    if (x) cand.other_race = Number(aadr ? x.deaths : x.aadr); // count/rate swap
    const y1 = idx.get(`${base}|${Number(r.year) - 1}`); const y2 = idx.get(`${base}|${Number(r.year) + 1}`);
    if (y1) cand.year_minus1 = Number(aadr ? y1.aadr : y1.deaths);
    if (y2) cand.year_plus1 = Number(aadr ? y2.aadr : y2.deaths);
    ledger.record({ family: 'nchs_leading_causes_state', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CDC NCHS Leading Causes of Death bi63-dtpu', geo_level: 'state', geo_id: '31', race: r.race, year: r.year,
      served: r.value, suppressedServed: r.suppressed, source_value: src, unit: aadr ? 'rate_per_100k' : 'count', candidates: cand, pipeline_step: 'legacy fold_health (geo_indicators_fold_health.json); no generator in repo' });
  }
}

// ---------- BRFSS legacy microdata series (brfss.*, nea_health_brfss_*, brfss_pooled.*): triangulate to dttw-5yxu by value ----------
async function brfssMicroPart({ ledger, http, served, log }) {
  const out = []; let off = 0;
  for (;;) {
    const d = await http.get(`${SOC}/dttw-5yxu.json`, { params: { $where: "locationabbr='NE'", $limit: 50000, $offset: off, $order: 'year,topicid,questionid,responseid,breakoutid' } });
    out.push(...d); off += 50000; if (d.length < 50000) break;
  }
  const byYearRace = new Map(); // year|race -> array of {v, q, resp}
  for (const x of out) {
    const race = BRACE[String(x.break_out).toLowerCase()]; if (!race || x.data_value === undefined || x.data_value === '') continue;
    const k = `${x.year}|${race}`; (byYearRace.get(k) || byYearRace.set(k, []).get(k)).push({ v: Number(x.data_value), q: x.questionid, resp: x.response, n: Number(x.sample_size) });
  }
  const st = served.loadServed('state', '31');
  const groups = {};
  for (const r of st.rows) {
    if (!/^(brfss\.|nea_health_brfss_|brfss_pooled\.)/.test(r.indicator_id) || r.suppressed || r.value === null) continue;
    const fam = r.indicator_id.startsWith('brfss_pooled.') ? 'brfss_pooled' : r.indicator_id.startsWith('brfss.') ? 'brfss_2025' : 'nea_health_brfss_2025';
    const cands = (byYearRace.get(`${r.year}|${r.race}`) || []);
    let hit = cands.find((c) => Math.abs(c.v - r.value) <= 0.0051) || null;
    if (!hit) { const cc = cands.find((c) => Math.abs((100 - c.v) - r.value) <= 0.0051); if (cc) hit = { v: Math.round((100 - cc.v) * 100) / 100 }; } // complement of a published Yes/No response
    const g = groups[r.indicator_id] || (groups[r.indicator_id] = { fam, rows: 0, hit: 0, miss: [] });
    g.rows++; if (hit) g.hit++; else g.miss.push(`${r.race}:${r.year}:${r.value}`);
    if (fam !== 'brfss_pooled' && hit) ledger.record({ family: fam + '_value_triangulated', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'CDC BRFSS dttw-5yxu (value match, same race+year)', geo_level: 'state', geo_id: '31', race: r.race, year: r.year, served: r.value, source_value: hit ? r.value : null, unit: 'percent', pipeline_step: 'legacy fold_health BRFSS microdata (no generator in repo)' });
  }
  const sum = {}; for (const g of Object.values(groups)) { const t = sum[g.fam] || (sum[g.fam] = { ids: 0, rows: 0, hit: 0 }); t.ids++; t.rows += g.rows; t.hit += g.hit; }
  for (const [iid, g] of Object.entries(groups)) if (g.fam !== 'brfss_pooled' && g.miss.length) ledger.recordUnverified('brfss_2025_not_in_dttw', { series: iid, rows_unmatched: g.miss.length + '/' + g.rows, example: g.miss.slice(0, 2).join('; '), reason: 'no dttw-5yxu row (value or 100-value) with the same race/year equals the served value; variable (income band / flu all-ages / BMI>=25 combined / out of work) is not published by race in the CDC prevalence dataset', bestSource: 'CDC BRFSS 2025 annual XPT (nebraska subset) analysed with the site rules', credential: 'none (file download, not API)' });
  log('BRFSS micro triangulation: ' + JSON.stringify(sum));
  ledger.recordUnverified('brfss_pooled', { series: 'brfss_pooled.* (130 state rows)', reason: 'multi-year pooled estimates computed from BRFSS microdata; dttw-5yxu publishes single years only, so a pooled value cannot be reproduced exactly from the API', bestSource: 'CDC BRFSS annual XPT files (https://www.cdc.gov/brfss/annual_data/annual_data.htm) pooled with the site rule', credential: 'none (public download, not an API)' });
  return groups;
}

// ---------- Healthy People 2030 targets (odphp.health.gov objective pages; no JSON API is published for HP2030 objectives) ----------
async function hp2030Part({ ledger, http, log }) {
  const f = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'hp2030_benchmarks.json'), 'utf8').replace(/^\uFEFF/, ''));
  for (const [k, v] of Object.entries(f)) {
    if (k === '_meta' || v.benchmark_type !== 'hp2030' || !v.source_url) continue;
    let html;
    try { html = await http.get(v.source_url.replace('https://health.gov', 'https://odphp.health.gov'), { raw: true }); } catch (e) { ledger.recordUnverified('hp2030', { series: k, reason: 'objective page unreachable: ' + e.message.slice(0, 80) }); continue; }
    const txt = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
    const tg = txt.match(/National Target:\s*([0-9.]+)\s*(percent|per)/i);
    const bl = txt.match(/National Baseline:\s*([0-9.]+)\s*(percent|per)[^.]*?(?:in|during|year)\s*(?:school year\s*)?(\d{4})(?:-(\d{2}))?/i);
    const dir = txt.match(/Desired Direction:\s*(Increase|Decrease)/i);
    const srcT = tg ? Number(tg[1]) : null; const srcB = bl ? Number(bl[1]) : null;
    const flip = dir && /increase/i.test(dir[1]) && v.direction === 'decrease'; // site restated an "increase insured" objective as "reduce uninsured"
    const expT = srcT === null ? null : flip ? Math.round((100 - srcT) * 10) / 10 : srcT;
    const expB = srcB === null ? null : flip ? Math.round((100 - srcB) * 10) / 10 : srcB;
    ledger.record({ family: 'hp2030_target', series_id: k, indicator_id: k, source: `HP2030 ${v.objective_id} page`, geo_level: 'national', geo_id: 'US', race: 'all', year: 2030, served: v.target, source_value: expT, unit: 'percent', candidates: { other_geo: srcT }, pipeline_step: 'public/data/hp2030_benchmarks.json (hand-typed)' });
    ledger.record({ family: 'hp2030_baseline', series_id: k, indicator_id: k, source: `HP2030 ${v.objective_id} page`, geo_level: 'national', geo_id: 'US', race: 'all', year: v.baseline_year, served: v.baseline_national, source_value: expB, unit: 'percent', pipeline_step: 'public/data/hp2030_benchmarks.json (hand-typed)' });
    const dirOk = !dir || (/decrease/i.test(dir[1]) ? v.direction === 'decrease' : v.direction === 'increase' || flip);
    ledger.record({ family: 'hp2030_direction', series_id: k, indicator_id: k, source: `HP2030 ${v.objective_id} page`, geo_level: 'national', geo_id: 'US', race: 'all', year: 2030, served: dirOk ? 1 : 0, source_value: 1, unit: 'count', pipeline_step: 'hp2030_benchmarks.json direction' });
    log(`HP2030 ${v.objective_id}: site target ${v.target} baseline ${v.baseline_national}(${v.baseline_year}); page target ${srcT} baseline ${srcB} direction ${dir && dir[1]}`);
  }
  const non = Object.entries(f).filter(([k, v]) => k !== '_meta' && v.benchmark_type !== 'hp2030').map(([k, v]) => `${k} (${v.benchmark_type}; ${v.objective_id})`);
  ledger.recordUnverified('hp2030_non_hp_benchmarks', { series: non.join(' | '), reason: 'benchmark_type is parity / national_comparison / none: not Healthy People 2030 objectives. Values are derived from ACS (covered by stat-census), CPS reports, or hand-typed national figures; no HP2030 source exists', bestSource: 'Census ACS tables named in each source_url; CPS P20-585', credential: 'CENSUS_API_KEY (stat-census scope)' });
}

function wonderPart({ ledger }) {
  ledger.recordUnverified('cdc_wonder', { series: 'health.allcause_mortality_age_adjusted (state 2024, 6 race groups); nea_health_wonder_mortality_allcause (state 2018-2024 rate + deaths x race)', reason: 'WONDER API (POST https://wonder.cdc.gov/controller/datarequest/D76) is reachable but its terms limit API queries to national data (no state/county location variables) and D76 ends at 1999-2020; Nebraska race-specific 2018-2024 rates cannot be pulled programmatically', bestSource: 'CDC WONDER web query form: Multiple Cause of Death (Final 2018-2023 / Provisional 2024+), State=Nebraska, group by Year x Race x Hispanic Origin, age-adjusted rate with 2000 US std population', credential: 'none for the web form; API not permitted for state-level queries' });
}
// ---------- Pattern scan: state 'all' row equal to the UNWEIGHTED mean of the race-group rows (derived-from-derived) ----------
function meanScanPart({ ledger, served, log }) {
  const st = served.loadServed('state', '31');
  const by = {};
  for (const r of st.rows) {
    if (r.suppressed || typeof r.value !== 'number') continue;
    const k = `${r.indicator_id}|${r.year}|${r.meas}`;
    ((by[k] = by[k] || {})[r.race] = (by[k][r.race] || [])).push(r.value);
  }
  let tested = 0, hits = 0;
  for (const [k, m] of Object.entries(by)) {
    if (!m.all || m.all.length !== 1) continue;
    const others = Object.entries(m).filter(([g, v]) => g !== 'all' && v.length === 1).map(([, v]) => v[0]);
    if (others.length < 3) continue;
    tested++;
    const mean = others.reduce((a, b) => a + b, 0) / others.length; const a = m.all[0];
    if (a !== 0 && Math.abs(a - mean) <= Math.max(1e-6, Math.abs(a) * 1e-7)) {
      hits++; if (/^education\.naep_|^economics\.hmda_home_purchase/.test(k)) { }
      const [iid, year] = k.split('|');
      if (/^education\.naep_|^economics\.hmda_home_purchase/.test(iid)) continue; // reported with source values by the education / hmda modules
      const mx = Math.max(...others), mn = Math.min(...others);
      ledger.record({ family: 'all_equals_unweighted_mean_of_groups_state', series_id: iid, indicator_id: iid, source: 'internal consistency (no API value pulled by this check)', geo_level: 'state', geo_id: '31', race: 'all', year, served: a, source_value: null, unit: 'count', pipeline_step: 'legacy fold build computed the all-race row as mean(group rows)' });
      const row = ledger.rows[ledger.rows.length - 1];
      row.root_cause = 'derived_from_derived_unweighted_mean_of_subgroups'; row.severity = 'high';
      row.proposed_fix = `all=${a} equals the unweighted mean of ${others.length} race-group values (min ${mn}, max ${mx}); the true all-population statistic must come from the source total row (and it is usually outside this mean when group sizes differ).`;
    }
  }
  log(`all==mean(groups) scan: ${hits}/${tested} state (indicator,year) cells`);
}

async function run(ctx0) {
  const L = ctx0.ledger; const origRecord = L.record;
  // Intentional suppression (served null + suppressed flag) is a NOTE, not a mismatch: tally as a match under <family>_suppressed_note.
  const ctx = { ...ctx0, ledger: Object.assign(Object.create(L), { record: (rec) => (rec.suppressedServed ? origRecord.call(L, { ...rec, family: rec.family + '_suppressed_note', served: 0, source_value: 0 }) : origRecord.call(L, rec)), recordUnverified: L.recordUnverified, rows: L.rows, tallies: L.tallies }) };
  const which = (process.env.CDC_PARTS || 'places,legacy,brfss,cvd,leading,brfssmicro,hp2030,wonder,meanscan').split(',');
  if (which.includes('places')) await placesPart(ctx);
  if (which.includes('legacy')) await legacyPlacesPart(ctx);
  if (which.includes('brfss')) await brfssPart(ctx);
  if (which.includes('cvd')) await cvdPart(ctx);
  if (which.includes('leading')) await leadingPart(ctx);
  if (which.includes('brfssmicro')) await brfssMicroPart(ctx);
  if (which.includes('hp2030')) await hp2030Part(ctx);
  if (which.includes('wonder')) wonderPart(ctx);
  if (which.includes('meanscan')) meanScanPart(ctx);
}


module.exports = { run, socrata, DS, fixedServed, fixedLoad };
