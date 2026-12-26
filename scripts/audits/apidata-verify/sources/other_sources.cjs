'use strict';
/**
 * Other source families (not Census / FBI / CDC / USAspending): EAC EAVS, County Health Rankings, Vera Incarceration Trends,
 * Opportunity Atlas, Stanford Open Policing. Everything else is recorded as unverified with the reason and best source.
 *
 * Raw files are re-downloaded from the publishers (not the repo's .cache) into
 * C:\Users\meeha\gate-scratch\stat-verify\stat-apidata\{eac_dl,chr_dl,vera_dl,oi_dl,stanford_dl}. No keys are involved.
 * Whole populations are compared (every Nebraska county) because the CSV pulls are free.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const SCR = 'C:\\Users\\meeha\\gate-scratch\\stat-verify\\stat-apidata';

function parseCsv(text) {
  const L = []; let c = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { c.push(cell); cell = ''; }
    else if (ch === '\n') { c.push(cell); L.push(c); c = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || c.length) { c.push(cell); L.push(c); }
  return L;
}
const numOrNull = (x) => { if (x === undefined || x === null || String(x).trim() === '') return null; const v = Number(x); return Number.isFinite(v) ? v : null; };

module.exports.run = async function run({ ledger, http, served, classify, log }) {
  const COUNTIES = served.NE_COUNTIES;
  let notes = 0;
  /** one served-vs-source comparison; intentional suppression (served null + suppressed) is a note, not a mismatch */
  function cmp(family, p) {
    const rows = served.loadServed(p.level, p.geo);
    const rs = rows ? rows.rows.filter((r) => r.indicator_id === p.ind && r.race === p.race && String(r.year) === String(p.year)) : [];
    const r = rs[0];
    if (!r) {
      if (p.source !== null && p.source !== undefined) ledger.record({ family, series_id: p.ind, indicator_id: p.ind, source: p.src, geo_level: p.level, geo_id: p.geo, race: p.race, year: p.year, served: null, source_value: p.source, unit: p.unit, pipeline_step: p.step, proposed_fix: p.fix });
      return;
    }
    if (r.value === null && r.suppressed) { notes++; const t = ledger.tallies.get(family + ':suppression_notes') || { compared: 0, match: 0, mismatch: 0 }; t.compared++; t.match++; ledger.tallies.set(family + ':suppression_notes', t); return; }
    ledger.record({ family, series_id: p.ind, indicator_id: p.ind, source: p.src, geo_level: p.level, geo_id: p.geo, race: p.race, year: p.year, served: r.value, source_value: p.source, unit: p.unit, candidates: p.cand, pipeline_step: p.step, proposed_fix: p.fix });
  }

  // ===================================================================================================================
  // 1. EAC EAVS (county, 5 indicators, all races) from the publisher's bulk CSV
  // ===================================================================================================================
  const EAC_FILES = { 2016: 'x2016/EAVS_2016_Final_Data_for_Public_Release_nolabel_V1.1_CSV.csv', 2018: 'y2018.csv', 2020: 'x2020/2020_EAVS_for_Public_Release_nolabel_V1.2_CSV.csv', 2022: 'x2022/2022_EAVS_for_Public_Release_nolabel_V1.csv', 2024: 'x2024/2024_EAVS_for_Public_Release_nolabel_V2.csv' };
  const eacSrc = 'EAC EAVS public-release bulk CSV (eac.gov)';
  const eacStep = 'scripts/data-pull/justice/09b_eac_eavs.py';
  for (const [yr, rel] of Object.entries(EAC_FILES)) {
    const fp = path.join(SCR, 'eac_dl', rel);
    if (!fs.existsSync(fp)) { ledger.recordUnverified('other:eac_eavs', { series: `nea_civ_eac_* ${yr}`, reason: 'bulk CSV not downloaded' }); continue; }
    const L = parseCsv(fs.readFileSync(fp, 'latin1'));
    const h = L[0]; const ix = (n) => h.indexOf(n);
    const iSt = ix('State_Abbr') >= 0 ? ix('State_Abbr') : ix('State'); const iF = ix('FIPSCode');
    const cols = { A1a: ix('A1a'), F1a: ix('F1a'), C1a: ix('C1a'), C1b: ix('C1b'), E1a: ix('E1a') };
    if (Object.values(cols).some((v) => v < 0) || iF < 0) { ledger.recordUnverified('other:eac_eavs', { series: `nea_civ_eac_* ${yr}`, reason: 'expected EAVS columns not found in file header' }); continue; }
    const data = {};
    for (const r of L.slice(1)) {
      if (String(r[iSt]).trim().toUpperCase() !== 'NE') continue;
      const g = '31' + String(r[iF]).padStart(10, '0').slice(2, 5);
      const o = {}; for (const [k, i] of Object.entries(cols)) { const v = numOrNull(r[i]); o[k] = v === null || v < 0 ? null : v; }
      data[g] = o;
    }
    const vals = (d) => {
      if (!d) return {};
      const out = {};
      out.nea_civ_eac_registered_voters_count = d.A1a; out.nea_civ_eac_voters_count = d.F1a; out.nea_civ_eac_provisional_ballots_count = d.E1a;
      out.nea_civ_eac_turnout_of_registered_pct = d.A1a && d.F1a !== null && d.F1a <= d.A1a ? +((d.F1a / d.A1a) * 100).toFixed(2) : null;
      out.nea_civ_eac_mail_ballots_returned_pct = d.C1a && d.C1b !== null && d.C1b <= d.C1a ? +((d.C1b / d.C1a) * 100).toFixed(2) : null;
      return out;
    };
    for (const g of COUNTIES) for (const [ind, v] of Object.entries(vals(data[g]))) {
      cmp('other:eac_eavs_county', { level: 'county', geo: g, ind, race: 'all', year: yr, source: v, unit: ind.endsWith('_pct') ? 'percent' : 'count', src: eacSrc, step: eacStep, fix: 'regenerate from the EAC file' });
    }
    // state = sum of 93 counties when every county reported
    const sumK = (k) => { const xs = COUNTIES.map((g) => (data[g] ? data[g][k] : null)); return xs.every((x) => x !== null) ? xs.reduce((a, b) => a + b, 0) : null; };
    const sd = { A1a: sumK('A1a'), F1a: sumK('F1a'), C1a: sumK('C1a'), C1b: sumK('C1b'), E1a: sumK('E1a') };
    for (const [ind, v] of Object.entries(vals(sd))) cmp('other:eac_eavs_state', { level: 'state', geo: '31', ind, race: 'all', year: yr, source: v, unit: ind.endsWith('_pct') ? 'percent' : 'count', src: eacSrc + ' (state = sum of county rows)', step: eacStep, fix: 'regenerate from the EAC file' });
  }
  ledger.recordUnverified('other:eac_eavs', { series: 'nea_civ_eac_* for 2012 and 2014 (EAVS section workbooks / older zips)', reason: 'Older EAVS releases are Excel/zip section files (2014_EAVS_Excel_Files1.zip, 2012 EDS zips); not re-pulled in this audit', best_source: 'eac.gov/research-and-data/datasets-codebooks-and-surveys', credential: 'none' });

  // ===================================================================================================================
  // 2. County Health Rankings 2025 national analytic file (county, Black / White)
  // ===================================================================================================================
  {
    const fp = path.join(SCR, 'chr_dl', 'analytic_data2025_v2.csv');
    const L = parseCsv(fs.readFileSync(fp, 'utf8')); const h = L[1];
    const rowBy = {}; for (const r of L.slice(2)) if (r[2] && r[2].startsWith('31') && !r[2].endsWith('000')) rowBy[r[2]] = r;
    const MAP = { // indicator -> [v code, scale]
      nea_health_chr_children_in_poverty: ['v024', 100, 'percent'], nea_health_chr_household_income: ['v063', 1, 'usd'], nea_health_chr_age_adjusted_mortality: ['v127', 1, 'rate_per_100k'],
      nea_health_chr_average_grade_performance: ['v159', 1, 'index'], nea_health_chr_child_mortality_rate: ['v128', 1, 'rate_per_100k'], nea_health_chr_drive_alone: ['v067', 100, 'percent'],
      nea_health_chr_drug_overdose_mortality_rate: ['v138', 1, 'rate_per_100k'], nea_health_chr_firearm_fatalities_rate: ['v148', 1, 'rate_per_100k'], nea_health_chr_homicide_rate: ['v015', 1, 'rate_per_100k'],
      nea_health_chr_infant_mortality_rate: ['v129', 1, 'rate_per_100k'], nea_health_chr_injury_death_rate: ['v135', 1, 'rate_per_100k'], nea_health_chr_lbw: ['v037', 100, 'percent'],
      nea_health_chr_life_expectancy: ['v147', 1, 'years'], nea_health_chr_mv_mortality_rate: ['v039', 1, 'rate_per_100k'], nea_health_chr_preventable_hosp_rate: ['v005', 1, 'rate'],
      nea_health_chr_screened: ['v050', 100, 'percent'], nea_health_chr_suicide_rate: ['v161', 1, 'rate_per_100k'], nea_health_chr_teen_birth_rate: ['v014', 1, 'rate'],
      nea_health_chr_vaccinated: ['v155', 100, 'percent'], nea_health_chr_ypll_rate: ['v001', 1, 'rate_per_100k'],
    };
    const chrSrc = 'County Health Rankings 2025 national analytic_data2025_v2.csv (countyhealthrankings.org)';
    const chrStep = 'scripts/data-pull/manifests/fold_legacy.json (legacy fold; no live generator): CHR 2025 race-stratified county values';
    for (const g of COUNTIES) {
      const r = rowBy[g]; if (!r) continue;
      for (const [ind, [v, scale, unit]] of Object.entries(MAP)) for (const race of ['black', 'white']) {
        const raw = numOrNull(r[h.indexOf(`${v}_race_${race}`)]);
        const src = raw === null ? null : +(raw * scale).toFixed(4);
        const sr = served.loadServed('county', g); const rr = sr ? sr.rows.find((x) => x.indicator_id === ind && x.race === race && String(x.year) === '2025') : null;
        if (!rr && src === null) continue;
        const before = ledger.rows.length;
        cmp('other:chr_2025_county', { level: 'county', geo: g, ind, race, year: 2025, source: src, unit, src: chrSrc, step: chrStep, fix: 'regenerate from the CHR national file', cand: raw === null ? {} : { unit_x100_check: raw } });
        if (ledger.rows.length > before && ledger.rows[ledger.rows.length - 1].root_cause === 'coverage_gap_served_missing') {
          const other = race === 'black' ? 'white' : 'black'; const oRaw = numOrNull(r[h.indexOf(v + '_race_' + other)]);
          if (oRaw === null) { const row = ledger.rows[ledger.rows.length - 1]; row.root_cause = 'coverage_policy_requires_both_black_and_white'; row.severity = 'low'; row.pipeline_step = 'legacy CHR fold keeps a county measure only when BOTH Black and White values exist (223 white-only and similar cells dropped)'; row.proposed_fix = 'Publish single-group values with their own CI; the disparity ratio can stay suppressed'; }
        }
      }
    }
    // coverage: CHR publishes AIAN, Asian and Hispanic for these measures; the site carries only Black and White
    const grp = ['aian', 'asian', 'hispanic'];
    let avail = 0, shown = 0;
    for (const g of COUNTIES) { const r = rowBy[g]; if (!r) continue; for (const [ind, [v]] of Object.entries(MAP)) for (const race of grp) { if (numOrNull(r[h.indexOf(`${v}_race_${race}`)]) !== null) { avail++; const sr = served.loadServed('county', g); if (sr && sr.rows.some((x) => x.indicator_id === ind && x.race === race)) shown++; } } }
    ledger.record({ family: 'other:chr_race_coverage', series_id: 'nea_health_chr_*', indicator_id: 'nea_health_chr_* AIAN/Asian/Hispanic cells', source: chrSrc, geo_level: 'county', geo_id: 'all 93', race: 'aian,asian,hispanic', year: 2025, unit: 'count', served: shown, source_value: avail,
      pipeline_step: 'legacy CHR fold keeps only Black and White columns', proposed_fix: 'Add v###_race_aian/asian/hispanic columns (with CI) to the CHR pull' });
    ledger.recordUnverified('other:chr_2025_county', { series: 'nea_health_chr_average_grade_performance', reason: 'Matches CHR v159 (Reading Scores). CHR v160 (Math Scores) is a separate measure; the label "Average grade performance" does not say reading-only. Value verified, label ambiguous.', best_source: 'CHR 2025 v159/v160', credential: 'none' });
  }

  // ===================================================================================================================
  // 3. Vera Incarceration Trends, state file (jail incarceration rate per 100,000 residents aged 15-64)
  // ===================================================================================================================
  {
    const L = parseCsv(fs.readFileSync(path.join(SCR, 'vera_dl', 'incarceration_trends_state.csv'), 'utf8')); const h = L[0];
    const ne = {}; for (const r of L.slice(1)) if (r[2] === 'NE') ne[r[0]] = r;
    const vsrc = 'Vera Institute incarceration_trends_state.csv (github.com/vera-institute/incarceration-trends)';
    const g = (yr, col) => { const r = ne[String(yr)]; return r ? numOrNull(r[h.indexOf(col)]) : null; };
    for (let yr = 2010; yr <= 2023; yr++) {
      const b = g(yr, 'black_jail_pop_rate'), w = g(yr, 'white_jail_pop_rate');
      const bp = g(yr, 'black_jail_pop'), bpop = g(yr, 'black_pop_15to64'), wp = g(yr, 'white_jail_pop'), wpop = g(yr, 'white_pop_15to64');
      const candB = {}, candW = {};
      candB.recompute = bp && bpop ? (bp / bpop) * 1e5 : null; candW.recompute = wp && wpop ? (wp / wpop) * 1e5 : null;
      cmp('other:vera_state_jail_rate', { level: 'state', geo: '31', ind: 'criminal_justice.jail_rate_per100k_race', race: 'black', year: yr, source: b, unit: 'rate_per_100k', cand: candB, src: vsrc, step: 'legacy fold (geo_indicators_fold_criminal_justice.json); Vera vintage unknown', fix: 'Re-pull incarceration_trends_state.csv (Vera revises prior years each release)' });
      cmp('other:vera_state_jail_rate', { level: 'state', geo: '31', ind: 'criminal_justice.jail_rate_per100k_race', race: 'white', year: yr, source: w, unit: 'rate_per_100k', cand: candW, src: vsrc, step: 'legacy fold; Vera vintage unknown', fix: 'Re-pull and regenerate' });
      cmp('other:vera_state_jail_ratio', { level: 'state', geo: '31', ind: 'criminal_justice.jail_disparity_ratio_black_white', race: 'black', year: yr, source: b && w ? b / w : null, unit: 'ratio', src: vsrc + ' (ratio of Black to White rate)', step: 'legacy fold', fix: 'recompute from the refreshed rates' });
    }
    cmp('other:vera_state_jail_rate', { level: 'state', geo: '31', ind: 'jail_rate_vera', race: 'black', year: 2023, source: g(2023, 'black_jail_pop_rate'), unit: 'rate_per_100k', src: vsrc, step: 'legacy fold', fix: 'regenerate' });
    cmp('other:vera_state_jail_rate', { level: 'state', geo: '31', ind: 'jail_rate_vera', race: 'white', year: 2023, source: g(2023, 'white_jail_pop_rate'), unit: 'rate_per_100k', src: vsrc, step: 'legacy fold', fix: 'regenerate' });
  }

  // ===================================================================================================================
  // 4. Opportunity Atlas county outcomes (jail_*_pooled_p25, children born 1978-83, incarcerated 2010-04-01)
  // ===================================================================================================================
  {
    const L = parseCsv(fs.readFileSync(path.join(SCR, 'oi_dl', 'county_outcomes_simple.csv'), 'utf8').replace(/^\uFEFF/, '')); const h = L[0];
    const rowBy = {}; for (const r of L.slice(1)) if (['31', '31.0'].includes(r[h.indexOf('state')])) rowBy['31' + String(r[h.indexOf('county')]).replace(/\.0$/, '').padStart(3, '0')] = r;
    const R = { black: ['black', 'black_pooled_count'], hispanic: ['hisp', 'hisp_pooled_count'], white: ['white', 'white_pooled_count'], all: ['pooled', 'pooled_pooled_count'] };
    const oiSrc = 'Opportunity Insights county_outcomes_simple.csv (opportunityinsights.org)';
    for (const g of COUNTIES) {
      const r = rowBy[g];
      for (const [race, [k, ck]] of Object.entries(R)) {
        const v = r ? numOrNull(r[h.indexOf(`jail_${k}_pooled_p25`)]) : null; const n = r ? numOrNull(r[h.indexOf(ck)]) : null;
        let src = null;
        if (v !== null && v >= 0 && !(n !== null && n < 100)) src = +(v * 100).toFixed(2);
        cmp('other:opportunity_atlas_county', { level: 'county', geo: g, ind: 'nea_cj_oa_incarceration_rate_p25_pct', race, year: 2010, source: src, unit: 'percent', src: oiSrc, step: 'scripts/data-pull/justice/08b_opportunity_atlas.py', fix: 'regenerate' });
      }
    }
  }

  // ===================================================================================================================
  // 5. Stanford Open Policing Project, Nebraska statewide file (stops and searches by race)
  // ===================================================================================================================
  {
    const aggp = path.join(SCR, 'stanford_dl', 'agg.json');
    let agg = null;
    if (fs.existsSync(aggp)) agg = JSON.parse(fs.readFileSync(aggp, 'utf8'));
    else {
      const f = path.join(SCR, 'stanford_dl', 'x', 'ne_statewide_2020_04_01.csv');
      if (fs.existsSync(f)) {
        agg = {}; let hdr = null;
        await new Promise((res) => {
          const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
          rl.on('line', (l) => { if (!hdr) { hdr = l.split(','); return; } const p = l.split(','); if (p.length < 10) return; const y = p[1].slice(0, 4), race = p[3], sc = p[6];
            for (const k of ['all:' + race, y + ':' + race]) { const a = agg[k] || (agg[k] = { n: 0, s: 0, sn: 0 }); a.n++; if (sc === 'TRUE') { a.s++; a.sn++; } else if (sc === 'FALSE') a.sn++; } });
          rl.on('close', res);
        });
        fs.writeFileSync(aggp, JSON.stringify(agg));
      }
    }
    if (agg) {
      const stSrc = 'Stanford Open Policing Project, ne_statewide_2020_04_01.csv (stacks.stanford.edu)';
      const years = Object.keys(agg).filter((k) => /^\d{4}:white$/.test(k)).map((k) => k.slice(0, 4)).sort();
      log(`  stanford years in file: ${years[0]}..${years[years.length - 1]}; races: ${[...new Set(Object.keys(agg).filter((k) => k.startsWith('all:')).map((k) => k.slice(4)))].join(',')}`);
      const grp = (race) => (race === 'other' ? ['asian/pacific islander'] : [race]); // served 'other' equals the Asian/Pacific Islander bucket
      const sumAgg = (prefix, race, key) => grp(race).reduce((s, rr) => s + ((agg[prefix + ':' + rr] || {})[key] || 0), 0);
      for (const race of ['black', 'hispanic', 'white', 'other']) {
        const n = sumAgg('all', race, 'n'); const sn = sumAgg('all', race, 'sn'); const s = sumAgg('all', race, 's');
        cmp('other:stanford_state', { level: 'state', geo: '31', ind: 'stop_count', race, year: '2002-2016', source: n, unit: 'count', src: stSrc, step: 'legacy fold (geo_indicators_fold_criminal_justice.json); period label 2002-2016', fix: 'regenerate from the current file and label the real period', cand: race === 'other' ? { other_race: (agg['all:asian/pacific islander'].n + agg['all:other'].n) } : {} });
        cmp('other:stanford_state', { level: 'state', geo: '31', ind: 'search_rate', race, year: '2002-2016', source: sn ? +((s / sn) * 100).toFixed(3) : null, unit: 'percent', src: stSrc, step: 'legacy fold', fix: 'regenerate' });
      }
      for (const race of ['black', 'white']) {
        const a = agg['2016:' + race]; if (a) cmp('other:stanford_state', { level: 'state', geo: '31', ind: 'search_rate', race, year: 2016, source: a.sn ? +((a.s / a.sn) * 100).toFixed(4) : null, unit: 'percent', src: stSrc, step: 'legacy fold', fix: 'regenerate' });
      }
    } else {
      ledger.recordUnverified('other:stanford_state', { series: 'stop_count, search_rate', reason: 'Stanford NE statewide CSV not available locally', best_source: 'openpolicing.stanford.edu/data', credential: 'none' });
    }
  }

  // ===================================================================================================================
  // 6. Families that cannot be verified here (reachability tested 2026-12-23)
  // ===================================================================================================================
  for (const row of ledger.rows) if (/^Vera Institute/.test(row.source)) { row.root_cause = 'vintage_or_population_base_unreproducible'; row.pipeline_step = 'legacy fold (geo_indicators_fold_criminal_justice.json): neither Vera state-file rates nor county-sum rates reproduce the served values; implied denominators are 1% (Black 2010) to 50% (White 2023) below Vera 15-64 populations'; }
  const U = (family, series, reason, best, cred) => ledger.recordUnverified(family, { series, reason, best_source: best, credential: cred });
  U('other:kidscount', 'kidscount_10195, kidscount_10196, kidscount_103, kidscount_10382, kidscount_107, kidscount_1105x (13 KIDS COUNT tables, state)', 'datacenter.aecf.org answers HTTP 403 (Cloudflare bot challenge) to every automated request (REST /rest/v1/data/{id} and table pages); data.aecf.org does not resolve. Bypassing bot detection is not permitted.', 'datacenter.aecf.org table CSV export (manual browser download) or the KIDS COUNT Data Book CSV', 'none exists for automated access; manual download only');
  U('other:coi30', 'coi30_* (27 Child Opportunity Index 3.0 indicators, ZCTA)', 'diversitydatakids.org answers HTTP 403 (Cloudflare) to automated requests', 'diversitydatakids.org COI 3.0 data files (ZCTA csv) via browser download', 'none; manual download');
  U('other:national_equity_atlas', 'nea_* National Equity Atlas indicators (55 ids) and IPUMS-derived WF/SS series', 'nationalequityatlas.org answers HTTP 403 (Cloudflare); the series are PolicyLink/USC ERI tabulations of IPUMS ACS microdata that require their data downloads', 'nationalequityatlas.org/indicators/{name} CSV download; or IPUMS USA ACS microdata with the documented NEA methodology', 'none; manual download or IPUMS extract');
  U('other:alice', 'nea_sj_alice_pct_below_threshold (ALICE households by race, Nebraska 2024)', 'unitedforalice.org answers HTTP 403 (Cloudflare)', 'unitedforalice.org Nebraska 2024 research report data (xlsx)', 'none; manual download');
  U('other:hud_pit', 'nea_sj_pit_homelessness_count / _rate_per10k (HUD PIT, state, 2015-2024)', 'huduser.gov serves an empty HTTP 202 challenge response to the PIT-by-state workbook URL; the HUD Exchange xlsx could not be fetched programmatically', 'HUD Exchange "PIT and HIC Data Since 2007" (2007-2024-PIT-Counts-by-State.xlsx)', 'none; browser download');
  U('other:bjs', 'nea_cj_bjs_* (prisoners, probation, parole counts and rates by race, state 2018-2024), criminal_justice.prison_*, jail_rate, justice.jail, nea_sj_bjs_incarceration_rate_per100k', 'BJS publishes these as PDF/xlsx tables inside publication pages (bjs.ojp.gov/library/publications/prisoners-2023-statistical-tables) with no stable JSON API; the underlying NPS microdata is on ICPSR (no access)', 'BJS Prisoners in 2023 Statistical Tables (Appendix: sentenced prisoners by race and jurisdiction), Probation and Parole in the United States tables', 'none; manual xlsx download');
  U('other:icpsr_jails', 'nea_cj_jail_population_count / nea_cj_jail_rate_per100k (Census of Jails 2019 ICPSR 38323; Annual Survey of Jails 2021-2023)', 'icpsr.umich.edu answers HTTP 403 and requires a login/terms acceptance for data downloads', 'ICPSR 38323 (Census of Jails 2019) and ASJ series via NACJD', 'ICPSR account with data-use agreement');
  U('other:eeo1', 'economics.eeo1_share_all_employees / economics.eeo1_share_executives (state, 2023)', 'EEOC does not publish a stable public-use EEO-1 file URL (eeoc.gov/data/eeo-1-data is 404); state-level shares by race for all employees / executives come from custom EEOC tabulations', 'EEOC EEO-1 data hub (eeoc.gov/data/eeo-1-data-hub) / Component 1 Public Use File by request', 'none; request-based');
  U('other:ojjdp', 'juvenile_placement_rate, justice.juvenile_placement_rate, juvenile_placement_rate_ojjdp (state, 2025)', 'ojjdp.gov Easy Access to the Census of Juveniles in Residential Placement is an interactive query tool that timed out and has no API', 'OJJDP EZACJRP (ojjdp.gov/ojstatbb/ezacjrp) one-day count, state by race', 'none; interactive tool');
  U('other:lincoln_pd', 'justice.arrest_given_stop (Lincoln Police Department traffic-stop arrest rate by race, 2013)', 'Published as annual report PDFs / press tables on lincoln.ne.gov; no machine-readable endpoint was found, and the 2013 vintage is a single year', 'Lincoln Police Department traffic stop reports (lincoln.ne.gov/city/police/stats)', 'none; PDF');
  U('other:vera_prison_pit_misc', 'housing.pit_overall_homeless_representation_ratio, nea_economics_poverty / neighborhood_poverty / school_poverty (source string says Vera Institute)', 'Registry source string names Vera Incarceration Trends, but these are poverty/homelessness representation series that Vera does not publish; the source attribution is wrong or the series is derived from unspecified inputs', 'Re-attribute: HUD PIT + ACS (homeless representation), National Equity Atlas (poverty exposure)', 'none');
};
