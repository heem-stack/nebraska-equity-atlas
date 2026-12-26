// Independent verification of staged ACS demographics rows against api.census.gov through a DIFFERENT code path:
//  * single-geography queries with explicit variable lists (not group() bulk pulls);
//  * variable numbers found by a separate label matcher (full label text with colons removed);
//  * separate arithmetic (ACS Handbook ch. 8 formulas re-implemented here).
// Seeded random sample of staged cells (default 400; valued and null cells), compared on value, MOE, numerator, denominator.
// Usage: node scripts/data-pull/demographics/verify_acs.mjs --survey acs5 [--n 400] [--seed 20261224] [--geo state,county,place,tract,zcta] --out <report.json>
import fs from 'node:fs';
import path from 'node:path';
import { get, API, ROOT, stats } from './lib/client.mjs';
import { SPECS } from './specs/acs_specs.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const survey = arg('survey', 'acs5'); const N = Number(arg('n', 400)); const seed = Number(arg('seed', 20261224));
const geoFilter = arg('geo', 'state,county,place,tract,zcta').split(',');
const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
let s = seed; const rnd = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const byId = new Map(); for (const sp of SPECS) byId.set(sp.raceGroup ? sp.id + '|' + sp.raceGroup : sp.id, sp);
const specOf = (r) => byId.get(r.indicator_id.replace(/^acs1_/, 'acs5_') + '|' + r.race_group) ?? byId.get(r.indicator_id.replace(/^acs1_/, 'acs5_'));
const LET = { black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', white: 'H', hispanic: 'I' };

// ---- load rows, sample
const files = fs.readdirSync(ROWS).filter((f) => f.startsWith(survey + '_') && !f.endsWith('.cov.json') && geoFilter.includes(f.split('_')[1]));
// Memory-safe sampling: draw N file slots uniformly over the cached files (so every level and year is exercised), then load one file at a time.
const ONLY = arg('only', '') ? new RegExp(arg('only', '')) : null; // optional indicator-id filter (targeted re-checks)
const ANY_ORIGIN_WHITE = /^(acs5|acs1)_b02_population_alone_or_in_combination/;
const slots = new Map();
for (let i = 0; i < N; i++) { const f = files[Math.floor(rnd() * files.length)]; slots.set(f, (slots.get(f) ?? 0) + 1); }
const sample = [];
for (const [f, k] of slots) {
  const rows = JSON.parse(fs.readFileSync(path.join(ROWS, f), 'utf8')).filter((r) => !(r.race_group === 'white' && ANY_ORIGIN_WHITE.test(r.indicator_id)) && (!ONLY || ONLY.test(r.indicator_id)));
  const used = new Set();
  while (used.size < Math.min(k, rows.length)) used.add(Math.floor(rnd() * rows.length));
  for (const idx of used) sample.push(rows[idx]);
}

// ---- independent label matcher
const labelCache = new Map();
async function labels(year, group) {
  const k = year + group; if (labelCache.has(k)) return labelCache.get(k);
  const g = await get(`${API}/${year}/acs/${survey}/groups/${group}.json`, { allow404: true, needKey: false });
  const m = new Map();
  if (g) for (const [name, v] of Object.entries(g.variables)) if (/_\d{3}E$/.test(name)) m.set(String(v.label).replace(/^Estimate!!/, '').replace(/:(!!|$)/g, '$1').replace(/\s+/g, ' ').trim(), name.slice(0, -1)); // 'Total!!Male!!Under 5 years' -> 'B01001B_003'
  labelCache.set(k, m); return m;
}
const pick = (m, item) => { for (const a of Array.isArray(item) ? item : [item]) if (m.has(a)) return m.get(a); return null; };
const numOf = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
const SENT = (n) => n === null || Number.isNaN(n) || n <= -111111111;

async function cell(year, geoLevel, gid, group, varNames) {
  const names = varNames.flatMap((v) => [v + 'E', v + 'M']);
  let geoq;
  if (geoLevel === 'state') geoq = 'for=state:31';
  else if (geoLevel === 'county') geoq = `for=county:${gid.slice(2)}&in=state:31`;
  else if (geoLevel === 'tract') geoq = `for=tract:${gid.slice(5)}&in=state:31&in=county:${gid.slice(2, 5)}`;
  else if (geoLevel === 'zcta') geoq = year <= 2019 ? `for=zip%20code%20tabulation%20area:${gid}&in=state:31` : `for=zip%20code%20tabulation%20area:${gid}`;
  else geoq = `for=place:${gid.slice(2)}&in=state:31`;
  // the Census API accepts at most 50 variables per request: query in chunks of 48 names and merge the single result row
  const rec = {};
  for (let i = 0; i < names.length; i += 48) {
    const raw = await get(`${API}/${year}/acs/${survey}?get=${names.slice(i, i + 48).join(',')}&${geoq}`, { allow404: true });
    if (!raw || raw.length < 2) return null;
    raw[0].forEach((h, j) => { rec[h] = raw[1][j]; });
  }
  return Object.fromEntries(varNames.map((v) => [v, { E: SENT(numOf(rec[v + 'E'])) ? null : numOf(rec[v + 'E']), M: SENT(numOf(rec[v + 'M'])) ? null : numOf(rec[v + 'M']) }]));
}
const rss = (list) => { let e = 0, m2 = 0, zmax = 0, mn = false; for (const v of list) { if (v.E === null) return null; e += v.E; if (v.M === null) mn = true; if (v.E === 0) zmax = Math.max(zmax, v.M ?? 0); else m2 += (v.M ?? 0) ** 2; } return { e, m: mn ? null : Math.sqrt(m2 + zmax * zmax) }; };

const results = []; const bad = []; let compared = 0, skipped = 0;
for (const r of sample) {
  const sp = specOf(r); if (!sp) { skipped++; continue; }
  const year = r.year; const gid = r.place_fips ?? r.geography_id; const lvl = r.geography_level;
  const items = sp.kind === 'rate' || sp.kind === 'ratio' ? { num: sp.num, den: sp.denFrom ? null : sp.den } : { num: sp.paths ?? [sp.path] };
  const tryGroups = []; // [{group, sumOf}]
  if (!sp.iter) tryGroups.push({ groups: [sp.table] });
  else if (r.race_group === 'all') { if (survey === 'acs1' && sp.base) tryGroups.push({ groups: [sp.baseTable ?? sp.table], useBase: true }); tryGroups.push({ groups: [sp.baseTable ?? sp.table] }); tryGroups.push({ groups: ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((L) => sp.table + L) }); }
  else tryGroups.push({ groups: [sp.table + LET[r.race_group]] });
  let got = null, why = '';
  for (const tg of tryGroups) {
    const it2 = tg.useBase ? { num: sp.base.num ?? sp.base.paths, den: sp.base.den ?? null } : items;
    const part = [];
    let okAll = true;
    for (const g of tg.groups) {
      const lab = await labels(year, g);
      const nVars = it2.num.map((it) => pick(lab, it)); const dVars = it2.den ? it2.den.map((it) => pick(lab, it)) : [];
      let dFrom = null;
      if (sp.denFrom) { const l2 = await labels(year, sp.denFrom.table); const v = pick(l2, sp.denFrom.path); dFrom = v; }
      if (nVars.some((v) => !v) || dVars.some((v) => !v) || (sp.denFrom && !dFrom)) { okAll = false; why = 'unresolved label'; break; }
      const need = [...new Set([...nVars, ...dVars])];
      const cv = await cell(year, lvl, gid, g, need);
      if (!cv) { okAll = false; why = 'no api cell'; break; }
      let dFromCell = null;
      if (dFrom) dFromCell = await cell(year, lvl, gid, sp.denFrom.table, [dFrom]);
      part.push({ n: nVars.map((v) => cv[v]), d: dFrom ? [dFromCell?.[dFrom]] : dVars.map((v) => cv[v]) });
    }
    if (!okAll) continue;
    const comb = (sel) => { const flat = part.flatMap((p) => sel(p)); return flat; };
    // sum across groups (race tables A..G) component by component
    const sumComp = (idx, sel) => { const out = []; const len = sel(part[0]).length; for (let i = 0; i < len; i++) { const e = part.map((p) => sel(p)[i]); const t = rss(e); out.push(t ? { E: t.e, M: t.m } : { E: null, M: null }); } return out; };
    const nC = part.length > 1 ? sumComp(0, (p) => p.n) : part[0].n; const dC = part.length > 1 ? sumComp(0, (p) => p.d) : part[0].d;
    const N = rss(nC); const D = rss(dC);
    if (sp.kind === 'median') { const v = nC[0]; if (v.E === null || v.E <= 0) { got = { value: null }; } else got = { value: v.E, moe: v.M }; }
    else if (sp.kind === 'count') { if (!N) { got = { value: null }; } else got = { value: N.e, moe: N.m }; }
    else { if (!N || !D) { got = { value: null }; } else if (!(D.e > 0)) got = { zeroDen: true }; else {
      const p = N.e / D.e;
      if (N.m === null || D.m === null) got = { value: 100 * p, moe: null, num: N.e, den: D.e };
      else if (sp.kind === 'ratio') got = { value: 100 * p, moe: 100 * Math.sqrt(N.m ** 2 + p * p * D.m ** 2) / D.e, num: N.e, den: D.e };
      else { const rad = N.m ** 2 - p * p * D.m ** 2; got = { value: 100 * p, moe: 100 * (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(N.m ** 2 + p * p * D.m ** 2)) / D.e, num: N.e, den: D.e }; } } }
    if (got) { got.basis = tg.groups.length > 1 ? 'sum_A_to_G' : tg.groups[0]; break; }
  }
  if (!got) { results.push({ ...key(r), status: 'cannot_verify', why }); skipped++; continue; }
  compared++;
  // expected staged value: apply suppression rule
  let expValue = got.value ?? null; let expSup = false;
  if (got.zeroDen) { results.push({ ...key(r), status: 'staged_but_api_zero_den' }); bad.push(results[results.length - 1]); continue; }
  if ((sp.kind === 'rate' || sp.kind === 'ratio') && got.den < 100) { expSup = true; expValue = null; }
  if (sp.kind === 'median' && expValue !== null && got.moe !== null && got.moe !== undefined && (got.moe / 1.645) / expValue > 0.4) { expSup = true; expValue = null; }
  const near = (a, b, tol) => (a === null || a === undefined) && (b === null || b === undefined) ? true : a !== null && a !== undefined && b !== null && b !== undefined && Math.abs(a - b) <= tol;
  const checks = { value: near(r.value, expSup ? null : expValue === null ? null : Math.round(expValue * 100) / 100, 0.011) || (r.suppressed && sp.kind === 'median' && /coded/.test(r.suppression_reason ?? '')), moe: near(r.moe, got.moe === undefined || got.moe === null ? null : Math.round(got.moe * 100) / 100, 0.011), num: got.num === undefined ? true : near(r.numerator, Math.round(got.num), 0.5), den: got.den === undefined ? true : near(r.denominator, Math.round(got.den), 0.5), suppressed: !!r.suppressed === expSup || (sp.kind === 'median' && !!r.suppressed) };
  const ok = Object.values(checks).every(Boolean);
  const rec = { ...key(r), status: ok ? 'match' : 'mismatch', staged: { value: r.value, moe: r.moe, numerator: r.numerator, denominator: r.denominator, suppressed: r.suppressed, reason: r.suppression_reason }, api: { value: expValue, moe: got.moe === undefined ? null : got.moe !== null ? Math.round(got.moe * 100) / 100 : null, num: got.num, den: got.den, basis: got.basis }, checks };
  results.push(rec); if (!ok) bad.push(rec);
}
function key(r) { return { indicator_id: r.indicator_id, geography_level: r.geography_level, geography_id: r.geography_id, race_group: r.race_group, year: r.year }; }
const summary = { survey, seed, sampled: sample.length, compared, cannot_verify_or_skipped: skipped, match: results.filter((x) => x.status === 'match').length, mismatch: bad.length, agreement_rate: compared ? +(100 * (compared - bad.length) / compared).toFixed(3) : null, api_requests: stats.requests, cached: stats.cached };
fs.writeFileSync(arg('out', 'verify-acs.json'), JSON.stringify({ summary, mismatches: bad, cannot_verify: results.filter((x) => x.status === 'cannot_verify'), sample: results.map((x) => ({ ...x, staged: undefined, api: undefined })) }, null, 1));
console.log(JSON.stringify(summary));
for (const b of bad.slice(0, 15)) console.log(JSON.stringify(b));
