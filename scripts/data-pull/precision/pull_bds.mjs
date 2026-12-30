// a3: Census Business Dynamics Statistics (BDS) numerators and denominators for the six rate series whose served rows lack them (work package S1).
// Route (documented): https://api.census.gov/data/timeseries/bds?get=...&for=county:*&in=state:31&YEAR=<year>  (and for=state:31)
// Definition (scripts/data-pull/econ_dev/bds.py): job rates = JOB_x / DENOM (DENOM = average of employment in t-1 and t, published);
// reallocation = (JC + JD - |NET|) / DENOM; establishment entry / exit rates = ESTABS_x / ((ESTAB_t + ESTAB_t-1) / 2).
// A pair (numerator, denominator) is staged only when 100 x num / den reproduces the SERVED rate to 3 decimals. Where it does not (BDS county counts are
// disclosure-rounded while the rate is computed from the unrounded counts; the API returns a withheld cell as 0), the cell is reported as
// source_publishes_counts_that_do_not_reproduce_the_rate and NO pair is staged (a guessed pair would be false precision).
// Output: <stage>/bds/<series>.p2v1.json, bds-summary.csv, bds-not-staged.csv, bds-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, tbl, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl } from './_lib.mjs';

const a = parseArgs();
const FILE = 'geo_indicators_econdev_bds_state_county_2010_2023.json';
const SER = {
  econdev_bds_job_creation_rate: { rate: 'JOB_CREATION_RATE', num: (c) => c.JOB_CREATION, den: (c) => c.DENOM },
  econdev_bds_job_destruction_rate: { rate: 'JOB_DESTRUCTION_RATE', num: (c) => c.JOB_DESTRUCTION, den: (c) => c.DENOM },
  econdev_bds_net_job_creation_rate: { rate: 'NET_JOB_CREATION_RATE', num: (c) => c.NET_JOB_CREATION, den: (c) => c.DENOM },
  econdev_bds_reallocation_rate: { rate: 'REALLOCATION_RATE', num: (c) => (c.JOB_CREATION + c.JOB_DESTRUCTION - Math.abs(c.NET_JOB_CREATION)), den: (c) => c.DENOM },
  econdev_bds_establishment_entry_rate: { rate: 'ESTABS_ENTRY_RATE', num: (c) => c.ESTABS_ENTRY, den: (c, l) => (l ? (c.ESTAB + l.ESTAB) / 2 : null) },
  econdev_bds_establishment_exit_rate: { rate: 'ESTABS_EXIT_RATE', num: (c) => c.ESTABS_EXIT, den: (c, l) => (l ? (c.ESTAB + l.ESTAB) / 2 : null) },
};
const ids = Object.keys(SER);
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'numerator+denominator'])), Object.fromEntries(ids.map((i) => [i, [FILE]])));
const VARS = 'NAME,JOB_CREATION,JOB_DESTRUCTION,NET_JOB_CREATION,JOB_CREATION_RATE,JOB_DESTRUCTION_RATE,NET_JOB_CREATION_RATE,REALLOCATION_RATE,ESTABS_ENTRY,ESTABS_EXIT,ESTABS_ENTRY_RATE,ESTABS_EXIT_RATE,ESTAB,EMP,DENOM';
const urls = new Set(); const pulled = { min: null, max: null };
const num = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const cache = new Map();
async function year(y, level) {
  const k = y + '|' + level;
  if (cache.has(k)) return cache.get(k);
  const u = `https://api.census.gov/data/timeseries/bds?get=${VARS}&for=${level === 'state' ? 'state:31' : 'county:*&in=state:31'}&YEAR=${y}`;
  const r = await getCached(u, { family: 'census-bds', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  const m = new Map();
  if (r) {
    urls.add(sanitizeUrl(u));
    if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; }
    for (const x of tbl(r.body)) {
      const gid = level === 'state' ? '31' : '31' + x.county;
      const o = {}; for (const [kk, v] of Object.entries(x)) if (kk !== 'NAME') o[kk] = num(v);
      m.set(gid, o);
    }
  }
  cache.set(k, m);
  return m;
}
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const summary = [['series', 'cells_missing', 'staged_pair', 'rate_not_reproduced_by_published_counts', 'no_api_cell', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'reason', 'served_value', 'api_rate', 'api_num', 'api_den']];
for (const id of ids) {
  const S = SER[id]; const rows = []; const cnt = { miss: inv[id].missing.length, ok: 0, nr: 0, na: 0 };
  for (const c of inv[id].missing) {
    const cur = (await year(c.year, c.level)).get(c.gid);
    const lag = (await year(c.year - 1, c.level)).get(c.gid);
    if (!cur) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, 'no_cell_in_api', c.value, '', '', '']); continue; }
    const n = S.num(cur), d = S.den(cur, lag);
    const apiRate = cur[S.rate];
    if (n === null || d === null || !Number.isFinite(n) || !(d > 0)) { cnt.nr++; notStaged.push([id, c.level, c.gid, c.year, 'counts_not_published_or_withheld', c.value, apiRate, n, d]); continue; }
    const rate = 100 * n / d;
    if (Math.abs(rate - c.value) > 0.0006 || (apiRate !== null && Math.abs(apiRate - c.value) > 0.0006)) { cnt.nr++; notStaged.push([id, c.level, c.gid, c.year, 'source_publishes_counts_that_do_not_reproduce_the_rate', c.value, apiRate, n, d]); continue; }
    rows.push([c.level, c.gid, c.year, 'all', c.value, n, d]); cnt.ok++;
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' numerator / denominator reproduce the served rate to 3 decimals from the BDS counts published by the API (rate = 100 x numerator / denominator).',
      series: id, version: 'p2v1', source: 'api.census.gov /data/timeseries/bds (Business Dynamics Statistics)',
      source_url_template: `https://api.census.gov/data/timeseries/bds?get=${VARS}&for=<state:31|county:*&in=state:31>&YEAR=<year>`,
      vintages: [...new Set(rows.map((x) => x[2]))].sort(), pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: id, field: 'numerator+denominator', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_bds.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'numerator', 'denominator'], rows, { sub: 'bds' });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.nr, cnt.na, file, sha]);
}
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'bds'), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, 'bds', 'bds-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'bds', 'bds-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'bds', 'bds-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 5).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
