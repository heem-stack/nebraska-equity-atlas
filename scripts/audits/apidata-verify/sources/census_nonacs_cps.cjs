'use strict';
/**
 * CPS Voting and Registration Supplement (Nov) microdata via api.census.gov/data/<yr>/cps/voting/nov.
 * Universe: US citizens 18+; turnout = weighted share with PES1 == 1; registered = voted OR PES2 == 1; non-response stays in the denominator.
 * Race: hispanic = PEHSPNON 1; white = PTDTRACE 1 non-Hispanic; black/aian/asian/nhpi = single race any ethnicity; multiracial = PTDTRACE >= 6.
 */
const L = require('./census_nonacs_lib.cjs');
const SLUG = { 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi' };

async function load(http, y) {
  const st = y >= 2024 ? 'STATE' : 'GESTFIPS';
  const old = y <= 2002;   // 1994-2002 microdata use PERACE / PRHSPNON instead of PTDTRACE / PEHSPNON
  const raceVar = old ? 'PERACE' : 'PTDTRACE', hispVar = old ? 'PRHSPNON' : 'PEHSPNON';
  const j = await L.cget(http, `${L.BASE}/${y}/cps/voting/nov`, { get: `${st},PWSSWGT,${raceVar},${hispVar},PRCITSHP,PRTAGE,PES1,PES2` });
  const h = j[0]; const ix = Object.fromEntries(h.map((c, i) => [c, i]));
  const out = [];
  for (const r of j.slice(1)) {
    if (r[ix[st]] !== '31' && r[ix[st]] !== '31.0') continue;
    const age = Number(r[ix.PRTAGE]), cit = Number(r[ix.PRCITSHP]), w = Number(r[ix.PWSSWGT]);
    if (!(age >= 18) || ![1, 2, 3, 4].includes(cit) || !(w > 0)) continue;
    const ptd = Number(r[ix[raceVar]]); const hisp = r[ix[hispVar]];
    const isHisp = old ? hisp === '1' : hisp === '1';
    const race = isHisp ? 'hispanic' : ptd === 1 ? 'white' : SLUG[ptd] ? SLUG[ptd] : (!old && ptd >= 6) ? 'multiracial' : null;
    out.push({ race, w, v: r[ix.PES1] === '1' ? 1 : 0, g: r[ix.PES1] === '1' || r[ix.PES2] === '1' ? 1 : 0, ptd, hisp });
  }
  return out;
}
function summarize(recs, filter) {
  const acc = {};
  for (const r of recs) for (const k of ['all', r.race]) { if (!k) continue; if (filter && !filter(k, r)) continue; const a = (acc[k] ||= { n: 0, w: 0, wv: 0, wr: 0 }); a.n++; a.w += r.w; a.wv += r.w * r.v; a.wr += r.w * r.g; }
  const out = {}; for (const [k, a] of Object.entries(acc)) out[k] = { n: a.n, turnout: 100 * a.wv / a.w, reg: 100 * a.wr / a.w };
  return out;
}

async function run({ ledger, served, http, log }) {
  const YEARS = [2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024];
  const recs = {}; const unverified = [];
  for (const y of YEARS) { try { recs[y] = await load(http, y); log('cps', y, recs[y].length); } catch (e) { unverified.push(`${y}: ${e.message.slice(0, 100)}`); } }
  const S = {}; for (const y of Object.keys(recs)) S[y] = summarize(recs[y]);
  let cells = 0;
  const rowsT = served.loadServed('state', '31').rows;
  const mk = (key) => { const m = new Map(); for (const y of Object.keys(S)) for (const [race, v] of Object.entries(S[y])) m.set(`${race}|${y}`, v.n < 30 ? null : v[key]); return m; };
  // main per-year series: n < 30 respondents -> suppressed (null) by the pipeline's own rule
  for (const [ind, key] of [['nea_civ_cps_voter_turnout_pct', 'turnout'], ['nea_civ_cps_voter_registered_pct', 'reg']]) {
    const rows = rowsT.filter((r) => r.indicator_id === ind && !r.year_pooled);
    cells += L.compareCells({ ledger, family: 'CPS voting', indicatorId: ind, level: 'state', geoId: '31', source: 'CPS voting/nov microdata (recomputed)', rows, srcMap: mk(key), unit: 'percent',
      pipeline_step: 'scripts/data-pull/justice/06_census_cps_voting.py', proposed_fix: 'n/a' }).compared;
  }
  // pooled cycles
  const pool = (years) => { const pr = []; for (const y of years) { if (!recs[y]) continue; const tot = recs[y].reduce((a, r) => a + r.w, 0); for (const r of recs[y]) pr.push({ ...r, w: r.w / tot * 1000 }); } return summarize(pr); };
  const POOLS = { presidential: { years: [2008, 2012, 2016, 2020, 2024], label: 2024 }, midterm: { years: [2010, 2014, 2018, 2022], label: 2022 } };
  for (const [name, def] of Object.entries(POOLS)) {
    const P = pool(def.years);
    for (const [ind, key] of [[`nea_civ_cps_voter_turnout_pooled_${name}_pct`, 'turnout'], [`nea_civ_cps_voter_registered_pooled_${name}_pct`, 'reg']]) {
      const srcMap = new Map(); for (const [race, v] of Object.entries(P)) srcMap.set(`${race}|${def.label}`, v.n < 30 ? null : v[key]);
      cells += L.compareCells({ ledger, family: 'CPS pooled', indicatorId: ind, level: 'state', geoId: '31', source: 'CPS pooled (equal weight per election)', rows: rowsT.filter((r) => r.indicator_id === ind), srcMap, unit: 'percent',
        pipeline_step: 'scripts/data-pull/justice/06_census_cps_voting.py pooled()', proposed_fix: 'n/a' }).compared;
    }
  }
  // legacy black/white series 1994-2024 (nea_voter_turnout_cps): compare to the microdata turnout where the API has the dataset
  const legacy = rowsT.filter((r) => r.indicator_id === 'nea_voter_turnout_cps');
  const legYears = [...new Set(legacy.map((r) => r.year))];
  for (const y of legYears) if (!recs[y]) { try { recs[y] = await load(http, y); S[y] = summarize(recs[y]); log('cps legacy year', y, recs[y].length); } catch (e) { unverified.push(`${y} (legacy series): ${e.message.slice(0, 100)}`); } }
  {
    const srcMap = new Map(); const alt = new Map();
    for (const y of legYears) if (S[y]) log('cps legacy n black/white', y, S[y].black && S[y].black.n, S[y].white && S[y].white.n);
    for (const y of legYears) if (S[y]) {
      for (const race of ['black', 'white']) { const v = S[y][race]; if (v) srcMap.set(`${race}|${y}`, v.n < 30 ? null : v.turnout); }
      const wany = summarize(recs[y], (k, r) => k !== 'white' || true); // placeholder: same
      const w2 = {}; let w = 0, wv = 0; for (const r of recs[y]) if (r.ptd === 1) { w += r.w; wv += r.w * r.v; } if (w) alt.set(`white|${y}`, 100 * wv / w);
      const b2 = {}; let bw = 0, bv = 0; for (const r of recs[y]) if (r.ptd === 2) { bw += r.w; bv += r.w * r.v; } if (bw) alt.set(`black|${y}`, 100 * bv / bw);
    }
    cells += L.compareCells({ ledger, family: 'CPS legacy', indicatorId: 'nea_voter_turnout_cps', level: 'state', geoId: '31', source: 'CPS voting/nov microdata (recomputed)', rows: legacy, srcMap, unit: 'percent',
      cands: (k) => ({ hispanic_included: alt.get(k) }), rootOverride: (k, sv, srcv) => { const [rc, yy] = k.split('|'); const n = S[yy] && S[yy][rc] ? S[yy][rc].n : 'na'; if (srcv === null && sv !== null) return { root_cause: `small_sample_n_${n}_lt30_published_unsuppressed`, severity: 'high' }; return null; }, pipeline_step: 'legacy fold geo_indicators_fold_civic.json (generator not in repo)', proposed_fix: 'see root cause' }).compared;
  }
  if (unverified.length) ledger.recordUnverified('CPS voting', { series: 'years not retrievable', reason: unverified.join('; ').slice(0, 300), best_source: 'api.census.gov/data/<yr>/cps/voting/nov', credential: 'none (CENSUS_API_KEY present)' });
  L.flushNotes(ledger, log);
  log('cps cells', cells);
}
module.exports = { run };
