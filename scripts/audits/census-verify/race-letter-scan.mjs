#!/usr/bin/env node
/**
 * census-verify / race-letter-scan.mjs - RACE-LETTER ATTRIBUTION of every served race-specific cell of the ACS series that have a verified formula.
 *
 * Background (stat-census-5): a legacy generator mapped ACS race iteration A (White alone) to race 'aian' (AIAN is C). The normal harness finds this
 * as a mismatch, but a series whose spec was RECOVERED from the served numbers could in principle hide such a mapping. This scan therefore does not
 * trust any letter map: for every served non-null cell of an iterated series (race != all) it evaluates the series' formula on ALL race iterations
 * A..I of the Census table and records which letters reproduce the served value (to the served precision):
 *   declared      the letter the site's race label implies (spec.raceLetters override, else the standard map) reproduces it
 *   other_only    only OTHER letters reproduce it         -> WRONG RACE CODE (critical)
 *   both          declared and another letter reproduce it (ambiguous: equal values, e.g. 0 / 100 / identical counts)
 *   none          no letter reproduces it                  -> not a race-code problem (see run.mjs ledger for the numeric root cause)
 * Suppressed served cells of the same race are checked against the API: "api_no_estimate" (no population / null cell: consistent), "small_cell_policy"
 * (API value is exactly 0 or 100 on a tiny base, the site's small-cell rule), "api_has_estimate" (the site withholds a value the API publishes).
 *
 *   node scripts/audits/census-verify/race-letter-scan.mjs --tag=race5 --levels=place --years=2022 --ids=bachelor_degree_rate,owner_occupancy_rate
 *   node scripts/audits/census-verify/race-letter-scan.mjs --tag=v5 --families=hde,hsi,civic,econ,cfg --levels=state,county,place --years=2014,2019,2024
 * Output: <scratch>/out/race-scan/<name>.json (+ .csv of every other_only cell and a per-(series, race) table printed to stdout).
 * Needs CENSUS_API_KEY (read in-process, never printed); every API response is cached key-free in the shared source-cache.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, ROOT } from './lib/census-client.mjs';
import { loadAllSpecs, RACE_TO_LETTER, LETTER_TO_RACE } from './lib/specs.mjs';
import { pullGroup, groupLabels, resolveSpec, clearMem } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { loadExtract, extractedYears, LEVELS } from './lib/served.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const TAG = arg('tag', 'v5');
const LVLS = arg('levels', 'state,county,place').split(',');
const YEARS = arg('years', '') ? arg('years').split(',') : null;
const IDS = arg('ids', '') ? new Set(arg('ids').split(',')) : null;
const FAMILIES = arg('families', 'hde,hsi,civic,econ,hde1,econ1,cfg').split(',');
const NAME = arg('name', IDS ? [...IDS].slice(0, 3).join('+') : 'all');
const OUT = path.join(SCRATCH, 'out', 'race-scan'); fs.mkdirSync(OUT, { recursive: true });
const ALL_LETTERS = 'ABCDEFGHI'.split('');

const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));
const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const eq = (served, api) => Math.abs(served - api) <= Math.pow(10, -decimals(served)) * 1.0001 + 1e-9;

const specs = (await loadAllSpecs()).filter((s) => (FAMILIES.includes(s.family) || (FAMILIES.includes('cfg') && s._config)) && s.mode !== 'all' && ['rate', 'count', 'median'].includes(s.kind) && (!IDS || IDS.has(s.id)));
console.log(`race-letter-scan: ${specs.length} iterated specs, extract tag ${TAG}, levels ${LVLS.join(',')}`);

const T = {};      // `${id}|${race}` -> counters
const bad = [];    // other_only cells
const nones = [];  // cells no letter reproduces (not a race-code problem; listed for the numeric root cause)
const bump = (k, f) => { const o = (T[k] ??= { n: 0, declared: 0, both: 0, other_only: 0, none: 0, otherLetters: {}, sup: 0, api_no_estimate: 0, small_cell_policy: 0, api_has_estimate: 0, unmapped: 0 }); o[f]++; return o; };

for (const level of LVLS) {
  const years = (YEARS || extractedYears(level, TAG)).filter((y) => /^\d{4}$/.test(y));
  for (const year of years) {
    const ex = await loadExtract(level, year, TAG);
    if (!ex.size) continue;
    const bySpec = new Map();
    for (const s of specs) if ((!s.levels || s.levels.includes(level)) && (!s.years || (Number(year) >= s.years[0] && Number(year) <= s.years[1]))) { const bk = `${s.survey || 'acs5'}|${s.table}`; (bySpec.get(bk) ?? bySpec.set(bk, []).get(bk)).push(s); }
    for (const [bk, ss] of bySpec) {
      const [survey, table] = bk.split('|');   // one pull per (survey, table): acs5 and acs1 twins of a table are different Census datasets
      const g = {};
      for (const L of ALL_LETTERS) g[L] = await pullGroup(Number(year), survey, table + L, level);
      if (!ALL_LETTERS.some((L) => g[L].status === 'ok')) continue;
      const labels = (await groupLabels(Number(year), survey, table + 'H')) || (await groupLabels(Number(year), survey, table + 'B')) || (await groupLabels(Number(year), survey, table));
      if (!labels) continue;
      for (const spec0 of ss) {
        const spec = resolveSpec(spec0, labels);   // label-regex selectors -> this vintage's line numbers (same resolution as run.mjs)
        if (!spec) continue;
        const served = ex.get(spec.id) || [];
        for (const r of served) {
          if (r.race === 'all') continue;
          const declared = (spec.raceLetters && spec.raceLetters[r.race]) || RACE_TO_LETTER[r.race];
          if (!declared) continue;
          const gid = level === 'place' ? bridge.get(r.gid) : r.gid;
          const key = `${spec.id}|${r.race}`;
          if (!gid) { bump(key, 'unmapped'); continue; }
          const res = {};
          for (const L of ALL_LETTERS) { const rec = g[L].status === 'ok' ? g[L].rows.get(gid) : null; res[L] = rec ? evaluate(spec, rec.vars) : null; }
          if (r.value === null) {
            bump(key, 'sup');
            const d = res[declared];
            if (!d || d.zeroDen || d.value === null || d.value === undefined) bump(key, 'api_no_estimate');
            else if (spec.kind === 'rate' && (d.value === 0 || d.value === 100 || d.den < 100)) bump(key, 'small_cell_policy');
            else bump(key, 'api_has_estimate');
            continue;
          }
          bump(key, 'n');
          const hits = ALL_LETTERS.filter((L) => res[L] && res[L].value !== null && res[L].value !== undefined && eq(r.value, res[L].value));
          const dHit = hits.includes(declared); const oHit = hits.filter((L) => L !== declared);
          if (dHit && !oHit.length) bump(key, 'declared');
          else if (dHit) bump(key, 'both');
          else if (oHit.length) {
            const o = bump(key, 'other_only'); for (const L of oHit) o.otherLetters[L] = (o.otherLetters[L] || 0) + 1;
            bad.push({ series: spec.id, level, year, gid: r.gid, race: r.race, declaredLetter: declared, servedValue: r.value, matchingLetters: oHit.join(''), matchingRaces: oHit.map((L) => LETTER_TO_RACE[L] || L).join(',') });
          } else { bump(key, 'none'); nones.push({ series: spec.id, level, year, gid: r.gid, race: r.race, servedValue: r.value, declaredLetter: declared, apiDeclared: res[declared] && res[declared].value !== undefined ? res[declared].value : null }); }
        }
      }
      clearMem();
    }
  }
}

const rows = Object.entries(T).map(([k, v]) => ({ series: k.split('|')[0], race: k.split('|')[1], ...v })).sort((a, b) => b.other_only - a.other_only || a.series.localeCompare(b.series));
const tot = rows.reduce((a, r) => { for (const f of ['n', 'declared', 'both', 'other_only', 'none', 'sup', 'api_no_estimate', 'small_cell_policy', 'api_has_estimate']) a[f] += r[f]; return a; }, { n: 0, declared: 0, both: 0, other_only: 0, none: 0, sup: 0, api_no_estimate: 0, small_cell_policy: 0, api_has_estimate: 0 });
fs.writeFileSync(path.join(OUT, `${NAME}.json`), JSON.stringify({ generatedAt: new Date().toISOString(), tag: TAG, levels: LVLS, years: YEARS, totals: tot, rows }, null, 1));
if (bad.length) fs.writeFileSync(path.join(OUT, `${NAME}-other-only.csv`), ['series,level,year,gid,race,declaredLetter,servedValue,matchingLetters,matchingRaces', ...bad.map((b) => [b.series, b.level, b.year, b.gid, b.race, b.declaredLetter, b.servedValue, b.matchingLetters, b.matchingRaces].join(','))].join('\n') + '\n');
if (nones.length) fs.writeFileSync(path.join(OUT, `${NAME}-none.csv`), ['series,level,year,gid,race,servedValue,declaredLetter,apiDeclared', ...nones.map((b) => [b.series, b.level, b.year, b.gid, b.race, b.servedValue, b.declaredLetter, b.apiDeclared].join(','))].join('\n') + '\n');
console.log('TOTALS', JSON.stringify(tot));
console.log('series|race  valued declared both other_only none | suppressed no_est small_cell api_has_est');
for (const r of rows.filter((x) => x.n || x.sup).slice(0, Number(arg('top', 60)))) console.log(`${r.series.padEnd(34)} ${r.race.padEnd(11)} ${String(r.n).padStart(6)} ${String(r.declared).padStart(6)} ${String(r.both).padStart(5)} ${String(r.other_only).padStart(5)} ${String(r.none).padStart(5)} | ${String(r.sup).padStart(5)} ${String(r.api_no_estimate).padStart(5)} ${String(r.small_cell_policy).padStart(5)} ${String(r.api_has_estimate).padStart(5)}${Object.keys(r.otherLetters).length ? '  other:' + JSON.stringify(r.otherLetters) : ''}`);
console.log(`other_only cells: ${bad.length}`);
