'use strict';
/** Fresh (noCache) live re-check of package values: NAEP cells, Scorecard state values, CCD 2024 county/state totals via a different query shape. */
const fs = require('fs'), path = require('path'); const { http, served, OUT_ROOT } = require('./_common.cjs');
const rj = (p) => JSON.parse(fs.readFileSync(path.join(OUT_ROOT, p), 'utf8'));
(async () => {
  const res = { naep: [], scorecard: [], ccd: [] };
  const naep = rj('naep_state_race_history/rows.json').filter((r) => !r.suppressed);
  for (const r of served.sample(naep, 18, 7)) {
    const [, gr, subj] = r.indicator_id.match(/grade(\d)_(math|reading)/);
    const d = await http.get('https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx', { params: { type: 'data', subject: subj === 'math' ? 'mathematics' : 'reading', grade: gr, subscale: subj === 'math' ? 'MRPCM' : 'RRPCM', variable: r.race_group === 'all' ? 'TOTAL' : 'SDRACE', jurisdiction: 'NE', stattype: 'MN:MN', Year: r.year }, noCache: true, timeoutMs: 60000 });
    const lab = { white: 'white', black: 'black', hispanic: 'hispanic', aian: 'american indian/alaska native', multiracial: 'two or more races', all: 'all students' }[r.race_group];
    const x = d.result.find((q) => String(q.varValueLabel).toLowerCase() === lab);
    res.naep.push({ id: r.indicator_id, race: r.race_group, year: r.year, pkg: r.value, live: x && x.value, ok: !!x && Math.abs(x.value - r.value) < 1e-6 });
  }
  const sc = rj('scorecard_completion_years/rows.json').filter((r) => r.geography_level === 'state');
  const KEY = { white: 'white', black: 'black', hispanic: 'hispanic', asian: 'asian', aian: 'aian', nhpi: 'nhpi', multiracial: '2ormore' };
  for (const r of sc) {
    const y = r.year, k = r.race_group === 'all' ? 'nt' : '_' + KEY[r.race_group];
    const rt = `${y}.completion.completion_rate_4yr_150${k}`, ch = `${y}.completion.completion_cohort_4yr_150${k}`;
    const d = await http.get('https://api.data.gov/ed/collegescorecard/v1/schools.json', { params: { 'school.state': 'NE', per_page: 100, fields: `id,${rt},${ch}` }, secretParam: ['api_key', 'DATA_GOV_API_KEY'], noCache: true });
    let w = 0, c = 0; for (const s of d.results) { if (s[rt] != null && s[ch] != null && s[ch] >= 30) { w += s[rt] * s[ch]; c += s[ch]; } }
    const v = c >= 30 ? Number(((w / c) * 100).toFixed(1)) : null; res.scorecard.push({ year: y, race: r.race_group, pkg: r.value, live: v, ok: v === r.value });
  }
  const ccd = rj('ccd_enrollment_2024/rows.json').filter((r) => r.geography_level === 'county' && r.indicator_id === 'ccd_enrollment_students' && r.race_group === 'all');
  const pg = async (url, params) => { const out = []; let u = url, p = { ...params }; for (let g = 0; g < 30 && u; g++) { const d = await http.get(u, { params: p, noCache: true, timeoutMs: 180000 }); out.push(...d.results); u = d.next || null; p = {}; } return out; };
  const dirAll = await pg('https://educationdata.urban.org/api/v1/schools/ccd/directory/2024/', { fips: 31, per_page: 1500 });
  const enrAll = await pg('https://educationdata.urban.org/api/v1/schools/ccd/enrollment/2024/grade-99/race/', { fips: 31, race: 99, per_page: 1500 });
  for (const r of served.sample(ccd, 15, 11)) {
    const ids = new Set(dirAll.filter((s) => String(s.county_code) === r.geography_id).map((s) => s.ncessch));
    let n = 0; for (const e of enrAll) if (ids.has(e.ncessch) && e.enrollment >= 0) n += e.enrollment;
    res.ccd.push({ county: r.geography_id, pkg: r.value, live: n, ok: n === r.value });
  }
  const all = [...res.naep, ...res.scorecard, ...res.ccd];
  fs.writeFileSync(path.join(OUT_ROOT, 'naep_state_race_history', 'validation_live_recheck.json'), JSON.stringify({ checked: res.naep.length, mismatches: res.naep.filter((x) => !x.ok), cells: res.naep }, null, 1));
  fs.writeFileSync(path.join(OUT_ROOT, 'scorecard_completion_years', 'validation_live_recheck.json'), JSON.stringify({ checked: res.scorecard.length, mismatches: res.scorecard.filter((x) => !x.ok), cells: res.scorecard }, null, 1));
  fs.writeFileSync(path.join(OUT_ROOT, 'ccd_enrollment_2024', 'validation_live_recheck.json'), JSON.stringify({ checked: res.ccd.length, mismatches: res.ccd.filter((x) => !x.ok), cells: res.ccd }, null, 1));
  console.log('naep', res.naep.length, res.naep.filter((x) => !x.ok).length, 'scorecard', res.scorecard.length, res.scorecard.filter((x) => !x.ok).length, 'ccd', res.ccd.length, res.ccd.filter((x) => !x.ok).length);
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
