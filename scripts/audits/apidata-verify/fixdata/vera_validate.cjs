'use strict';
const fs = require('fs'), path = require('path'); const http = require('../lib/http.cjs'); const served = require('../lib/served.cjs');
const OUT = process.argv[2];
function parse(t) { const L = []; let r = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { r.push(f); f = ''; } else if (c === '\n') { r.push(f.replace(/\r$/, '')); L.push(r); r = []; f = ''; } else f += c; } if (f || r.length) { r.push(f); L.push(r); } return L; }
(async () => {
  const txt = await http.get('https://raw.githubusercontent.com/vera-institute/incarceration-trends/main/incarceration_trends_state.csv', { raw: true, noCache: true, headers: { 'User-Agent': 'nea-data-verify' } });
  const L = parse(txt.replace(/^\uFEFF/, '')); const h = L[0]; const ix = Object.fromEntries(h.map((c, i) => [c, i]));
  const ne = {}; for (const r of L.slice(1)) if (r[2] === 'NE') ne[r[0]] = r;
  const rows = JSON.parse(fs.readFileSync(path.join(OUT, 'rows.json'), 'utf8'));
  const st = served.loadServed('state', '31');
  let ok = 0, n = 0; const tbl = [];
  for (const r of rows) {
    if (r.indicator_id === 'criminal_justice.jail_disparity_ratio_black_white') continue;
    const k = r.race_group === 'hispanic' ? 'latinx' : r.race_group; const live = Number(ne[r.year][ix[`${k}_jail_pop_rate`]]);
    n++; if (Math.abs(live - r.value) < 1e-9) ok++;
    const s = st.rows.find((x) => x.indicator_id === r.indicator_id && x.race === r.race_group && String(x.year) === String(r.year));
    tbl.push([r.indicator_id, r.race_group, r.year, s ? +s.value.toFixed(2) : null, r.value, s ? +(s.value / r.value).toFixed(3) : null]);
  }
  console.log('live re-pull (github raw main) vs package rate rows:', ok + '/' + n);
  let rok = 0, rn = 0; for (const r of rows.filter((x) => x.indicator_id === 'criminal_justice.jail_disparity_ratio_black_white')) { rn++; const b = Number(ne[r.year][ix.black_jail_pop_rate]), w = Number(ne[r.year][ix.white_jail_pop_rate]); if (Math.abs(b / w - r.value) < 1e-3) rok++; }
  console.log('ratio rows vs live:', rok + '/' + rn);
  const rs = st.rows.filter((x) => x.indicator_id === 'criminal_justice.jail_disparity_ratio_black_white');
  console.log('ratio served vs package:'); for (const r of rows.filter((x) => x.indicator_id === 'criminal_justice.jail_disparity_ratio_black_white')) { const s = rs.find((x) => String(x.year) === String(r.year)); console.log(r.year, s ? s.value.toFixed(3) : '-', r.value); }
  fs.writeFileSync(path.join(OUT, 'served_vs_vera.csv'), 'indicator_id,race,year,served_value,vera_value,served_over_vera\n' + tbl.map((x) => x.join(',')).join('\n'));
  console.log(tbl.filter((x) => x[0] === 'criminal_justice.jail_rate_per100k_race').map((x) => x.join(' ')).join('\n'));
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
