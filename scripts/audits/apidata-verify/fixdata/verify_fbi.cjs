'use strict';
// Independent fresh (noCache) re-check of the fbi_rate_covered_population package against the live CDE counts/totals endpoints.
const fs = require('fs'); const path = require('path');
const { http, OUT_ROOT } = require('./_common.cjs');
const B = 'https://cde.ucr.cjis.gov/LATEST';
const dir = path.join(OUT_ROOT, 'fbi_rate_covered_population');
const rows = JSON.parse(fs.readFileSync(path.join(dir, 'rows.json'), 'utf8'));
const pop = {}; const cv = JSON.parse(fs.readFileSync(path.join(dir, 'coverage_by_year.json'), 'utf8'));
for (const [y, v] of Object.entries(cv)) pop[y] = v.pep_total;
const OFF = { robbery: [30], simple_assault: [55], larceny_theft: [70], dui: [260], disorderly_conduct: [290], all_other: [310], weapons: [230], vandalism: [220] };
const checks = [['all', 2010], ['all', 2013], ['all', 2017], ['all', 2019], ['all', 2024], ['robbery', 2010], ['simple_assault', 2015], ['larceny_theft', 2018], ['dui', 2012], ['disorderly_conduct', 2020], ['all_other', 2024], ['weapons', 2016], ['vandalism', 2014]];
(async () => {
  const out = []; let bad = 0;
  for (const [g, y] of checks) {
    const c = await http.get(`${B}/arrest/state/NE/all`, { params: { type: 'counts', to: `12-${y}`, from: `01-${y}` }, noCache: true });
    const covs = Object.values(c.tooltips['Percent of Population Coverage'].Nebraska); const cov = Math.round((covs.reduce((a, b) => a + b, 0) / covs.length) * 100) / 100;
    let n = 0;
    if (g === 'all') { const t = await http.get(`${B}/arrest/state/NE/all`, { params: { type: 'totals', to: `12-${y}`, from: `01-${y}` }, noCache: true }); n = Object.values(t['Arrestee Race']).reduce((a, b) => a + (b || 0), 0); }
    else for (const id of OFF[g]) { const t = await http.get(`${B}/arrest/state/NE/${id}`, { params: { type: 'totals', to: `12-${y}`, from: `01-${y}` }, noCache: true, timeoutMs: 180000 }); n += Object.values(t['Arrestee Race']).reduce((a, b) => a + (b || 0), 0); }
    const id = g === 'all' ? 'nea_cj_fbi_arrest_rate_per100k_covered_pop' : `nea_cj_fbi_arrests_${g}_rate_per100k_covered_pop`;
    const pk = rows.find((r) => r.indicator_id === id && r.year === y);
    const covUsed = Number((/agency_population_coverage_pct=([\d.]+)/.exec(pk.quality_flag) || [])[1]);
    const fresh = Math.round((n / Math.round(pop[y] * covUsed / 100)) * 1e6) / 10;
    const rec = { indicator: id.replace('nea_cj_fbi_', ''), year: y, fresh_arrests: n, pkg_arrests: pk.numerator, fresh_cov: cov, pkg_cov: covUsed, fresh_rate: fresh, pkg_rate: pk.value };
    rec.ok = n === pk.numerator && Math.abs(cov - covUsed) <= 0.0101 && Math.abs(fresh - pk.value) < 0.051; if (!rec.ok) bad++;
    out.push(rec);
  }
  console.table(out); console.log('mismatches', bad);
  fs.writeFileSync(path.join(dir, 'validation_fresh_recheck.json'), JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e.message); process.exit(1); });
