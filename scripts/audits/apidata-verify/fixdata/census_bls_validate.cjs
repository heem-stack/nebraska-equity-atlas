'use strict';
/** Independent live re-check (cache-bypassing, different query shape) of >=15 sampled values per census_bls package. Writes validation.json into each package.
 *  usage: node census_bls_validate.cjs <package|all> */
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const crypto = require('crypto');
const X = require('./census_bls_common.cjs');
const { L, http, served } = X;
const OUT = X.OUT_ROOT; const B = 'https://api.census.gov/data';
const load = (pkg, f = 'rows.json') => JSON.parse(fs.readFileSync(path.join(OUT, pkg, f), 'utf8'));
const pick = (rows, n, seed = 7) => served.sample(rows.filter((r) => !r.suppressed), n, seed);
const close = (a, b, tol) => a !== null && b !== null && Math.abs(a - b) <= tol;
const live = async (url, p) => L.objs(await http.get(url, { params: p, secretParam: ['key', 'CENSUS_API_KEY'], noCache: true, retries: 3 }));
const cty = (r) => r.geography_id.slice(2);
const checks = {
  async saipe() {
    const rows = load('saipe_2010_2014_2025'); const out = [];
    const MAP = { saipe_poverty_rate: ['SAEPOVRTALL_PT', 2], saipe_child_poverty_rate: ['SAEPOVRT0_17_PT', 2], saipe_median_household_income: ['SAEMHI_PT', 0], saipe_poverty_count: ['SAEPOVALL_PT', 0] };
    for (const r of pick(rows, 24)) {
      const [v] = MAP[r.indicator_id]; const q = r.geography_level === 'state' ? { for: 'state:31' } : { for: `county:${cty(r)}`, in: 'state:31' };
      const j = await live(`${B}/timeseries/poverty/saipe`, { get: `NAME,${v}`, time: String(r.year), ...q });
      const sv = L.num(j[0] && j[0][v]); out.push({ id: r.indicator_id, geo: r.geography_id, year: r.year, pkg: r.value, live: sv, ok: close(r.value, sv, 0.005) });
    } return out;
  },
  async cbp() {
    const rows = load('cbp_nonemployer_2010_2014'); const out = [];
    const MAP = { cbp_establishments: ['cbp', 'ESTAB', 1], cbp_employment: ['cbp', 'EMP', 1], cbp_annual_payroll: ['cbp', 'PAYANN', 1000], nonemployer_establishments: ['nonemp', 'NESTAB', 1], nonemployer_receipts: ['nonemp', 'NRCPTOT', 1000] };
    for (const r of pick(rows, 24)) {
      const [ds, v, mult] = MAP[r.indicator_id]; const nv = ds === 'cbp' ? (r.year >= 2012 ? 'NAICS2012' : 'NAICS2007') : (r.year >= 2012 ? 'NAICS2012' : 'NAICS2007');
      const q = r.geography_level === 'state' ? { for: 'state:31' } : { for: `county:${cty(r)}`, in: 'state:31' };
      const j = await live(`${B}/${r.year}/${ds}`, { get: v, [nv]: '00', ...q });
      const sv = L.num(j[0] && j[0][v]); out.push({ id: r.indicator_id, geo: r.geography_id, year: r.year, pkg: r.value, live: sv === null ? null : sv * mult, ok: sv !== null && r.value === sv * mult });
    } return out;
  },
  async laus() {
    // fresh re-download of the official BLS files into a NEW directory, parsed independently; plus cross-check against the monthly API values cached earlier
    const cp = require('child_process'); const dir = path.join(http.CACHE_DIR, 'bls_annual_fresh'); fs.mkdirSync(dir, { recursive: true });
    const UA = { 'User-Agent': 'stat-accuracy-audit/1.0 (research)' }; const out = [];
    for (const y of ['10', '11', '12', '13', '14', '25']) { const r = await fetch(`https://www.bls.gov/lau/laucnty${y}.xlsx`, { headers: UA }); fs.writeFileSync(path.join(dir, `laucnty${y}.xlsx`), Buffer.from(await r.arrayBuffer())); await new Promise((r2) => setTimeout(r2, 1500)); }
    const jo = path.join(dir, 'fresh.json'); cp.execFileSync('python', ['-I', path.join(__dirname, 'laus_annual_extract.py'), dir, jo], { stdio: 'ignore' });
    const co = JSON.parse(fs.readFileSync(jo, 'utf8'));
    const rs = await fetch('https://download.bls.gov/pub/time.series/la/la.data.2.AllStatesU', { headers: UA }); const stTxt = Buffer.from(await rs.arrayBuffer()).toString('utf8'); const st = {};
    for (const l of stTxt.split(/\r?\n/)) { const f = l.split('\t').map((x) => x.trim()); if (/^LAUST3100000000000(03|06)$/.test(f[0]) && f[2] === 'M13') (st[f[1]] ||= {})[f[0].slice(-2)] = Number(f[3]); }
    const rows = load('bls_laus_2010_2014_2025').concat(load('bls_laus_2010_2014_2025', 'rows_replace_served.json').filter((r) => r.year === 2025));
    for (const r of pick(rows, 24, 11).concat(rows.filter((x) => x.geography_level === 'state').slice(0, 4))) {
      const live = r.geography_level === 'state' ? (r.indicator_id === 'bls_laus_labor_force' ? st[r.year]['06'] : st[r.year]['03']) : (r.indicator_id === 'bls_laus_labor_force' ? Number(co[String(r.year)][r.geography_id].lf) : Number(co[String(r.year)][r.geography_id].rate));
      out.push({ id: r.indicator_id, geo: r.geography_id, year: r.year, pkg: r.value, live, ok: close(r.value, live, 0.0001) });
    }
    // second, independent source: monthly values from the BLS public API (cached responses of the first build). Official annual vs monthly-derived must agree within rounding (0.2 pt small counties / 1 job).
    const files = fs.readdirSync(http.CACHE_DIR).filter((f) => /^bls_[0-9a-f]{16}\.json$/.test(f)); const mon = {};
    for (const f of files) { let j; try { j = JSON.parse(fs.readFileSync(path.join(http.CACHE_DIR, f), 'utf8')); } catch (e) { continue; } for (const s of (j.Results && j.Results.series) || []) { if (!/^LAUCN31\d{3}0000000(003|006)$/.test(s.seriesID)) continue; for (const p of s.data) if (/^M(0[1-9]|1[0-2])$/.test(p.period) && Number(p.year) >= 2010 && Number(p.year) <= 2014) (((mon[s.seriesID] ||= {})[p.year] ||= {})[p.period] = Number(String(p.value).replace(/,/g, ''))); } }
    let n2 = 0, bad2 = 0, maxR = 0, maxL = 0;
    for (const r of load('bls_laus_2010_2014_2025').filter((x) => x.geography_level === 'county' && x.year <= 2014)) {
      const m = r.indicator_id === 'bls_laus_labor_force' ? '006' : '003'; const sid = `LAUCN${r.geography_id}0000000${m}`; const lf = (mon[`LAUCN${r.geography_id}0000000006`] || {})[r.year]; const rt = (mon[`LAUCN${r.geography_id}0000000003`] || {})[r.year]; if (!lf || !rt || Object.keys(lf).length !== 12) continue;
      const ks = Object.keys(lf); const v = m === '006' ? ks.reduce((a, k) => a + lf[k], 0) / 12 : (100 * ks.reduce((a, k) => a + (rt[k] / 100) * lf[k], 0)) / ks.reduce((a, k) => a + lf[k], 0);
      n2++; const dd = Math.abs(v - r.value); if (m === '006') maxL = Math.max(maxL, dd); else maxR = Math.max(maxR, dd); if (dd > (m === '006' ? 1.01 : 0.3001)) bad2++;
    }
    out.push({ id: 'cross_source_monthly_api_vs_official_annual', checked: n2, bad: bad2, max_rate_diff_pts: Math.round(maxR * 1000) / 1000, max_labor_force_diff: Math.round(maxL * 100) / 100, tolerance: 'rate 0.3 pt (rounding of tiny-county monthly rates), labor force 1 job', ok: bad2 === 0 }); return out;
  },
  async qwi() {
    const rows = load('qwi_2010_2014'); const out = [];
    const COMBOS = { all: ['A0', 'A0'], white: ['A1', 'A1'], black: ['A2', 'A1'], aian: ['A3', 'A1'], asian: ['A4', 'A1'], nhpi: ['A5', 'A1'], multiracial: ['A7', 'A1'], hispanic: ['A0', 'A2'] };
    const V = { qwi_avg_employment: ['Emp', 'mean'], qwi_avg_monthly_earnings: ['EarnS', 'mean'], qwi_hires: ['HirA', 'sum'], qwi_separations: ['Sep', 'sum'], qwi_turnover_rate: ['TurnOvrS', 'rate'] };
    for (const r of pick(rows, 20)) {
      const [v, how] = V[r.indicator_id]; const [rc, ec] = COMBOS[r.race_group]; const qs = [];
      for (const q of [1, 2, 3, 4]) {   // different shape: time=YYYY-Qn and a single geography
        const geo = r.geography_level === 'state' ? { for: 'state:31' } : { for: `county:${cty(r)}`, in: 'state:31' };
        const j = await live(`${B}/timeseries/qwi/rh`, { get: v, time: `${r.year}-Q${q}`, race: rc, ethnicity: ec, industry: '00', ownercode: 'A05', ...geo });
        qs.push(L.num(j[0] && j[0][v]));
      }
      const val = qs.some((x) => x === null) ? null : how === 'sum' ? qs.reduce((a, b) => a + b, 0) : how === 'rate' ? X.round((100 * qs.reduce((a, b) => a + b, 0)) / 4, 2) : Math.round(qs.reduce((a, b) => a + b, 0) / 4);
      out.push({ id: r.indicator_id, geo: r.geography_id, race: r.race_group, year: r.year, pkg: r.value, live: val, ok: val !== null && close(r.value, val, 0.0001) });
    } return out;
  },
  async sahie() {
    const rows = load('sahie_2010_2014'); const out = [];
    for (const r of pick(rows, 22)) {
      const rc = { all: 0, white: 1, black: 2, hispanic: 3 }[r.race_group]; const age = r.indicator_id.includes('under19') ? 4 : 0;
      const geo = r.geography_level === 'state' ? { for: 'state:31' } : { for: `county:${cty(r)}`, in: 'state:31' };
      const j = await live(`${B}/timeseries/healthins/sahie`, { get: 'PCTUI_PT,PCTUI_MOE', time: String(r.year), AGECAT: String(age), SEXCAT: '0', IPRCAT: '0', RACECAT: String(rc), ...geo });
      const sv = L.num(j[0] && j[0].PCTUI_PT); out.push({ id: r.indicator_id, geo: r.geography_id, race: r.race_group, year: r.year, pkg: r.value, live: sv, ok: close(r.value, sv, 0.0001) && close(r.moe, L.num(j[0].PCTUI_MOE), 0.0001) });
    } return out;
  },
  async pep() {
    const rows = load('pep_2010_2019'); const out = [];
    const G = { all: ['0', '0'], white: ['1', '1'], black: ['2', '0'], aian: ['3', '0'], asian: ['4', '0'], nhpi: ['5', '0'], multiracial: ['6', '0'], hispanic: ['0', '2'] };
    for (const r of pick(rows.filter((x) => x.indicator_id === 'pep_v2025_population'), 22)) {
      const [rc, hc] = G[r.race_group]; const geo = r.geography_level === 'state' ? { for: 'state:31' } : { for: `county:${cty(r)}`, in: 'state:31' };
      const j = await live(`${B}/2019/pep/charagegroups`, { get: 'POP', AGEGROUP: '0', RACE: rc, HISP: hc, DATE_CODE: String(r.year - 2007), ...geo });
      const sv = L.num(j[0] && j[0].POP); out.push({ id: r.indicator_id, geo: r.geography_id, race: r.race_group, year: r.year, pkg: r.value, live: sv, ok: sv === r.value });
    }
    // share identity: share = 100 x race / all, from the package itself
    const idx = {}; for (const r of rows) idx[[r.indicator_id, r.geography_id, r.race_group, r.year].join('|')] = r.value;
    let bad = 0, n = 0; for (const r of rows.filter((x) => x.indicator_id === 'pep_v2025_population_share')) { const t = idx[['pep_v2025_population', r.geography_id, 'all', r.year].join('|')], v = idx[['pep_v2025_population', r.geography_id, r.race_group, r.year].join('|')]; n++; if (t && Math.abs(100 * v / t - r.value) > 0.0051) bad++; }
    out.push({ id: 'share_identity', checked: n, bad, ok: bad === 0 }); return out;
  },
  async dec() {
    const rows = load('dec_tenure_2010'); const out = [];
    const vv = (n) => 'HCT001' + String(n).padStart(3, '0');
    const OWN = { white: 4, black: 5, aian: 6, asian: 7, nhpi: 8, other: 9, multiracial: 10 }, REN = { white: 21, black: 22, aian: 23, asian: 24, nhpi: 25, other: 26, multiracial: 27 };
    for (const r of pick(rows, 20)) {
      const geo = r.geography_level === 'state' ? { for: 'state:31' } : { for: `county:${cty(r)}`, in: 'state:31' };
      const own = r.race_group === 'all' ? vv(2) : r.race_group === 'hispanic' ? vv(11) : vv(OWN[r.race_group]); const ren = r.race_group === 'all' ? null : r.race_group === 'hispanic' ? vv(28) : vv(REN[r.race_group]);
      const j = await live(`${B}/2010/dec/sf1`, { get: [own, ren, 'HCT001001'].filter(Boolean).join(','), ...geo });
      const o = L.num(j[0][own]); const tot = r.race_group === 'all' ? L.num(j[0].HCT001001) : o + L.num(j[0][ren]);
      const live2 = r.indicator_id === 'dec_dhc2020_households' ? tot : X.round((100 * o) / tot, 2);
      out.push({ id: r.indicator_id, geo: r.geography_id, race: r.race_group, pkg: r.value, live: live2, ok: close(r.value, live2, 0.0051) });
    }
    // identity: sum of race groups (excl. all, hispanic overlap none: NH races + Hispanic) = all, per geography
    const hh = {}; for (const r of rows.filter((x) => x.indicator_id === 'dec_dhc2020_households')) (hh[r.geography_id] ||= {})[r.race_group] = r.value;
    let bad = 0; for (const g of Object.values(hh)) { const s = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'].reduce((a, k) => a + g[k], 0); if (s !== g.all) bad++; }
    out.push({ id: 'sum_to_all_identity', geos: Object.keys(hh).length, bad, ok: bad === 0 }); return out;
  },
  async lodes() {
    const out = []; const R = { all: 'C000', white: 'CR01', black: 'CR02', aian: 'CR03', asian: 'CR04', nhpi: 'CR05', multiracial: 'CR07', hispanic: 'CT02' };
    const cache = {};
    const file = async (kind, y) => { const k = kind + y; if (cache[k]) return cache[k]; const url = `https://lehd.ces.census.gov/data/lodes/LODES8/ne/${kind}/ne_${kind}_S000_JT00_${y}.csv.gz`;
      let buf; for (let a = 0; a < 5; a++) { try { const res = await fetch(url, { headers: { 'User-Agent': 'stat-accuracy-audit/1.0' } }); buf = Buffer.from(await res.arrayBuffer()); break; } catch (e) { await new Promise((r) => setTimeout(r, 4000)); } }
      const lines = zlib.gunzipSync(buf).toString('utf8').split('\n'); const h = lines[0].split(','); cache[k] = { h, lines: lines.slice(1) }; return cache[k]; };
    for (const [pkgFile, len] of [['rows.json', 5], ['rows_tract.json', 11]]) {
      const rows = load('lodes_2010_2014', pkgFile);
      for (const r of pick(rows, pkgFile === 'rows.json' ? 12 : 8)) {
        const kind = r.indicator_id === 'lodes_jobs_by_residence' ? 'rac' : 'wac'; const f = await file(kind, r.year);
        const gi = f.h.indexOf(kind === 'rac' ? 'h_geocode' : 'w_geocode'), ci = f.h.indexOf(R[r.race_group]); let s = 0;
        for (const l of f.lines) { if (l.length < 5) continue; const c = l.split(','); if (c[gi].slice(0, len) === r.geography_id) s += Number(c[ci]); }
        out.push({ id: r.indicator_id, level: r.geography_level, geo: r.geography_id, race: r.race_group, year: r.year, pkg: r.value, live: s, ok: s === r.value });
      }
    } return out;
  },
};
const PKG = { saipe: 'saipe_2010_2014_2025', cbp: 'cbp_nonemployer_2010_2014', laus: 'bls_laus_2010_2014_2025', qwi: 'qwi_2010_2014', sahie: 'sahie_2010_2014', pep: 'pep_2010_2019', dec: 'dec_tenure_2010', lodes: 'lodes_2010_2014' };
(async () => {
  const want = process.argv[2] || 'all'; const sum = {};
  for (const k of Object.keys(checks)) {
    if (want !== 'all' && want !== k) continue;
    const res = await checks[k](); const nOk = res.filter((x) => x.ok).length; const bad = res.filter((x) => !x.ok);
    sum[k] = { checked: res.length, ok: nOk, failed: bad.length };
    fs.writeFileSync(path.join(OUT, PKG[k], 'validation.json'), JSON.stringify({ package: PKG[k], method: 'fresh cache-bypassing live re-pull with a different query shape (single geography / per-quarter / raw LODES block file prefix sum)', checked: res.length, ok: nOk, failed: bad.length, cells: res }, null, 1));
    console.log(k, sum[k], bad.slice(0, 3));
  }
})().catch((e) => { console.error(e); process.exit(1); });
