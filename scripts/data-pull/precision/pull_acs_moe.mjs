// a2 / a5: ACS 1-year and 5-year margins of error for the series whose served rows carry no `moe` (work package S1).
// Inputs : <stage>/inventory/<series>.cells.json  (made by inventory.mjs, read-only scan of public/data)
// Process: for every (survey, table, geography, year) that holds a missing cell, re-pull group(<table>) from api.census.gov (E and M of every
//          line), re-evaluate the SAME measure definition as scripts/data-pull/demographics/specs/acs_specs.mjs, apply the controlled-estimate
//          rule of _acs_engine.mjs, and keep a cell only when the recomputed value (and numerator/denominator) equals the served one.
// Output : <stage>/acs/<series>.p2v1.json (staged, one file per series) + <stage>/acs/acs-summary.csv + acs-not-staged.csv + acs-requests.txt
// Usage  : node scripts/data-pull/precision/pull_acs_moe.mjs [--ids=a,b] [--survey=acs1|acs5] [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { SPECS } from '../demographics/specs/acs_specs.mjs';
import { STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl, assertDisk, sha1File } from './_lib.mjs';
import { evalTable, pulled, r2 } from './_acs_engine.mjs';

const a = parseArgs();
const invDir = path.join(STAGE_ROOT, 'inventory');
const outSub = 'acs';
const specByServed = new Map(); // served id -> { specs: [...], survey }  (one spec per race group / table for B03002 and B02xxx measures)
for (const s of SPECS) {
  for (const [sid, survey] of [[s.id, 'acs5'], [s.id.replace(/^acs5_/, 'acs1_'), 'acs1']]) { if (!specByServed.has(sid)) specByServed.set(sid, { specs: [], survey }); specByServed.get(sid).specs.push(s); }
}

const want = a.ids ? new Set(String(a.ids).split(',')) : null;
const files = fs.readdirSync(invDir).filter((f) => /^acs[15]_.*\.cells\.json$/.test(f));
const series = [];
for (const f of files) {
  const id = f.replace(/\.cells\.json$/, '');
  if (want && !want.has(id)) continue;
  const m = specByServed.get(id);
  if (!m) continue;
  if (a.survey && m.survey !== a.survey) continue;
  series.push({ id, specs: m.specs, survey: m.survey, inv: JSON.parse(fs.readFileSync(path.join(invDir, f), 'utf8')) });
}
console.log('series', series.length, 'free GB', assertDisk().toFixed(0));

// group the missing cells by (survey, table, geo, year); each cell is matched to the spec that defines its race group
const specFor = (sr, c) => sr.specs.find((s) => (s.iter ? true : (s.raceGroup ?? 'all') === c.race));
const jobs = new Map();
for (const sr of series) {
  for (const c of sr.inv.missing) {
    if (!['state', 'county', 'tract'].includes(c.level)) continue;
    const sp = specFor(sr, c);
    if (!sp) continue;
    const k = [sr.survey, sp.table, sp.iter ? 1 : 0, sp.baseTable ?? '', c.level, c.year].join('|');
    if (!jobs.has(k)) jobs.set(k, { survey: sr.survey, table: sp.table, iter: sp.iter, baseTable: sp.baseTable, geo: c.level, year: c.year, specs: new Map() });
    jobs.get(k).specs.set(sp.id + '|' + (sp.raceGroup ?? '') + '|' + sp.table, sp);
  }
}
console.log('jobs', jobs.size);
const results = new Map(); // `${id}|${level}|${gid}|${year}|${race}` -> evaluation
let n = 0;
for (const job of jobs.values()) {
  n++;
  const specs = [...job.specs.values()];
  const { out, status } = await evalTable(job.survey, job.table, specs, job.geo, job.year);
  for (const sp of specs) results.set(`__status|${job.survey === 'acs1' ? sp.id.replace(/^acs5_/, 'acs1_') : sp.id}|${job.geo}|${job.year}`, status);
  for (const [k, v] of out) { const [gid, race, sid] = k.split('|'); results.set(`${sid}|${job.geo}|${gid}|${job.year}|${race}`, v); }
  if (n % 20 === 0) console.log(`job ${n}/${jobs.size} requests ${stats.requests} cached ${stats.cached}`);
}

const dir = path.join(STAGE_ROOT, outSub);
fs.mkdirSync(dir, { recursive: true });
const summary = [['series', 'survey', 'table', 'cells_missing', 'staged_with_moe', 'basis_published', 'basis_handbook_derived', 'controlled_derived', 'no_moe_controlled_estimate', 'm_unavailable', 'value_mismatch', 'no_estimate', 'other_level_not_pulled', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'race_group', 'reason', 'served_value', 'recomputed_value']];
for (const sr of series) {
  const rows = [];
  const cnt = { miss: sr.inv.missing.length, staged: 0, pub: 0, hb: 0, ctrlDer: 0, ctrlNone: 0, mna: 0, mism: 0, noest: 0, other: 0 };
  for (const c of sr.inv.missing) {
    if (!['state', 'county', 'tract'].includes(c.level)) { cnt.other++; notStaged.push([sr.id, c.level, c.gid, c.year, c.race, 'level_not_pulled', c.value, '']); continue; }
    const r = results.get(`${sr.id}|${c.level}|${c.gid}|${c.year}|${c.race}`);
    const st = results.get(`__status|${sr.id}|${c.level}|${c.year}`);
    if (!r || r.zeroDen) { cnt.noest++; notStaged.push([sr.id, c.level, c.gid, c.year, c.race, r?.zeroDen ? 'zero_denominator' : `no_estimate_in_api(${st})`, c.value, '']); continue; }
    const sp = specFor(sr, c);
    const isCount = sp.kind === 'count' || sp.kind === 'median';
    const valOk = isCount ? Math.abs(r.value - c.value) < 1e-6 : Math.abs(r2(r.value) - c.value) <= 0.0051;
    const nOk = c.numerator === null || r.num === null || Math.round(r.num) === c.numerator;
    const dOk = c.denominator === null || r.den === null || Math.round(r.den) === c.denominator;
    if (!valOk || !nOk || !dOk) { cnt.mism++; notStaged.push([sr.id, c.level, c.gid, c.year, c.race, 'value_mismatch', c.value, isCount ? r.value : r2(r.value)]); continue; }
    if (r.moe === null || r.moe === undefined) {
      if (r.reason === 'controlled_estimate_no_moe') cnt.ctrlNone++; else cnt.mna++;
      notStaged.push([sr.id, c.level, c.gid, c.year, c.race, r.reason ?? 'm_unavailable', c.value, '']);
      continue;
    }
    cnt.staged++;
    if (r.basis === 'published') cnt.pub++; else cnt.hb++;
    if (r.controlled?.length) cnt.ctrlDer++;
    rows.push([c.level, c.gid, c.year, c.race, c.value, Math.round(r.moe * 10000) / 10000, r.num === null ? null : Math.round(r.num), r.den === null ? null : Math.round(r.den), r.basis, (r.controlled ?? []).join('+') || null]);
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const years = [...new Set(rows.map((x) => x[2]))].sort();
    const w = writeStaged(`${sr.id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' moe is the ACS margin of error at the 90 percent level (never converted). moe_basis: published = the table line own M; handbook_derived = share, ratio or multi-line sum from published M values with the ACS handbook formulas (ignores covariance). controlled_components lists the table lines the Census publishes as CONTROLLED estimates (M = -555555555, no sampling error): they contribute 0 to the derived margin.',
      series: sr.id, version: 'p2v1', moe_level: 90, source: 'api.census.gov',
      source_url_template: `https://api.census.gov/data/<year>/acs/${sr.survey}?get=NAME,group(${[...new Set(sr.specs.map((x) => x.table))].join('|')}[A-I])&for=<geo>:*&in=state:31`,
      survey: sr.survey, table: [...new Set(sr.specs.map((x) => x.table))].join('+'), vintages: years, pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(),
      fills: { series: sr.id, field: 'moe', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_acs_moe.mjs',
      key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'moe', 'numerator', 'denominator', 'moe_basis', 'controlled_components'], rows, { sub: outSub });
    file = w.file; sha = w.sha1;
  }
  summary.push([sr.id, sr.survey, [...new Set(sr.specs.map((x) => x.table))].join('+'), cnt.miss, cnt.staged, cnt.pub, cnt.hb, cnt.ctrlDer, cnt.ctrlNone, cnt.mna, cnt.mism, cnt.noest, cnt.other, file, sha]);
}
const csv = (rows) => rows.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
if (!a.dry) {
  fs.writeFileSync(path.join(dir, 'acs-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(dir, 'acs-not-staged.csv'), csv(notStaged));
  const reqs = [...pulled.urls].map(sanitizeUrl).sort();
  fs.writeFileSync(path.join(dir, 'acs-requests.txt'), reqs.join('\n') + '\n');
}
const tot = summary.slice(1).reduce((t, r) => ({ miss: t.miss + r[3], st: t.st + r[4], ctrl: t.ctrl + r[8], mna: t.mna + r[9], mism: t.mism + r[10], noest: t.noest + r[11], other: t.other + r[12] }), { miss: 0, st: 0, ctrl: 0, mna: 0, mism: 0, noest: 0, other: 0 });
console.log('TOTAL', JSON.stringify(tot), 'requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
