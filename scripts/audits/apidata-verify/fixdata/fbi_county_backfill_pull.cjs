'use strict';
/**
 * stat-apidata-fixdata (justice family): pull FBI CDE per-agency data for the BACK-FILL pooled windows 2011-2015 and 2006-2010
 * (continuing the served 5-year scheme 2016-2020 / 2021-2025 backwards). Keyless host https://cde.ucr.cjis.gov/LATEST
 * (same backend as the api.usa.gov gateway; no key is used or written). Uses lib/http.cjs (cached, rate-limited to <=4 req/s overall:
 * every call is serialised through one 260 ms gate here, with 3 workers overlapping latency).
 * Agency -> county mapping: the SAME as the shipped pipeline (scripts/data-pull/.cache/justice/fbi_agency.json: single-county agencies,
 * tribal police Omaha/Winnebago -> Thurston 31173 and Santee -> Knox 31107).
 * Output: <CACHE_DIR>/justice_backfill/pull_<phase>.json  (key-free).
 * Usage: node fbi_county_backfill_pull.cjs [all|shr|offense]
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const B = 'https://cde.ucr.cjis.gov/LATEST';
const WINDOWS = { '2011-2015': ['01-2011', '12-2015'], '2006-2010': ['01-2006', '12-2010'] };
const IDS = [11, 12, 30, 50, 55, 60, 70, 90, 150, 152, 153, 154, 155, 157, 158, 159, 160, 220, 230, 260, 290];
const OUT = path.join(http.CACHE_DIR, 'justice_backfill'); fs.mkdirSync(OUT, { recursive: true });
const meta = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'scripts', 'data-pull', '.cache', 'justice', 'fbi_agency.json'), 'utf8')).agencies;
const oris = Object.keys(meta).filter((o) => meta[o].fips);

let gate = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const crypto = require('crypto');
function isCached(url, params) { // mirrors lib/http.cjs cache naming so cache hits skip the network gate
  const u = new URL(url); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  const h = crypto.createHash('sha1').update(u.toString() + '\n').digest('hex');
  return fs.existsSync(path.join(http.CACHE_DIR, `${u.toString().split('/')[2].replace(/[^a-z0-9]+/gi, '_')}_${h}.json`));
}
async function call(url, params) {
  if (isCached(url, params)) return http.get(url, { params });
  let last;
  for (let a = 0; a < 6; a++) {
    const p = gate.then(() => sleep(350)); gate = p; await p; // network calls start >=350 ms apart (<3 req/s overall)
    try { return await http.get(url, { params, timeoutMs: 180000, retries: 3 }); } catch (e) {
      last = e;
      if (/HTTP 40[0-4]/.test(e.message) && !/403/.test(e.message)) throw e; // real client errors stop
      await sleep(15000 * (a + 1)); // 403 from the gateway under load / network blip: back off and retry
    }
  }
  throw last;
}
async function pool(jobs, worker, n = 3, label = '') {
  const out = new Array(jobs.length); let i = 0, done = 0, errs = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < jobs.length) {
      const k = i++;
      try { out[k] = { ok: true, v: await worker(jobs[k]) }; } catch (e) { errs++; out[k] = { ok: false, e: String(e.message).slice(0, 120) }; }
      if (++done % 200 === 0) console.log(label, done, '/', jobs.length, 'errs', errs);
    }
  }));
  return out;
}
const save = (name, obj) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj));

async function phaseAll() {
  const jobs = []; for (const o of oris) for (const w of Object.keys(WINDOWS)) jobs.push([o, w]);
  const res = await pool(jobs, async ([o, w]) => { const [f, t] = WINDOWS[w]; const d = await call(`${B}/arrest/agency/${o}/all`, { type: 'totals', from: f, to: t }); return { race: d['Arrestee Race'], sex: d['Arrestee Sex'] }; }, 2, 'all');
  const data = {}; const errors = [];
  jobs.forEach(([o, w], k) => { if (res[k].ok) (data[o] ||= {})[w] = res[k].v; else errors.push([o, w, res[k].e]); });
  save('pull_all.json', { pulled_at: new Date().toISOString(), windows: WINDOWS, data, errors });
  console.log('all done; errors', errors.length);
  return data;
}
async function phaseShr() {
  const jobs = []; for (const k of ['shr', 'hate-crime']) for (const o of oris) for (const w of Object.keys(WINDOWS)) jobs.push([k, o, w]);
  const res = await pool(jobs, async ([k, o, w]) => {
    const [f, t] = WINDOWS[w]; const d = await call(`${B}/${k}/agency/${o}`, { type: 'totals', from: f, to: t });
    if (k === 'shr') return { victim_race: d.victim.race, victim_ethnicity: d.victim.ethnicity, offender_race: d.offender.race, offender_ethnicity: d.offender.ethnicity };
    return { offender_race: d.bias_section.offender_race, offender_ethnicity: d.bias_section.offender_ethnicity, bias: d.incident_section.bias };
  }, 2, 'shr');
  const data = {}; const errors = [];
  jobs.forEach(([k, o, w], i) => { if (res[i].ok) ((data[o] ||= {})[w] ||= {})[k] = res[i].v; else errors.push([k, o, w, res[i].e]); });
  save('pull_shr_hate.json', { pulled_at: new Date().toISOString(), windows: WINDOWS, data, errors });
  console.log('shr/hate done; errors', errors.length);
}
async function phaseOffense() {
  const all = JSON.parse(fs.readFileSync(path.join(OUT, 'pull_all.json'), 'utf8')).data;
  const jobs = [];
  for (const o of oris) for (const w of Object.keys(WINDOWS)) { const r = all[o]?.[w]?.race; if (!r || Object.values(r).reduce((a, b) => a + (b || 0), 0) === 0) continue; for (const i of IDS) jobs.push([o, w, i]); }
  console.log('offense jobs', jobs.length);
  const res = await pool(jobs, async ([o, w, i]) => { const [f, t] = WINDOWS[w]; const d = await call(`${B}/arrest/agency/${o}/${i}`, { type: 'totals', from: f, to: t }); return d['Arrestee Race']; }, 2, 'offense');
  const data = {}; const errors = [];
  jobs.forEach(([o, w, i], k) => { if (res[k].ok) (((data[o] ||= {})[w] ||= {})[i] = res[k].v); else errors.push([o, w, i, res[k].e]); });
  save('pull_offense.json', { pulled_at: new Date().toISOString(), windows: WINDOWS, data, errors });
  console.log('offense done; errors', errors.length);
}
async function phaseMonths() { // per-agency MONTHLY arrest counts (type=counts) for all four 5-year windows -> reporting-completeness flags
  const W4 = { '2006-2010': ['01-2006', '12-2010'], '2011-2015': ['01-2011', '12-2015'], '2016-2020': ['01-2016', '12-2020'], '2021-2025': ['01-2021', '12-2025'] };
  const jobs = []; for (const o of oris) for (const w of Object.keys(W4)) jobs.push([o, w]);
  const res = await pool(jobs, async ([o, w]) => { const [f, t] = W4[w]; const d = await call(`${B}/arrest/agency/${o}/all`, { type: 'counts', from: f, to: t });
    const act = d.actuals || {}; const k = Object.keys(act).find((x) => /Arrests$/.test(x) && !/^(Nebraska|United States)/.test(x)); const m = k ? act[k] : {}; return Object.fromEntries(Object.entries(m).filter(([mm]) => /^\d\d-\d{4}$/.test(mm))); }, 2, 'months');
  const data = {}; const errors = [];
  jobs.forEach(([o, w], i) => { if (res[i].ok) (data[o] ||= {})[w] = res[i].v; else errors.push([o, w, res[i].e]); });
  save('pull_months.json', { pulled_at: new Date().toISOString(), data, errors }); console.log('months done; errors', errors.length);
}
(async () => {
  const ph = process.argv[2] || 'all';
  if (ph === 'all') await phaseAll(); else if (ph === 'shr') await phaseShr(); else if (ph === 'offense') await phaseOffense(); else if (ph === 'months') await phaseMonths();
})().catch((e) => { console.error('FAILED', http.redact(e.message)); process.exit(1); });
