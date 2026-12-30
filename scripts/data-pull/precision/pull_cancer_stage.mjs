// a2 / a5: CDC U.S. Cancer Statistics stage-at-diagnosis percentages: numerator and denominator (work package S1).
// Route (public, no key): https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/Stage_byState_Data_byCancerSiteID_<site>   (Nebraska = GeoLocationID 28)
// Per row: value (percent), count (cases at the stage), Suppression (540 = published; 541-545 = withheld, fewer than 16 cases).
// Definition (scripts/data-pull/cancer/build_stage.py): value = percent of STAGED cases (RateTypeID 4); numerator = the stage count; denominator = the sum of
// the counts of every stage in the percentage base (in situ, localized, regional, distant, regional-or-distant). When the source WITHHOLDS any member count the
// denominator is not published: the cell stays numerator-only and is reported (never inferred from the rounded percent).
// A cell is staged only when the API percent equals the served value (1 decimal) and, where the served row has a numerator, the count equals it.
// Output: <stage>/cancer-stage/cancer-stage.p2v1.json (one file, all series), cancer-stage-summary.csv, cancer-stage-not-staged.csv, cancer-stage-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl } from './_lib.mjs';

const a = parseArgs();
// USCS cancer site ids (scripts/data-pull/cancer/build_uscs.py SITE_SLUG)
const SITE_SLUG = { 1: 'all_sites', 3: 'brain_cns', 73: 'cervix', 76: 'colorectal', 66: 'uterine_corpus', 64: 'esophagus', 5: 'female_breast', 71: 'hodgkin_lymphoma', 11: 'kaposi_sarcoma', 62: 'kidney', 63: 'larynx', 12: 'leukemia', 60: 'liver', 61: 'lung_bronchus', 58: 'melanoma', 19: 'mesothelioma', 21: 'myeloma', 40: 'non_hodgkin_lymphoma', 18: 'oral_cavity_pharynx', 52: 'ovary', 53: 'pancreas', 57: 'prostate', 28: 'stomach', 29: 'testis', 30: 'thyroid', 35: 'urinary_bladder' };
const SITE_BY_SLUG = Object.fromEntries(Object.entries(SITE_SLUG).map(([id, s]) => [s, Number(id)]));
const FEMALE_ONLY = new Set([73, 66, 52, 5]), MALE_ONLY = new Set([57, 29]);
const STAGE_ID = { localized: 4, regional: 3, distant: 5, in_situ: 1, regional_distant: 6, unstaged: 2 };
const RACE_ID = { all: 1, white: 8, black: 11, aian: 12, asian: 13, hispanic: 6 };
const BASE = new Set([1, 3, 4, 5, 6]);
// series ids from the declared-missing list
const csv0 = fs.readFileSync(path.join('C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports', 'reliability-declared-precision-missing.csv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(',')[0]);
const ids = csv0.filter((s) => /^cancer\.stage_/.test(s));
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'numerator+denominator'])), Object.fromEntries(ids.map((i) => [i, ['geo_indicators_cancer_uscs_stage.json']])));
const urls = new Set(); const pulled = { min: null, max: null };
const payloads = new Map();
async function payload(site) {
  if (payloads.has(site)) return payloads.get(site);
  const name = `Stage_byState_Data_byCancerSiteID_${site}`;
  const u = `https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/${name}`;
  const r = await getCached(u, { family: 'cdc-uscs', allow404: true, headers: { 'User-Agent': 'nea-precision-pull/1.0' } });
  let rows = null;
  if (r) {
    urls.add(sanitizeUrl(u));
    if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; }
    let x = r.body; while (typeof x === 'string') x = JSON.parse(x);
    const arr = Array.isArray(x) ? (x[0]?.[name] ?? x) : x[name];
    rows = arr.filter((q) => q.GeoLocationID === 28);
  }
  payloads.set(site, rows);
  return rows;
}
function parseId(id) {
  const m = id.match(/^cancer\.stage_(in_situ|localized|regional_distant|regional|distant)_pct\.(.+)$/);
  if (!m) return null;
  let slug = m[2], sex = 1;
  if (/_female$/.test(slug) && !SITE_BY_SLUG[slug]) { sex = 3; slug = slug.replace(/_female$/, ''); }
  else if (/_male$/.test(slug) && !SITE_BY_SLUG[slug]) { sex = 2; slug = slug.replace(/_male$/, ''); }
  const site = SITE_BY_SLUG[slug];
  if (site === undefined) return null;
  if (FEMALE_ONLY.has(site)) sex = 3; // build_stage.py: single-sex sites carry sex id 3 / 2 rows only, sex id 1 skipped
  if (MALE_ONLY.has(site)) sex = 2;
  return { stage: STAGE_ID[m[1]], site, sex };
}
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const rowsOut = []; const summary = [['series', 'cells_missing', 'staged_pair', 'denominator_withheld_by_source', 'value_not_reproduced', 'unparsed_id']];
const notStaged = [['series', 'geography_id', 'race_group', 'reason', 'served_value', 'served_numerator', 'api_value', 'api_count', 'suppressed_member_stage_ids']];
for (const id of ids) {
  const cnt = { miss: inv[id].missing.length, ok: 0, wh: 0, nr: 0, up: 0 };
  const p = parseId(id);
  if (!p) { cnt.up = cnt.miss; for (const c of inv[id].missing) notStaged.push([id, c.gid, c.race, 'series_id_not_mapped_to_a_uscs_site', c.value, c.numerator, '', '', '']); summary.push([id, cnt.miss, 0, 0, 0, cnt.up]); continue; }
  const rows = await payload(p.site);
  for (const c of inv[id].missing) {
    if (!rows) { cnt.nr++; notStaged.push([id, c.gid, c.race, 'payload_not_served', c.value, c.numerator, '', '', '']); continue; }
    const grp = rows.filter((x) => x.SexID === p.sex && x.AgeID === 23 && x.RaceID === RACE_ID[c.race] && x.RateTypeID === (p.stage === 2 ? 5 : 4));
    const x = grp.find((q) => q.StageID === p.stage);
    if (!x || x.Suppression !== 540) { cnt.nr++; notStaged.push([id, c.gid, c.race, x ? `api_suppressed_${x.Suppression}` : 'no_api_row', c.value, c.numerator, x?.value ?? '', x?.count ?? '', '']); continue; }
    if (Math.abs(Math.round(x.value * 10) / 10 - c.value) > 0.051 || (c.numerator !== null && c.numerator !== x.count)) { cnt.nr++; notStaged.push([id, c.gid, c.race, 'value_or_count_not_reproduced', c.value, c.numerator, x.value, x.count, '']); continue; }
    const members = grp.filter((q) => (p.stage === 2 ? true : BASE.has(q.StageID)));
    const sup = members.filter((q) => q.Suppression !== 540).map((q) => q.StageID);
    if (sup.length) { cnt.wh++; notStaged.push([id, c.gid, c.race, 'denominator_not_published: source withholds a sibling stage count (fewer than 16 cases)', c.value, c.numerator, x.value, x.count, sup.join('+')]); continue; }
    const den = members.reduce((s, q) => s + q.count, 0);
    rowsOut.push([id, c.level, c.gid, '2019-2023', c.race, c.value, x.count, den]); cnt.ok++;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.wh, cnt.nr, cnt.up]);
}
let file = '', sha = '';
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'cancer-stage'), { recursive: true });
  if (rowsOut.length) {
    const w = writeStaged('cancer-stage.p2v1.json', {
      _doc: STAGE_NOTE + ' numerator = cases at the stage; denominator = sum of the counts of all stages in the percentage base (published counts only).',
      series: 'cancer.stage_*_pct.* (all series in the rows)', version: 'p2v1', source: 'CDC U.S. Cancer Statistics Data Visualizations JSON API (gis.cdc.gov/cancerapi/DataVizApi)',
      source_url_template: 'https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/Stage_byState_Data_byCancerSiteID_<site>',
      vintages: ['2019-2023'], pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: 'cancer.stage_*', field: 'numerator+denominator', cells: rowsOut.length },
      generated_by: 'scripts/data-pull/precision/pull_cancer_stage.mjs', key: ['series', 'geography_level', 'geography_id', 'year', 'race_group'],
    }, ['series', 'geography_level', 'geography_id', 'year', 'race_group', 'value', 'numerator', 'denominator'], rowsOut, { sub: 'cancer-stage' });
    file = w.file; sha = w.sha1;
  }
  fs.writeFileSync(path.join(STAGE_ROOT, 'cancer-stage', 'cancer-stage-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'cancer-stage', 'cancer-stage-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'cancer-stage', 'cancer-stage-requests.txt'), [...urls].sort().join('\n') + '\n');
}
const tot = summary.slice(1).reduce((t, r) => ({ miss: t.miss + r[1], ok: t.ok + r[2], wh: t.wh + r[3], nr: t.nr + r[4], up: t.up + r[5] }), { miss: 0, ok: 0, wh: 0, nr: 0, up: 0 });
console.log('series', ids.length, JSON.stringify(tot), file, sha, 'requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
