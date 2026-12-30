// a5: ACS median earnings by disability (table B18140): why do 282 served cells carry no margin of error? (work package S1)
// The served value is 2499 in every one of these cells: the ACS "bottom-coded" median ("2,500-" annotation: the median falls in the open-ended lowest
// interval). For such a median the API publishes the margin as a sentinel (-333333333 = "the median falls in the lowest or highest interval of an open-ended
// distribution; a margin of error cannot be computed"). This generator re-reads E, M and the annotations from api.census.gov for each cell, confirms the
// estimate equals the served value, and records the raw M code. Cells whose margin the API DOES publish are staged (moe_basis published); the others are
// flagged-honest with the sentinel as the reason. Nothing is guessed.
// Output: <stage>/acs-median/<series>.p2v1.json (cells with a published margin, if any), acs-median-summary.csv, acs-median-not-staged.csv, acs-median-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { layout } from './_acs_engine.mjs';
import { getCached, tbl, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl, PUBLIC_DATA } from './_lib.mjs';

const a = parseArgs();
const API = 'https://api.census.gov/data';
const PATHS = {
  acs5_b18140_median_earnings_with_disability: 'Total!!With a disability',
  acs5_b18140_median_earnings_without_disability: 'Total!!No disability',
  acs5_b18140_median_earnings_with_disability_female: 'Total!!With a disability!!Female',
};
const ids = Object.keys(PATHS);
const invPre = JSON.parse(fs.readFileSync(path.join(STAGE_ROOT, 'inventory', ids[0] + '.cells.json'), 'utf8'));
const files = Object.fromEntries(ids.map((i) => [i, JSON.parse(fs.readFileSync(path.join(STAGE_ROOT, 'inventory', i + '.cells.json'), 'utf8')).files]));
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'moe'])), files);
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.city_id, b]));
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
const urls = new Set(); const pulled = { min: null, max: null };
const track = (r, u) => { if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; } urls.add(sanitizeUrl(u)); };
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';

// group needed cells by (year, level)
const need = new Map();
for (const id of ids) for (const c of inv[id].missing) { const k = c.year + '|' + c.level; if (!need.has(k)) need.set(k, new Set()); need.get(k).add(id); }
const results = new Map(); // `${year}|${level}|${series}` -> Map(gid -> {E,M,EA,MA})
for (const [k, set] of need) {
  const [y, level] = k.split('|'); const year = Number(y);
  const lay = await layout('acs5', year, 'B18140');
  if (!lay) { for (const id of set) results.set(`${k}|${id}`, null); continue; }
  const nums = {}; for (const id of set) nums[id] = lay.byPath.get(PATHS[id]);
  const vars = [...new Set(Object.values(nums).filter((n) => n !== undefined))];
  if (!vars.length) { for (const id of set) results.set(`${k}|${id}`, null); continue; }
  const pad = (n) => String(n).padStart(3, '0');
  const get = ['NAME', ...vars.flatMap((n) => [`B18140_${pad(n)}E`, `B18140_${pad(n)}M`, `B18140_${pad(n)}EA`, `B18140_${pad(n)}MA`])].join(',');
  let forq;
  if (level === 'county') forq = 'for=county:*&in=state:31';
  else if (level === 'place') forq = 'for=place:*&in=state:31';
  else if (level === 'tract') forq = 'for=tract:*&in=state:31&in=county:*';
  else if (level === 'zcta') {
    const z = new Set(); for (const id of set) for (const c of inv[id].missing) if (c.year === year && c.level === 'zcta') z.add(c.gid);
    forq = year <= 2019 ? 'for=zip%20code%20tabulation%20area:*&in=state:31' : `for=zip%20code%20tabulation%20area:${[...z].sort().join(',')}`;
  } else { for (const id of set) results.set(`${k}|${id}`, null); continue; }
  const u = `${API}/${year}/acs/acs5?get=${get}&${forq}`;
  const r = await getCached(u, { family: 'census-acs-median', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  if (!r) { for (const id of set) results.set(`${k}|${id}`, null); continue; }
  track(r, u);
  const recs = tbl(r.body);
  for (const id of set) {
    const n = nums[id]; const m = new Map();
    if (n !== undefined) for (const x of recs) {
      const gid = level === 'county' ? '31' + x.county : level === 'place' ? '31' + x.place : level === 'tract' ? '31' + x.county + x.tract : x['zip code tabulation area'];
      m.set(gid, { name: x.NAME, E: x[`B18140_${pad(n)}E`], M: x[`B18140_${pad(n)}M`], EA: x[`B18140_${pad(n)}EA`], MA: x[`B18140_${pad(n)}MA`] });
    }
    results.set(`${k}|${id}`, m);
  }
}
const summary = [['series', 'cells_missing', 'staged_with_published_moe', 'median_in_open_interval_no_moe', 'other_sentinel_no_moe', 'value_mismatch', 'no_api_cell', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'reason', 'served_value', 'api_E', 'api_M', 'api_EA', 'api_MA']];
const SENT = { '-333333333': 'median_in_open_ended_interval(M=-333333333): margin of error not computable', '-555555555': 'controlled_estimate', '-222222222': 'too_few_sample_observations(M=-222222222)', '-666666666': 'not_enough_sample(M=-666666666)' };
for (const id of ids) {
  const rows = []; const cnt = { miss: inv[id].missing.length, ok: 0, open: 0, oth: 0, mm: 0, na: 0 };
  for (const c of inv[id].missing) {
    const m = results.get(`${c.year}|${c.level}|${id}`);
    let rec = null;
    if (m) {
      if (c.level === 'place') { for (const [gid, x] of m) { const b = bridge.get(c.gid); if ((b && gid === '31' + b.place_fips.slice(2)) || (!b && c.gid.startsWith('City:') && shortPlace(x.name) === c.gid.slice(5))) { rec = x; break; } } }
      else rec = m.get(c.gid) ?? null;
    }
    if (!rec) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, 'no_api_cell(match by id / name failed or group absent)', c.value, '', '', '', '']); continue; }
    if (Number(rec.E) !== c.value) { cnt.mm++; notStaged.push([id, c.level, c.gid, c.year, 'value_mismatch', c.value, rec.E, rec.M, rec.EA, rec.MA]); continue; }
    const mnum = Number(rec.M);
    if (rec.M !== null && Number.isFinite(mnum) && mnum >= 0) { rows.push([c.level, c.gid, c.year, c.race, c.value, mnum, 'published']); cnt.ok++; continue; }
    const why = SENT[String(rec.M)] ?? `m_unavailable(M=${rec.M})`;
    if (String(rec.M) === '-333333333') cnt.open++; else cnt.oth++;
    notStaged.push([id, c.level, c.gid, c.year, 'source_publishes_none: ' + why, c.value, rec.E, rec.M, rec.EA, rec.MA]);
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, { _doc: STAGE_NOTE + ' moe = the published ACS margin of error (90 percent level) of the median.', series: id, version: 'p2v1', moe_level: 90, source: 'api.census.gov /data/<year>/acs/acs5 table B18140',
      source_url_template: `${API}/<year>/acs/acs5?get=NAME,B18140_<line>E,B18140_<line>M,B18140_<line>EA,B18140_<line>MA&for=<geography>`, vintages: [...new Set(rows.map((x) => x[2]))].sort(),
      pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: id, field: 'moe', cells: rows.length }, generated_by: 'scripts/data-pull/precision/pull_acs_median_flags.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'] },
    ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'moe', 'moe_basis'], rows, { sub: 'acs-median' });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.open, cnt.oth, cnt.mm, cnt.na, file, sha]);
}
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'acs-median'), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, 'acs-median', 'acs-median-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'acs-median', 'acs-median-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'acs-median', 'acs-median-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 7).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
