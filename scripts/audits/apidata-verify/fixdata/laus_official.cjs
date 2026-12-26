'use strict';
/** Package bls_laus_2010_2014_2025: BLS LAUS OFFICIAL annual averages (not monthly-derived) for state + 93 counties, 2010-2014 and 2025.
 *  Sources: county = www.bls.gov/lau/laucnty<YY>.xlsx (annual-average table); state = download.bls.gov/pub/time.series/la/la.data.2.AllStatesU series LAUST31..., period M13 (annual average, not seasonally adjusted).
 *  Same ids/units as bls_laus.py (unemployment rate percent 1 dp; labor force count). Also writes rows_replace_served.json with served 2015-2024 cells that differ from the official value. */
const fs = require('fs'); const path = require('path'); const cp = require('child_process');
const X = require('./census_bls_common.cjs');
const DIR = path.join(X.http.CACHE_DIR, 'bls_annual');
const UA = { 'User-Agent': 'stat-accuracy-audit/1.0 (research)' };
async function ensure(url, file) { const p = path.join(DIR, file); if (fs.existsSync(p)) return p; const c = new AbortController(); setTimeout(() => c.abort(), 110000); const r = await fetch(url, { headers: UA, signal: c.signal }); if (r.status !== 200) throw new Error(url + ' ' + r.status); fs.writeFileSync(p, Buffer.from(await r.arrayBuffer())); await new Promise((r2) => setTimeout(r2, 1500)); return p; }
(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const NEW_YEARS = [2025, 2014, 2013, 2012, 2011, 2010]; const ALL = [];
  for (let y = 2010; y <= 2025; y++) { await ensure(`https://www.bls.gov/lau/laucnty${String(y).slice(2)}.xlsx`, `laucnty${String(y).slice(2)}.xlsx`); ALL.push(y); }
  const stF = await ensure('https://download.bls.gov/pub/time.series/la/la.data.2.AllStatesU', 'la.data.2.AllStatesU.txt');
  const jsonOut = path.join(DIR, 'laus_annual_ne.json');
  cp.execFileSync('python', ['-I', path.join(__dirname, 'laus_annual_extract.py'), DIR, jsonOut], { stdio: 'inherit' });
  const co = JSON.parse(fs.readFileSync(jsonOut, 'utf8')); const st = {};
  for (const l of fs.readFileSync(stF, 'utf8').split(/\r?\n/)) { const f = l.split('\t').map((s) => s.trim()); if (/^LAUST3100000000000(03|05|04|06)$/.test(f[0]) && f[2] === 'M13') ((st[f[1]] ||= {})[f[0].slice(-2)] = Number(f[3])); }
  const mk = (id, lvl, gid, y, v, num, den) => X.mk(id, lvl, gid, 'all', y, v, { vintage: y, reason: 'not_published', numerator: num, denominator: den,
    source: lvl === 'state' ? 'BLS LAUS annual average, not seasonally adjusted (download.bls.gov/pub/time.series/la/la.data.2.AllStatesU, series LAUST31..., period M13)' : `BLS LAUS county annual averages (www.bls.gov/lau/laucnty${String(y).slice(2)}.xlsx)`,
    flag: 'bls_official_annual_average;numerator=unemployed;denominator=labor_force' });
  const build = (years) => { const rows = [];
    for (const y of years) {
      const s = st[String(y)]; rows.push(mk('bls_laus_unemployment_rate', 'state', '31', y, s['03'], s['04'], s['06']), mk('bls_laus_labor_force', 'state', '31', y, s['06'], null, null));
      for (const c of X.served.NE_COUNTIES) { const o = co[String(y)][c]; if (!o) throw new Error('missing county ' + c + ' ' + y); rows.push(mk('bls_laus_unemployment_rate', 'county', c, y, Number(o.rate), Number(o.unemp), Number(o.lf)), mk('bls_laus_labor_force', 'county', c, y, Number(o.lf), null, null)); }
    } return rows; };
  const add = build(NEW_YEARS);
  add.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id));
  // served 2015-2024 cells that differ from the official annual average
  const repl = [];
  for (const r of build(ALL.filter((y) => y >= 2015 && y <= 2024))) {
    const sv = X.servedValue ? null : null; const s = X.served.loadServed(r.geography_level, r.geography_id).rows.find((x) => x.indicator_id === r.indicator_id && x.race === 'all' && Number(x.year) === r.year);
    if (!s || s.value === null) continue; const tol = r.indicator_id === 'bls_laus_labor_force' ? 1 : 0.1001;
    if (Math.abs(s.value - r.value) > tol) { r.quality_flag += `;served_value_${s.value}_monthly_derived`; repl.push(r); }
  }
  console.log('add', add.length, 'dups', X.dupCheck(add), X.summarize(add), 'replace candidates', repl.length, repl.map((r) => `${r.geography_id}/${r.year}/${r.indicator_id.slice(9, 12)}:${r.quality_flag.split('served_value_')[1]}->${r.value}`).join(' '));
  const have = X.servedKeys(['bls_laus_unemployment_rate', 'bls_laus_labor_force']);
  const key = (r) => [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|');
  const over = add.filter((r) => have.has(key(r))); const fresh = add.filter((r) => !have.has(key(r)));
  console.log('2025 official rows that REPLACE served suppressed-null cells:', over.length, '| new cells:', fresh.length);
  for (const r of over) r.quality_flag += ';replaces_served_null_source_month_missing_2025_10';
  X.writePackage('bls_laus_2010_2014_2025', { 'rows.json': fresh, 'rows_replace_served.json': [...over, ...repl] });
  console.log('KB new', X.kbEstimate(fresh), 'KB replace (size-neutral)');
})().catch((e) => { console.error(e); process.exit(1); });
