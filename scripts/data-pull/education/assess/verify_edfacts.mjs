// Independent re-aggregation (Node; different implementation from build_edfacts.py) of the EDFacts assessment and graduation geography files.
// Re-reads the RAW cached Urban Institute responses, rebuilds every geography cell, and compares with the staged files cell by cell.
// Also: seeded random sample (seed 20261224) of >= 300 cells reported separately.  Usage: node verify_edfacts.mjs
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const ROOT = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'; const DATA = ROOT + '/public/data/';
const EDF = 'C:/Users/meeha/gate-scratch/source-cache/edfacts/'; const CCD = ROOT + '/scripts/data-pull/.cache/ccd/';
const B = 'https://educationdata.urban.org/api/v1/';
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const rj = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
function raw(route) { const f = EDF + sha1(`${B}${route}?fips=31`) + '.cache.json'; if (!fs.existsSync(f)) return null; const c = rj(f); return c.status === 200 ? JSON.parse(c.text).results : null; }
function pages(first) { const out = []; let u = first; for (let g = 0; u && g < 60; g++) { let f = CCD + sha1(u) + '.json', j; if (fs.existsSync(f)) j = rj(f); else { f = EDF + sha1(u) + '.cache.json'; if (!fs.existsSync(f)) return out.length ? out : null; j = JSON.parse(rj(f).text); } out.push(...j.results); u = j.next; } return out; }
const dirCache = new Map();
function dir(y) { if (!dirCache.has(y)) { let r = null; for (const q of ['&per_page=10000', '&per_page=1500']) { r = pages(`${B}schools/ccd/directory/${y}/?fips=31${q}`); if (r) break; } if (!r) r = raw(`schools/ccd/directory/${y}/`); dirCache.set(y, new Map((r ?? []).map((d) => [d.ncessch, d]))); } return dirCache.get(y); }
function dirFor(n, y) { const d = dir(y); if (d.has(n)) return d.get(n); for (const yy of [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2009].sort((a, b) => Math.abs(a - y) - Math.abs(b - y))) { if (yy === y) continue; const dd = dir(yy); if (dd.has(n)) return dd.get(n); } return null; }
const bridge = rj(DATA + 'geo_place_bridge.json'); const placeBy = new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b]));
const zset = new Set(rj(DATA + 'geo_zip_crosswalk.json').zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
const RACE = { 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
function grp(x) {
  if (x.race !== 99) return RACE[x.race] ?? 'race' + x.race;
  if (x.sex === 1) return 'sg:male'; if (x.sex === 2) return 'sg:female';
  for (const [k, n] of [['lep', 'english_learner'], ['disability', 'disability'], ['econ_disadvantaged', 'econ_disadvantaged'], ['homeless', 'homeless'], ['migrant', 'migrant'], ['foster_care', 'foster_care'], ['military_connected', 'military_connected']]) if (x[k] === 1) return 'sg:' + n;
  return 'all';
}
function units(rec) { const u = ['state|31']; if (rec.county_code && String(rec.county_code).startsWith('31')) u.push('county|' + rec.county_code); const pb = placeBy.get(String(rec.city_location ?? '').trim().toLowerCase()); if (pb) u.push('place|' + pb.city_id); const z = String(rec.zip_location ?? '').slice(0, 5); if (zset.has(z)) u.push('zcta|' + z); return u; }
const acc = new Map();
function add(key, n, lo, hi) { let a = acc.get(key); if (!a) acc.set(key, a = { npub: 0, nsup: 0, L: 0, H: 0 }); if (n === null || n === undefined || n < 0) return;
  if (lo !== null && lo !== undefined && hi !== null && hi !== undefined && lo >= 0 && hi >= 0) { a.npub += n; a.L += n * lo; a.H += n * hi; } else if (n > 0) a.nsup += n; }
const ASS = [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2020], GR = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019];
for (const y of ASS) for (const dt of ['race', 'sex', 'special-populations']) { const rows = raw(`schools/edfacts/assessments/${y}/grade-99/${dt}/`); if (!rows) { console.log('missing', y, dt); continue; }
  for (const x of rows) { const g = grp(x); if (g === 'all' && dt !== 'race') continue; const rec = dirFor(x.ncessch, y); if (!rec) continue;
    for (const s of ['read', 'math']) { const n = x[`${s}_test_num_valid`], lo = x[`${s}_test_pct_prof_low`], hi = x[`${s}_test_pct_prof_high`]; if ((n === null || n === undefined) && (lo === null || lo === undefined)) continue;
      for (const u of units(rec)) add(`A|${s}|${u}|${g}|${y}`, n, lo, hi); } } }
for (const y of GR) { const rows = raw(`schools/edfacts/grad-rates/${y}/`); if (!rows) { console.log('missing grad', y); continue; }
  for (const x of rows) { const g = grp({ ...x, sex: 99, migrant: 99, military_connected: 99 }); const rec = dirFor(x.ncessch, y); if (!rec) continue; const n = x.cohort_num, lo = x.grad_rate_low, hi = x.grad_rate_high; if ((n === null || n === undefined) && (lo === null || lo === undefined)) continue;
    for (const u of units(rec)) add(`G|acgr|${u}|${g}|${y}`, n, lo, hi); } }
// pooled 3-collection windows (race groups only), recomputed from the same raw rows
const WA = [[2009, 2010, 2011], [2012, 2013, 2014], [2015, 2016, 2017], [2018, 2020]], WG = [[2010, 2011, 2012], [2013, 2014, 2015], [2016, 2017, 2018]];
const pacc = new Map();
for (const [k, a] of acc) { const [kind, subj, lv, gid, g, y] = k.split('|'); if (g.startsWith('sg:')) continue; const Y = Number(y);
  for (const w of (kind === 'A' ? WA : WG)) if (w.includes(Y) && w.length > 1) { const pk = `P${kind}|${subj}|${lv}|${gid}|${g}|${Math.max(...w)}`; let p = pacc.get(pk); if (!p) pacc.set(pk, p = { npub: 0, nsup: 0, L: 0, H: 0 }); p.npub += a.npub; p.nsup += a.nsup; p.L += a.L; p.H += a.H; } }
// staged cells
const files = fs.readdirSync(DATA).filter((f) => /^geo_indicators_education_assess_edfacts_(assessments|acgr)_(state|county|place|zcta)_/.test(f));
const staged = new Map(); let nstaged = 0; const stagedP = new Map();
for (const f of files) for (const r of rj(DATA + f)) { nstaged++; const id = r.indicator_id; const isCount = /_count/.test(id); const isG = id.includes('acgr'); const sgm = id.match(/_sg_(.+)$/); const g = sgm ? 'sg:' + sgm[1] : r.race_group;
  if (id.endsWith('_pooled3yr')) { const sj = isG ? 'acgr' : (id.includes('_read_') ? 'read' : 'math'); stagedP.set(`P${isG ? 'G' : 'A'}|${sj}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`, r); continue; }
  const subj = isG ? 'acgr' : (id.includes('_read_') ? 'read' : 'math'); const key = `${isG ? 'G' : 'A'}|${subj}|${r.geography_level}|${r.geography_id}|${g}|${r.year}`; staged.set(key + (isCount ? '|count' : '|pct'), r); }
let cmp = 0, bad = []; const miss = { recomputedNotStaged: 0, lowNnotWritten: 0, stagedNotRecomputed: 0 }; const per = {};
function status(a) { const N = a.npub + a.nsup; if (N === 0) return null; const lo = a.L / N, hi = (a.H + 100 * a.nsup) / N; return { N, lo, hi }; }
const keysSampled = [];
for (const [k, a] of acc) { const s = status(a); if (!s) continue; const [kind, subj, lv, gid, g, y] = k.split('|'); const isRace = !g.startsWith('sg:');
  const rp = staged.get(k + '|pct'); const lvl = k.split('|')[2];
  if (!rp) { if (s.N < 100) miss.lowNnotWritten++; else miss.recomputedNotStaged++; if (s.N >= 100) bad.push({ k, why: 'missing_staged', s }); continue; }
  cmp++; const exp = { den: s.N, lo: Math.round(s.lo * 100) / 100, hi: Math.round(s.hi * 100) / 100 };
  const wide = s.hi - s.lo > 20, lown = s.N < 100; const expSupp = lown || wide; const expVal = expSupp ? null : Math.round(((s.lo + s.hi) / 2) * 100) / 100;
  const ok = rp.denominator === exp.den && Math.abs(rp.range_low - exp.lo) < 0.011 && Math.abs(rp.range_high - exp.hi) < 0.011 && Boolean(rp.suppressed) === expSupp && (expVal === null ? rp.value === null : Math.abs(rp.value - expVal) < 0.011);
  per[lvl] = per[lvl] || { n: 0, ok: 0 }; per[lvl].n++; if (ok) per[lvl].ok++; else bad.push({ k, staged: { v: rp.value, lo: rp.range_low, hi: rp.range_high, den: rp.denominator, sup: rp.suppressed }, exp, expSupp, expVal });
  keysSampled.push(k);
  if (!k.includes('sg:') && subj !== 'acgr') { const rc = staged.get(k + '|count'); if (rc) { cmp++; per.count = per.count || { n: 0, ok: 0 }; per.count.n++; if (rc.value === s.N) per.count.ok++; else bad.push({ k: k + '|count', staged: rc.value, exp: s.N }); } }
}
for (const k of staged.keys()) { const base = k.replace(/\|(pct|count)$/, ''); if (!acc.has(base) || !status(acc.get(base))) { miss.stagedNotRecomputed++; bad.push({ k, why: 'staged_not_recomputed' }); } }
// seeded sample >= 300 cells (mulberry32, seed 20261224)
let t = 20261224 >>> 0; const rnd = () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
const pool = [...staged.keys()]; const samp = new Set(); while (samp.size < Math.min(450, pool.length)) samp.add(pool[Math.floor(rnd() * pool.length)]);
let sOk = 0, sN = 0; const badKeys = new Set(bad.map((b) => b.k)); for (const k of samp) { sN++; if (!badKeys.has(k.replace(/\|(pct|count)$/, '')) && !badKeys.has(k)) sOk++; }
let pn = 0, pok = 0; const pbad = [];
for (const [k, p] of pacc) { const s2 = status(p); if (!s2) continue; const st = stagedP.get(k); if (!st) { if (s2.N >= 10) pbad.push({ k, why: 'missing_staged' }); continue; } pn++;
  const expSupp = s2.N < 100 || s2.hi - s2.lo > 20; const ev = expSupp ? null : Math.round(((s2.lo + s2.hi) / 2) * 100) / 100;
  const ok = st.denominator === s2.N && Math.abs(st.range_low - s2.lo) < 0.011 && Math.abs(st.range_high - s2.hi) < 0.011 && Boolean(st.suppressed) === expSupp && (ev === null ? st.value === null : Math.abs(st.value - ev) < 0.011); if (ok) pok++; else pbad.push({ k, st: [st.value, st.range_low, st.range_high, st.denominator], exp: s2 }); }
for (const k of stagedP.keys()) if (!pacc.has(k)) pbad.push({ k, why: 'staged_not_recomputed' });
const out = { pooled3yr: { cells: pn, agree: pok, mismatches: pbad.length, first: pbad.slice(0, 5) }, staged_rows: nstaged, cells_compared: cmp, per_level: per, mismatches: bad.length, miss, sample: { seed: 20261224, n: sN, agree: sOk, rate: sOk / sN }, first_mismatches: bad.slice(0, 15) };
fs.writeFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/assess/verify_edfacts.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 3000));
