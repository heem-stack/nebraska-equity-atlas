'use strict';
/**
 * stat-apidata-fixdata (justice family): BUILD the back-fill packages for the FBI county pooled series from the key-free pulls written by
 * fbi_county_backfill_pull.cjs. Windows 2011-2015 and 2006-2010 continue the SERVED 5-year scheme (2016-2020, 2021-2025) backwards, so
 * each new row has the same indicator id, label, unit, definition and period format as the served rows.
 *   node fbi_county_backfill_build.cjs            -> writes the three packages under fix-reports/stat-apidata-fixdata/
 * Denominators: Census PEP race-alone (Hispanics included) county populations: 2010-2015 from the pipeline's cached PEP file
 * (2010s vintage), 2006-2009 from the 2000-2009 intercensal API (2000/pep/int_charagegroups, DATE_ 9..12 = July 1 2006..2009).
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const PKG = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/stat-apidata-fixdata';
const PULL = path.join(http.CACHE_DIR, 'justice_backfill');
const meta = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'scripts/data-pull/.cache/justice/fbi_agency.json'), 'utf8')).agencies;
const pepCache = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'scripts/data-pull/.cache/justice/pep_denominators.json'), 'utf8'));
const WIN = { '2011-2015': [2011, 2015], '2006-2010': [2006, 2010] };
const BY = 'stat-apidata-fixdata';
const RLAB = { all: ['00', 'All'], white: ['01', 'White'], black: ['02', 'Black'], hispanic: ['03', 'Hispanic/Latino'], asian: ['04', 'Asian'], aian: ['05', 'American Indian/Alaska Native'], nhpi: ['06', 'Native Hawaiian/Pacific Islander'], multiracial: ['07', 'Multiracial'], unknown: ['08', 'Unknown'] };
const CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Multiple: 'multiracial', Unknown: 'unknown' };
const COMB = 'Asian, Native Hawaiian, or Other Pacific Islander';
const GROUPS = { homicide: ['Homicide (murder + negligent manslaughter)', [11, 12]], robbery: ['Robbery', [30]], aggravated_assault: ['Aggravated assault', [50]], simple_assault: ['Simple assault', [55]], burglary: ['Burglary', [60]], larceny_theft: ['Larceny-theft', [70]], motor_vehicle_theft: ['Motor vehicle theft', [90]], vandalism: ['Vandalism', [220]], weapons: ['Weapon law violations', [230]],
  drug_possession_marijuana: ['Drug possession - marijuana', [158]], drug_possession_other: ['Drug possession - other', [157, 159, 160]], drug_sale_manufacturing: ['Drug sale/manufacturing', [152, 153, 154, 155]], drug_all: ['All drug arrests', [150, 152, 153, 154, 155, 157, 158, 159, 160]], dui: ['Driving under the influence', [260]], disorderly_conduct: ['Disorderly conduct', [290]] };
const rd = (f) => JSON.parse(fs.readFileSync(path.join(PULL, f), 'utf8'));
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + (b || 0), 0);

async function populations() {
  const key = ['key', 'CENSUS_API_KEY'];
  const pop = {}; // pop[fips][year][slug]
  for (const [f, byY] of Object.entries(pepCache.county)) for (const [y, o] of Object.entries(byY)) if (+y >= 2010 && +y <= 2015) (pop[f] ||= {})[y] = o;
  const R = { 0: 'total', 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi', 6: 'multiracial' };
  const nm = await countyNames();
  for (const fips of Object.keys(nm)) { // one county per call (the all-county query exceeds the API cell limit); cached
    const d = await http.get('https://api.census.gov/data/2000/pep/int_charagegroups', { params: { get: 'POP,RACE,HISP,DATE_,AGEGROUP,SEX', AGEGROUP: '0', for: `county:${fips.slice(2)}`, in: 'state:31' }, secretParam: key });
    const ix = Object.fromEntries(d[0].map((h, i) => [h, i]));
    for (const r of d.slice(1)) {
      if (r[ix.HISP] !== '0' || r[ix.AGEGROUP] !== '0' || r[ix.SEX] !== '0') continue;
      const dt = +r[ix.DATE_]; if (dt < 9 || dt > 12) continue; const y = String(1997 + dt); const s2 = R[+r[ix.RACE]]; if (!s2) continue;
      ((pop[fips] ||= {})[y] ||= {})[s2] = +r[ix.POP];
    }
  }
  return pop;
}
async function countyNames() {
  const rows = await http.get('https://api.census.gov/data/2023/acs/acs5', { params: { get: 'NAME', for: 'county:*', in: 'state:31' }, secretParam: ['key', 'CENSUS_API_KEY'] });
  const out = {}; for (const r of rows.slice(1)) out['31' + r[2]] = r[0].replace(', Nebraska', ''); return out;
}
const mkRow = (o) => { const r = { indicator_id: o.id, indicator: o.label, domain: 'criminal_justice', geo_type: 'county', geography_level: 'county', geography_id: o.f, geo_code_long: o.f, geography_name: o.cn, race_group: o.race, raceth: RLAB[o.race][0], raceth_label: RLAB[o.race][1],
  year: o.end, period: o.w, value: o.sup ? null : o.v, unit: o.unit, numerator: o.num, denominator: o.den, moe: null, suppressed: !!o.sup, suppression_reason: o.sup ? (o.reason || 'api_no_estimate') : null, quality_flag: o.flag || null, source: o.src, vintage: o.w, pulled_by: BY };
  if (o.sup && o.raw != null) r.raw_value_suppressed = o.raw;
  for (const k of Object.keys(r)) if (r[k] === null && !['value'].includes(k) && !['suppressed'].includes(k)) delete r[k];
  return r; };

(async () => {
  const [pop, names] = await Promise.all([populations(), countyNames()]);
  const A = rd('pull_all.json'), O = rd('pull_offense.json'), S = rd('pull_shr_hate.json');
  if (A.errors.length || O.errors.length || S.errors.length) throw new Error(`pull errors: all ${A.errors.length} offense ${O.errors.length} shr ${S.errors.length}`);
  // ---- reporting completeness from per-agency MONTHLY arrest counts (pull_months.json). A month with 0 arrests for an agency whose nonzero months have
  // a median of at least 5 is treated as a non-reporting month (e.g. Omaha PD: all 12 months of 2015 and Jan-Apr + Jul 2017 are 0 in CDE, inside windows 2011-2015 and the SERVED 2016-2020).
  // Estimated missing arrests = zero months x the agency's median nonzero month. Share = est / (observed + est). Share >= 10% -> county-window suppressed (agency_not_reporting, raw kept; same
  // treatment the shipped scheme applies to Douglas 2021-2025); 2% <= share < 10% -> flagged only.
  const MON = rd('pull_months.json'); if (MON.errors.length) throw new Error('months pull errors ' + MON.errors.length);
  const W4 = { '2006-2010': [2006, 2010], '2011-2015': [2011, 2015], '2016-2020': [2016, 2020], '2021-2025': [2021, 2025] };
  const median = (a) => { const b = a.slice().sort((x, y) => x - y); const n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : 0; };
  const nonRep = {}; // fips -> window -> { est, items:[] }
  const csv = [['county_fips', 'county_name', 'window', 'agency_ori', 'agency_name', 'agency_type', 'zero_months', 'zero_months_by_year', 'agency_median_nonzero_month', 'estimated_missing_arrests', 'in_served_window']];
  for (const [o, m] of Object.entries(meta)) { if (!m.fips || !MON.data[o] || m.type === 'State Police') continue; // state-patrol troops report irregularly: not used for completeness
    const all = []; for (const w of Object.keys(W4)) for (const [mm, v] of Object.entries(MON.data[o][w] || {})) all.push([+mm.slice(3), +mm.slice(0, 2), v || 0]);
    const nz = all.map((x) => x[2]).filter((v) => v > 0); const med = median(nz); if (med < 5) continue;
    for (const [w, [y0, y1]] of Object.entries(W4)) { const by = {}; let zm = 0;
      for (let y = y0; y <= y1; y++) for (let mo = 1; mo <= 12; mo++) { const v = MON.data[o][w]?.[`${String(mo).padStart(2, '0')}-${y}`]; if (!(v > 0)) { zm++; by[y] = (by[y] || 0) + 1; } }
      if (!zm) continue; const est = Math.round(zm * med); const e = ((nonRep[m.fips] ||= {})[w] ||= { est: 0, items: [] }); e.est += est; e.items.push(`${m.name}: ${zm} zero months (${Object.entries(by).map(([y, n]) => y + (n === 12 ? '' : ' x' + n)).join(', ')})`);
      csv.push([m.fips, '', w, o, m.name, m.type, zm, Object.entries(by).map(([y, n]) => `${y}:${n}`).join(' '), Math.round(med), est, ['2016-2020', '2021-2025'].includes(w) ? 'yes (already served)' : 'no (this package)']); } }
  const orisBy = {}; for (const [o, m] of Object.entries(meta)) if (m.fips) (orisBy[m.fips] ||= []).push(o);
  const fipsAll = Object.keys(names).sort();
  for (const r of csv.slice(1)) r[1] = names[r[0]];
  fs.mkdirSync(PKG, { recursive: true }); fs.writeFileSync(path.join(PKG, 'fbi_county_arrests_pooled_back', 'agency_zero_year_flags.csv'), csv.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'));
  const pyears = (f, [y0, y1], slug) => { let s = 0, n = 0; for (let y = y0; y <= y1; y++) { const v = pop[f]?.[String(y)]?.[slug]; if (v != null) { s += v; n++; } } return { s, n }; };
  const rate = (f, win, race, n) => { const slug = race === 'all' ? 'total' : race; const { s, n: ny } = pyears(f, WIN[win], slug); const avg = ny ? s / 5 : 0; return { s, avg, val: s ? n / s * 1e5 : null, ny }; };
  const out = { arrests: [], offense: [], shr_hate: [] };
  const stats = { notes: {} };

  for (const [w, yrs] of Object.entries(WIN)) {
    const end = yrs[1];
    const pre13 = (y0, y1) => y0 < 2013; // windows include years before 2013 -> Asian / NHPI only as combined category
    for (const f of fipsAll) {
      const cn = names[f]; const ags = orisBy[f] || [];
      // ---------- 1) all-offense arrests
      const nz = ags.filter((o) => sum(A.data[o]?.[w]?.race) > 0);
      const race = {}; let tot = 0, raceTot = 0, sexTot = 0, sheriffZero = false, combined = 0;
      for (const o of ags) { const d = A.data[o]?.[w]; if (!d) continue; const rt = sum(d.race); raceTot += rt; sexTot += sum(d.sex); if (meta[o].type === 'County' && rt === 0) sheriffZero = true;
        for (const [k, v] of Object.entries(d.race)) { if (!v) continue; if (CAT[k]) race[CAT[k]] = (race[CAT[k]] || 0) + v; else if (k === COMB) combined += v; } }
      tot = Object.values(race).reduce((a, b) => a + b, 0) + combined;
      const noAgency = nz.length === 0;
      const fb = [];
      if (sheriffZero) fb.push('county_sheriff_reported_zero_arrests_possible_nonreporting');
      if (!ags.length) fb.push('no_single_county_agency_mapped'); else if (noAgency) fb.push('no_agency_reported_arrests_in_window');
      const comp = sexTot ? raceTot / sexTot : null; if (comp != null && comp < 0.9) fb.push(`race_counts_cover_${Math.round(comp * 100)}pct_of_total_arrests`);
      const nr = nonRep[f]?.[w]; const share = nr ? nr.est / (tot + nr.est) : 0; const nrSup = share >= 0.10; const nrFlagOn = share >= 0.02;
      if (nrFlagOn) fb.push(`possible_agency_non_reporting_est_understatement_${Math.round(share * 100)}pct: ` + nr.items.join(' | '));
      const base = fb.join('; ') || null;
      const nrShort = nrFlagOn ? `possible_agency_non_reporting_est_understatement_${Math.round(share * 100)}pct (detail on the all-offense arrest rows)` : null;
      if (nrSup) stats.notes[`${f} ${w}`] = `suppressed: est ${Math.round(share * 100)}% of arrests missing (${nr.items.join(' | ')})`;
      const asianFlag = 'asian_and_nhpi_arrests_reported_only_as_one_combined_category_before_2013_not_split_all_includes_them';
      const SRC1 = 'FBI CDE /arrest/agency/{ORI}/all aggregated to county';
      const cid = 'nea_cj_fbi_arrests_count_pooled5yr', cl = 'Arrests reported by agencies in the county (all offenses), 5-year pooled - count';
      const rid = 'nea_cj_fbi_arrest_rate_per100k_pooled5yr', rl = 'Average annual arrests per 100,000 residents of the same race (all offenses), 5-year pooled';
      for (const rc of ['all', 'white', 'black', 'aian', 'unknown']) {
        const n = rc === 'all' ? tot : (race[rc] || 0);
        const fl = [base, rc === 'all' && pre13(...yrs) ? asianFlag : null].filter(Boolean).join('; ') || null;
        out.arrests.push(mkRow({ id: cid, label: cl, f, cn, race: rc, end, w, v: n, unit: 'count', sup: noAgency || nrSup, reason: nrSup && !noAgency ? 'agency_not_reporting' : 'api_no_estimate', flag: fl, src: SRC1, raw: nrSup && !noAgency ? n : null }));
        if (['all', 'white', 'black', 'aian'].includes(rc)) {
          const r = rate(f, w, rc, n); const lt = r.avg < 100; const sup = noAgency || !r.s || lt || nrSup;
          const flr = [base, !noAgency && lt ? 'denominator_lt100_avg_pop_suppressed' : (r.avg < 1000 && r.s ? 'small_denominator_lt1000_unstable' : null)].filter(Boolean).join('; ') || null;
          out.arrests.push(mkRow({ id: rid, label: rl, f, cn, race: rc, end, w, v: r.val == null ? null : Math.round(r.val * 10) / 10, unit: 'per_100k', num: n, den: r.s ? Math.round(r.s) : null, sup, reason: noAgency || !r.s ? 'api_no_estimate' : (nrSup ? 'agency_not_reporting' : 'low_n'), flag: flr, src: SRC1 + '; denominator Census PEP person-years', raw: sup && r.val != null && !noAgency ? Math.round(r.val * 10) / 10 : null }));
        }
      }
      // ---------- 2) arrests by offense group
      const incomplete = noAgency;
      for (const [g, [lab, ids]] of Object.entries(GROUPS)) {
        const cnt = {}; let comb2 = 0, miss = false;
        for (const o of nz) { for (const i of ids) { const rr = O.data[o]?.[w]?.[String(i)]; if (rr == null) { miss = true; break; } for (const [k, v] of Object.entries(rr)) { if (!v) continue; if (CAT[k]) cnt[CAT[k]] = (cnt[CAT[k]] || 0) + v; else if (k === COMB) comb2 += v; } } }
        const inc = incomplete || miss;
        const all = Object.values(cnt).reduce((a, b) => a + b, 0) + comb2;
        const SRC2 = 'FBI CDE /arrest/agency/{ORI}/{offenseId} aggregated to county';
        for (const rc of ['all', 'white', 'black', 'aian', 'unknown']) {
          const n = rc === 'all' ? all : (cnt[rc] || 0);
          const ic = `nea_cj_fbi_arrests_${g}_count_pooled5yr`, lc = `Arrests for ${lab} reported by agencies in the county, 5-year pooled - count`;
          const fl = inc ? 'no_mapped_agency_or_incomplete_agency_pull' : [rc === 'all' && pre13(...yrs) ? asianFlag : null, nrShort].filter(Boolean).join('; ') || null;
          out.offense.push(mkRow({ id: ic, label: lc, f, cn, race: rc, end, w, v: n, unit: 'count', sup: inc || nrSup, reason: nrSup && !inc ? 'agency_not_reporting' : 'api_no_estimate', flag: fl, src: SRC2, raw: nrSup && !inc ? n : null }));
          if (['all', 'white', 'black', 'aian'].includes(rc)) {
            const r = rate(f, w, rc, n); const lt = r.avg < 100; const sup = inc || !r.s || lt || nrSup;
            out.offense.push(mkRow({ id: `nea_cj_fbi_arrests_${g}_rate_per100k_pooled5yr`, label: `Average annual arrests for ${lab} per 100,000 residents of the same race, 5-year pooled`, f, cn, race: rc, end, w, v: r.val == null ? null : Math.round(r.val * 10) / 10, unit: 'per_100k', num: n, den: r.s ? Math.round(r.s) : null,
              sup, reason: inc || !r.s ? 'api_no_estimate' : (nrSup ? 'agency_not_reporting' : 'low_n'), flag: inc ? 'no_mapped_agency_or_incomplete_agency_pull' : nrShort, src: SRC2 + '; denominator Census PEP person-years', raw: sup && !inc && r.val != null ? Math.round(r.val * 10) / 10 : null }));
          }
        }
      }
      // ---------- 3) SHR + hate
      const got = ags.filter((o) => S.data[o]?.[w]?.shr && S.data[o]?.[w]?.['hate-crime']);
      const ok = ags.length > 0 && got.length === ags.length;
      const catCount = (key, sub) => { const c = {}; for (const o of got) for (const [k, v] of Object.entries(S.data[o][w][key][sub] || {})) if (CAT[k] && v) c[CAT[k]] = (c[CAT[k]] || 0) + v; c.all = Object.values(c).reduce((a, b) => a + b, 0); return c; };
      const eth = (key, sub) => got.reduce((a, o) => a + ((S.data[o][w][key][sub] || {})['Hispanic or Latino'] || 0), 0);
      const BIAS = { 'Anti-White': 'white', 'Anti-Black or African American': 'black', 'Anti-American Indian or Alaska Native': 'aian', 'Anti-Asian': 'asian', 'Anti-Native Hawaiian or Other Pacific Islander': 'nhpi', 'Anti-Hispanic or Latino': 'hispanic', 'Anti-Multiple Races, Group': 'multiracial' };
      const biasAll = Object.keys(BIAS).concat(['Anti-Arab', 'Anti-Other Race/Ethnicity/Ancestry']);
      const bias = () => { const c = {}; for (const o of got) { const b = S.data[o][w]['hate-crime'].bias || {}; for (const [k, s] of Object.entries(BIAS)) c[s] = (c[s] || 0) + (b[k] || 0); c.all = (c.all || 0) + biasAll.reduce((a, k) => a + (b[k] || 0), 0); } return c; };
      const specs = [
        { ind: 'shr_homicide_victims', lab: 'Homicide victims', get: () => { const c = catCount('shr', 'victim_race'); c.hispanic = eth('shr', 'victim_ethnicity'); return c; }, races: ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic', 'unknown'], rate: ['all', 'white', 'black', 'aian', 'asian', 'nhpi'], src: 'FBI CDE /shr/agency/{ORI} aggregated to county (keyless route)' },
        { ind: 'shr_homicide_offenders', lab: 'Known homicide offenders', get: () => { const c = catCount('shr', 'offender_race'); c.hispanic = eth('shr', 'offender_ethnicity'); return c; }, races: ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic', 'unknown'], rate: [], src: 'FBI CDE /shr/agency/{ORI} aggregated to county (keyless route)' },
        { ind: 'hate_crime_incidents', lab: 'Hate crime incidents motivated by anti-race/ethnicity bias', get: bias, races: ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic'], rate: ['white', 'black', 'aian', 'asian', 'nhpi'], src: 'FBI CDE /hate-crime/agency/{ORI} aggregated to county (keyless route)' },
        { ind: 'hate_crime_offenders', lab: 'Known offenders in hate crime incidents', get: () => catCount('hate-crime', 'offender_race'), races: ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic', 'unknown'], rate: [], src: 'FBI CDE /hate-crime/agency/{ORI} aggregated to county (keyless route)' },
      ];
      const shrFlag = 'asian_may_include_pacific_islander_before_2013_category_change';
      for (const sp of specs) {
        const tot2 = ok ? sp.get() : {};
        for (const rc of sp.races) {
          const n = tot2[rc] || 0; const ic = `nea_cj_fbi_${sp.ind}_count_pooled5yr`, lc = `${sp.lab}, 5-year pooled - count`;
          const fl = !ok ? 'no_mapped_agency_or_incomplete_agency_pull' : [['asian', 'nhpi'].includes(rc) ? shrFlag : null, nrShort].filter(Boolean).join('; ') || null;
          out.shr_hate.push(mkRow({ id: ic, label: lc, f, cn, race: rc, end, w, v: n, unit: 'count', sup: !ok || nrSup, reason: nrSup && ok ? 'agency_not_reporting' : 'api_no_estimate', flag: fl, src: sp.src, raw: nrSup && ok ? n : null }));
          if (sp.rate.includes(rc)) {
            const r = rate(f, w, rc, n); const lt = r.avg < 100; const sup = !ok || !r.s || lt || nrSup;
            const fr = !ok ? 'no_mapped_agency_or_incomplete_agency_pull' : [['asian', 'nhpi'].includes(rc) ? shrFlag : null, n < 5 && !sup ? 'small_count_lt5_unstable' : null, nrShort].filter(Boolean).join('; ') || null;
            out.shr_hate.push(mkRow({ id: `nea_cj_fbi_${sp.ind}_rate_per100k_pooled5yr`, label: `Average annual ${sp.lab.toLowerCase()} per 100,000 residents of the same race, 5-year pooled`, f, cn, race: rc, end, w, v: r.val == null ? null : Math.round(r.val * 100) / 100, unit: 'per_100k', num: n, den: r.s ? Math.round(r.s) : null, sup, reason: !ok || !r.s ? 'api_no_estimate' : (nrSup ? 'agency_not_reporting' : 'low_n'), flag: fr, src: sp.src + '; denominator Census PEP person-years', raw: sup && ok && r.val != null ? Math.round(r.val * 100) / 100 : null }));
          }
        }
      }
    }
  }
  const write = (pkg, rows) => { const d = path.join(PKG, pkg); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'rows.json'), JSON.stringify(rows)); const kb = Math.round(Buffer.byteLength(JSON.stringify(rows)) / 1024);
    const c = {}; for (const r of rows) { c[r.period] = c[r.period] || { rows: 0, values: 0, suppressed: 0 }; c[r.period].rows++; r.suppressed ? c[r.period].suppressed++ : c[r.period].values++; }
    stats[pkg] = { rows: rows.length, rows_json_kb: kb, ids: new Set(rows.map((r) => r.indicator_id)).size, by_period: c }; };
  write('fbi_county_arrests_pooled_back', out.arrests); write('fbi_county_offense_pooled_back', out.offense); write('fbi_county_shr_hate_pooled_back', out.shr_hate);
  fs.writeFileSync(path.join(PKG, 'fbi_county_arrests_pooled_back', '_build_stats.json'), JSON.stringify(stats, null, 1));
  console.log(JSON.stringify(stats, null, 1));
})().catch((e) => { console.error('FAILED', http.redact(e.message)); process.exit(1); });
