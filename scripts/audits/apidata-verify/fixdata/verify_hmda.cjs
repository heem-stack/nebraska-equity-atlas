'use strict';
// Independent fresh (noCache) re-check of hmda_corrections: single-group aggregation queries and race-filtered CSV views (different query shape from the generator).
const fs = require('fs'); const path = require('path');
const { http, OUT_ROOT, served } = require('./_common.cjs');
const B = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations', CSV = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/csv';
const dir = path.join(OUT_ROOT, 'hmda_corrections');
const rows = [...JSON.parse(fs.readFileSync(path.join(dir, 'rows.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(dir, 'rows_additions.json'), 'utf8'))];
const find = (id, race, y) => rows.find((r) => r.indicator_id === id && r.race_group === race && r.year === y);
const NAME = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
(async () => {
  const out = []; let bad = 0;
  // (a)+(b): single-group aggregation requests, decided = actions 1,2,3
  for (const [id, y, groups] of [['mortgage_denial_rate', 2022, ['asian', 'nhpi', 'multiracial', 'black', 'white']], ['cfpb_hmda_mortgage_denial_rate_ne_2024', 2024, ['multiracial', 'nhpi', 'aian', 'asian']]]) {
    for (const g of groups) {
      const a = (await http.get(B, { params: { states: 'NE', years: y, actions_taken: '1,2,3', races: NAME[g] }, noCache: true })).aggregations;
      const n3 = a.find((x) => x.actions_taken === '3').count, dec = a.reduce((s, x) => s + x.count, 0);
      const pk = find(id, g, y); const fresh = id === 'mortgage_denial_rate' ? Math.round((n3 / dec) * 1e4) / 1e4 : Math.round((100 * n3) / dec * 100) / 100;
      const rec = { id, year: y, race: g, fresh_n3: n3, fresh_decisions: dec, pkg_n3: pk.numerator, pkg_den: pk.denominator, fresh_value: fresh, pkg_value: pk.value, pkg_suppressed: pk.suppressed, ok: n3 === pk.numerator && dec === pk.denominator && (pk.suppressed ? pk.value === null && dec < 100 : pk.value === fresh && dec >= 100) };
      if (!rec.ok) bad++; out.push(rec);
    }
  }
  // (c): race-filtered CSV views, home purchase, actions 1,3 counted in the file
  for (const [g, y] of [['black', 2018], ['asian', 2019], ['aian', 2020], ['nhpi', 2021], ['white', 2022], ['black', 2023], ['multiracial', 2024], ['white', 2025]]) {
    const t = await http.get(CSV, { params: { states: 'NE', years: y, loan_purposes: 1, races: NAME[g] }, raw: true, noCache: true, timeoutMs: 300000 });
    const L = t.split(/\r?\n/); const H = L[0].split(','); const ia = H.indexOf('action_taken'); const c = { 1: 0, 3: 0 };
    for (const l of L.slice(1)) { if (!l) continue; const a = l.split(',')[ia]; if (a === '1' || a === '3') c[a]++; }
    const den = c[1] + c[3]; const pk = find(`economics.hmda_home_purchase_denial_race_${y}`, g, y);
    const fresh = (100 * c[3]) / den;
    const rec = { id: `home_purchase_${y}`, year: y, race: g, fresh_denied: c[3], fresh_decided: den, pkg_n: pk.numerator, pkg_den: pk.denominator, fresh_value: Math.round(fresh * 1e6) / 1e6, pkg_value: pk.value, pkg_suppressed: pk.suppressed, ok: c[3] === pk.numerator && den === pk.denominator && (pk.suppressed ? pk.value === null && den < 100 : Math.abs(pk.value - fresh) < 1e-5) };
    if (!rec.ok) bad++; out.push(rec);
  }
  // all-applicant totals vs served shard
  for (const y of [2024, 2025]) { const pk = find(`economics.hmda_home_purchase_denial_race_${y}`, 'all', y); const sv = served.rowsFor('state', '31', `economics.hmda_home_purchase_denial_race_${y}`).find((r) => r.race === 'all'); out.push({ id: 'all_vs_served_' + y, pkg_value: pk.value, served_value: sv.value, ok: Math.abs(pk.value - sv.value) < 1e-6 }); }
  console.table(out); console.log('mismatches', bad);
  fs.writeFileSync(path.join(dir, 'validation_fresh_recheck.json'), JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e.message); process.exit(1); });
