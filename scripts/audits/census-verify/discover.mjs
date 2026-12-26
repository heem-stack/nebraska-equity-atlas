#!/usr/bin/env node
/**
 * census-verify / discover.mjs - recover the numerator/denominator lines of a served ACS series that has NO declared spec.
 * Given the served values (shard extract), the ACS table and a level/year, it searches single lines, pairs and contiguous runs of lines as numerator
 * and the total/parent lines as denominator, scores every formula against ALL served rows of that series (race tables A..I + all-race base) and reports
 * the best formulas with their Census labels. A formula that reproduces >= 99.5% of the served non-null values within rounding is the series' provenance;
 * it is then written to config/<name>.json so the normal harness verifies the series at every level and vintage. Nothing is guessed silently:
 * the discovered formula's labels are printed for review and recorded in the report as "spec recovered from data".
 *
 *   node scripts/audits/census-verify/discover.mjs --id=SS003 --table=B22005 --level=county --year=2022 [--survey=acs5] [--kind=rate|median|count] [--tag=v5]
 *        [--den-extra=<table>] [--all-table=B22003]  [--white=A|H]
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './lib/census-client.mjs';
import { pullGroup, groupLabels } from './lib/api.mjs';
import { loadExtract } from './lib/served.mjs';
import { RACE_TO_LETTER } from './lib/specs.mjs';
import { ROOT } from './lib/census-client.mjs';
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const ID = arg('id'); const TABLE = arg('table'); const LEVEL = arg('level', 'county'); const YEAR = arg('year', '2022'); const SURVEY = arg('survey', 'acs5');
const KIND = arg('kind', 'rate'); const TAG = arg('tag', 'v5'); const ALL_TABLE = arg('all-table', TABLE); const WHITE = arg('white', 'H'); const MAXN = Number(arg('rows', 4000)); const SCALE = Number(arg('scale', 100));
const out = (o) => console.log(JSON.stringify(o));
// --race-scan --num=6,11 --den=1: for each served race, which Census race-iteration letter reproduces the served values?
if (process.argv.includes('--race-scan')) {
  const NUM = arg('num').split(',').map(Number); const DEN = arg('den', '1').split(',').map(Number);
  const srv = (await loadExtract(LEVEL, YEAR.slice(-4), TAG)).get(ID) || [];
  const res = {};
  for (const r of srv.filter((x) => x.value !== null && x.race !== 'all')) {
    const gid = LEVEL === 'place' ? bridge.get(r.gid) : r.gid; if (!gid) continue;
    for (const L of 'ABCDEFGHI') {
      const g = await pullGroup(Number(YEAR.slice(-4)), SURVEY, TABLE + L, LEVEL); const rec = g.status === 'ok' ? g.rows.get(gid) : null; if (!rec) continue;
      let a = 0, b = 0, bad = false; for (const x of NUM) { const e = rec.vars[x]?.E; if (e == null) { bad = true; break; } a += e; } for (const x of DEN) { const e = rec.vars[x]?.E; if (e == null) { bad = true; break; } b += e; }
      if (bad || !(b > 0)) continue;
      const val = (Number(arg('scale', 100)) * a) / b; const k = `${r.race}|${L}`; res[k] = res[k] || [0, 0]; res[k][1]++; if (Math.abs(val - r.value) <= 0.0111 * Number(arg('scale', 100)) / 100 + 0.0001) res[k][0]++;
    }
  }
  const byRace = {}; for (const [k, [ok, n]] of Object.entries(res)) { const [race, L] = k.split('|'); (byRace[race] ??= []).push([L, ok, n]); }
  for (const [race, arr] of Object.entries(byRace)) console.log(race, arr.sort((x, y) => y[1] / y[2] - x[1] / x[2]).slice(0, 3).map(([L, ok, n]) => `${L}:${ok}/${n}`).join('  '));
  process.exit(0);
}

const served = (await loadExtract(LEVEL, YEAR.slice(-4), TAG)).get(ID) || [];
const ONLY_ALL = process.argv.includes('--only-all');   // search the all-race base table (--all-table) using only race 'all' rows
const rows = served.filter((r) => r.value !== null && (!ONLY_ALL || r.race === 'all')).slice(0, MAXN);
if (!rows.length) { out({ id: ID, error: `no non-null served rows for ${ID} at ${LEVEL} ${YEAR} in extract ${TAG}` }); process.exit(1); }
const apiYear = Number(YEAR.slice(-4));
const letterOf = (race) => (race === 'white' ? WHITE : RACE_TO_LETTER[race]);
const cache = new Map();
const grp = async (g) => { if (!cache.has(g)) cache.set(g, await pullGroup(apiYear, SURVEY, g, LEVEL)); return cache.get(g); };
const labels = ONLY_ALL ? (await groupLabels(apiYear, SURVEY, ALL_TABLE)) || {} : (await groupLabels(apiYear, SURVEY, TABLE + 'B')) || (await groupLabels(apiYear, SURVEY, TABLE)) || {};
const lines = Object.keys(labels).map(Number).sort((a, b) => a - b);

// per served row: vars of the matching Census table
const data = [];
for (const r of rows) {
  const gid = LEVEL === 'place' ? bridge.get(r.gid) : r.gid;
  if (!gid) continue;
  const L = r.race === 'all' ? null : letterOf(r.race);
  const g = r.race === 'all' ? await grp(ALL_TABLE) : L ? await grp(TABLE + L) : null;
  const rec = g && g.status === 'ok' ? g.rows.get(gid) : null;
  if (!rec) continue;
  data.push({ v: r.value, vars: rec.vars, race: r.race, gid });
}
if (!data.length) { out({ id: ID, error: 'no API cells for the served rows (wrong table/level/year, or place ids need the bridge)' }); process.exit(1); }
const E = (d, n) => (d.vars[n] && d.vars[n].E !== null && d.vars[n].E !== undefined ? d.vars[n].E : null);

const cands = [];
for (const a of lines) cands.push([a]);
for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) cands.push([lines[i], lines[j]]);
for (let i = 0; i < lines.length; i++) for (let len = 3; len <= 8 && i + len <= lines.length; len++) cands.push(lines.slice(i, i + len));
const dens = lines.filter((n) => n === 1 || /:$|Total$/.test(String(labels[n])) || !/\|/.test(String(labels[n])) || String(labels[n]).split('|').length <= 3);
const dcs = [[1], ...dens.filter((n) => n !== 1).map((n) => [n])];

const score = (num, den) => {
  let ok = 0, n = 0;
  for (const d of data) {
    let a = 0, b = 0, bad = false;
    for (const x of num) { const e = E(d, x); if (e === null) { bad = true; break; } a += e; }
    for (const x of den) { const e = E(d, x); if (e === null) { bad = true; break; } b += e; }
    if (bad || !(b > 0)) continue;
    n++;
    const val = KIND === 'rate' ? (SCALE * a) / b : a;
    if (Math.abs(val - d.v) <= (KIND === 'rate' ? 0.0111 * SCALE / 100 + 0.0001 : 0.51)) ok++;
  }
  return { ok, n };
};
const res = [];
if (KIND === 'rate') {
  for (const num of cands) for (const den of dcs) { if (num.length === 1 && den.length === 1 && num[0] === den[0]) continue; const s = score(num, den); if (s.n >= Math.max(5, 0.5 * data.length)) res.push({ num, den, ...s, rate: s.ok / s.n }); }
} else {
  for (const num of cands.filter((c) => c.length <= 1)) { const s = score(num, [1]); if (KIND === 'count' || KIND === 'median') { let ok = 0, n = 0; for (const d of data) { const e = E(d, num[0]); if (e === null) continue; n++; if (Math.abs(e - d.v) <= 0.51) ok++; } if (n >= 5) res.push({ num, den: [], ok, n, rate: ok / n }); } }
}
res.sort((a, b) => b.rate - a.rate || b.ok - a.ok || a.num.length - b.num.length);
const byRace = (num, den) => { const o = {}; for (const d of data) { let a = 0, b = 0, bad = false; for (const x of num) { const e = E(d, x); if (e === null) { bad = true; break; } a += e; } for (const x of den) { const e = E(d, x); if (e === null) { bad = true; break; } b += e; } if (bad || !(b > 0)) continue; const val = (SCALE * a) / b; const k = d.race; o[k] = o[k] || [0, 0]; o[k][1]++; if (Math.abs(val - d.v) <= 0.0111 * SCALE / 100 + 0.0001) o[k][0]++; } return o; };
const best = res.slice(0, 5).map((r) => ({ ...r, rate: +r.rate.toFixed(4), byRace: KIND === 'rate' ? byRace(r.num, r.den) : undefined, labels: { num: r.num.map((n) => `${n}: ${labels[n]}`), den: r.den.map((n) => `${n}: ${labels[n]}`) } }));
out({ id: ID, table: TABLE, level: LEVEL, year: YEAR, servedRows: rows.length, comparable: data.length, races: [...new Set(data.map((d) => d.race))], best });
