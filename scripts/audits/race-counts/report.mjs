#!/usr/bin/env node
/**
 * topic-race-counts / report.mjs - merges every ledger under the scratch out/ dir into fix-reports\race-counts-ledger.csv
 * (columns: screen, geography_level, geography_id, race, displayed, authoritative, difference, cause, severity, status; plus ref, year, owner) and race-counts-summary.json.
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT, BRIDGE_FIPS, BRIDGE_NAME, shortPlace, servedRows } from './lib/engine.mjs';
import { FINDINGS, RESOLUTION } from './lib/findings.mjs';
const FIX = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const rd = (f) => (fs.existsSync(path.join(OUT, f)) ? fs.readFileSync(path.join(OUT, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const rj = (f) => (fs.existsSync(path.join(OUT, f)) ? JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')) : null);
const rows = [];
const add = (r) => rows.push({ ref: '', year: '', owner: '', resolution: '', ...r });
const resolved = (ref) => RESOLUTION[ref]?.[0] === 'fixed';
// 1. numeric ledgers
for (const f of ['acs-counts', 'acs1-counts', 'dec-pep', 'misc-series', 'zcta-concentration', 'typed-values']) for (const r of rd(f + '.ledger.jsonl')) {
  if (r.status === 'verified') continue;
  if (f === 'misc-series' && r.race === 'hispanic' && r.screen === 'population.race_share_2023') continue; // Hispanic is an ethnicity (B03002); the declared-basis string in this script does not apply
  if (f === 'misc-series' && /CDP/.test(r.geography_id)) continue; // resolved by name; values verified
  const ref = /MOE differs/.test(r.cause) ? 'RC-10' : /typed value white_n/.test(r.cause) ? 'RC-13' : '';
  add({ ...r, ref, owner: ref === 'RC-10' ? 'stat-datawriter' : '' });
}
// 2. zero handling: ACS controlled zero vs exact decennial, and omitted exact zeros
const bas = rj('basis-and-zero.json');
const dec = rj('dec-store.json');
const names20 = new Map(); for (const [g, r] of Object.entries(dec.place_2020)) { const k = shortPlace(r.n); (names20.get(k) ?? names20.set(k, []).get(k)).push(g); }
const toApi = (cid) => { const f = BRIDGE_FIPS.get(cid); if (f && dec.place_2020[f]) return f; const a = names20.get(BRIDGE_NAME.get(cid)); return a && a.length === 1 ? a[0] : null; };
for await (const r of servedRows('place', '2024', new Set(['acs5_b01001_population']))) {
  if (r.race !== 'black') continue; const a = toApi(r.gid); if (!a) continue; const d = dec.place_2020[a].P1.black;
  if (r.value === 0 && d > 0) add({ screen: '/results place population by race (ACS acs5_b01001_population)', geography_level: 'place', geography_id: r.gid, race: 'black', year: 2024, displayed: `0 (+/-${r.moe})`, authoritative: d, difference: -d, cause: 'ACS 2020-2024 shows 0 (MOE 10) but the 2020 Census counted this many Black-alone residents (exact). 0 is a controlled zero, not an absence', severity: 'high', status: 'open', ref: 'RC-01', owner: 'stat-ui (display) + stat-datawriter (series)' });
  else if (r.value > 0 && d === 0) add({ screen: '/results place population by race (ACS acs5_b01001_population)', geography_level: 'place', geography_id: r.gid, race: 'black', year: 2024, displayed: `${r.value} (+/-${r.moe})`, authoritative: 0, difference: r.value, cause: '2020 Census counted no Black-alone residents; ACS 2020-2024 shows a positive estimate (different vintage/boundary; unreliable at this size)', severity: 'medium', status: 'open', ref: 'RC-01', owner: 'stat-ui' });
}
const zr = rj('zero-rows.json');
for (const level of ['place', 'tract']) {
  const T = dec[`${level}_2020`]; const have = new Set(); const nameIdx = new Map();
  if (level === 'place') for (const [g, r] of Object.entries(T)) { const k = shortPlace(r.n); (nameIdx.get(k) ?? nameIdx.set(k, []).get(k)).push(g); }
  const toA = (gid) => { if (level !== 'place') return gid; const f = BRIDGE_FIPS.get(gid); if (f && T[f]) return f; const a = nameIdx.get(BRIDGE_NAME.get(gid)); return a && a.length === 1 ? a[0] : f; };
  const gids = new Map();
  for await (const r of servedRows(level, '2020', new Set(['dec_pl94171_population']))) { const a = toA(r.gid); have.add(a + '|' + r.race); gids.set(a, r.gid); }
  for (const [a, gid] of gids) for (const g of ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic']) if (T[a]?.P2[g] === 0 && !have.has(a + '|' + g))
    add({ screen: 'decennial population by race (dec_pl94171_population)', geography_level: level, geography_id: gid, race: g, year: 2020, displayed: '(no row: blank / no data)', authoritative: 0, difference: '', cause: 'exact count is 0 residents but no row is served, so the screen cannot say "0 residents"', severity: g === 'black' ? 'high' : 'medium', status: 'open', ref: 'RC-07', owner: 'stat-datawriter (series) + stat-ui (render 0)' });
}
// 3. budget typed shares vs decennial 2020
const s = dec.state_2020['31'].P2; const pct = (k) => 100 * s[k] / s.all;
for (const [race, typed, key] of [['black', 5.1, 'black'], ['white', 78.7, 'white'], ['hispanic', 11.3, 'hispanic'], ['aian', 1.4, 'aian']])
  add({ screen: '/budget per-capita by race (scripts/fetch_state_budget.py RACE_POP_SHARE, "2020 Decennial Census")', geography_level: 'state', geography_id: '31', race, year: 2020, displayed: typed, authoritative: +pct(key).toFixed(2), difference: +(typed - pct(key)).toFixed(2), cause: 'typed share is not the Decennial 2020 P2 share it is labelled with', severity: 'high', status: 'open', ref: 'RC-08', owner: 'main session / budget owner (inventory-read value; verify typed constant before changing)' });
// 4. curated findings
for (const f of FINDINGS) add({ screen: f.screen, geography_level: f.level, geography_id: f.gid, race: f.race, displayed: f.displayed, authoritative: f.authoritative, difference: '', cause: f.cause, severity: f.severity, status: RESOLUTION[f.ref]?.[0] ?? f.status, ref: f.ref, owner: f.owner, resolution: RESOLUTION[f.ref]?.[1] ?? '' });
for (const r of rows) if (r.ref && RESOLUTION[r.ref] && r.resolution === '') { r.status = RESOLUTION[r.ref][0]; r.resolution = RESOLUTION[r.ref][1]; }
const cols = ['ref', 'screen', 'geography_level', 'geography_id', 'race', 'year', 'displayed', 'authoritative', 'difference', 'cause', 'severity', 'status', 'owner', 'resolution'];
const esc = (v) => { v = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
fs.writeFileSync(path.join(FIX, 'race-counts-ledger.csv'), [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n');
// 5. summary / agreement
const cnt = (f) => rj(f) || {};
const sumAll = (c, pred) => { const t = { n: 0 }; for (const [k, v] of Object.entries(c)) if (pred(k)) for (const [s2, n] of Object.entries(v)) t[s2] = (t[s2] || 0) + n; return t; };
const acs5 = sumAll(cnt('acs-counts.counts.json'), () => true), acs1 = sumAll(cnt('acs1-counts.counts.json'), () => true);
const dp = cnt('dec-pep.counts.json');
const decC = sumAll(dp, (k) => k.startsWith('dec_pl94171_population|')), decS = sumAll(dp, (k) => k.startsWith('dec_pl94171_population_share|')), pepC = sumAll(dp, (k) => k.startsWith('pep_v2025_population|')), pepS = sumAll(dp, (k) => k.startsWith('pep_v2025_population_share|'));
const misc = sumAll(cnt('misc-series.counts.json'), () => true), typed = sumAll(cnt('typed-values.counts.json'), () => true), conc = sumAll(cnt('zcta-concentration.counts.json'), (k) => k.startsWith('conc'));
const bySev = {}; for (const r of rows) bySev[r.severity] = (bySev[r.severity] || 0) + 1;
const summary = { generatedAt: new Date().toISOString(), series: { acs5_b01001_population: acs5, acs1_b01001_population: acs1, dec_pl94171_population: decC, dec_pl94171_population_share: decS, pep_v2025_population: pepC, pep_v2025_population_share: pepS, misc_series: misc, typed_values: typed, zcta_concentration: conc }, ledger_rows: rows.length, by_severity: bySev, small_area: bas?.places, statewide_black: bas?.statewide_black, zero_rows: zr, findings: FINDINGS.length };
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
fs.writeFileSync(path.join(FIX, 'race-counts-summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1).slice(0, 3500));
