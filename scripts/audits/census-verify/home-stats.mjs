#!/usr/bin/env node
/**
 * census-verify / home-stats.mjs - verifies the HOME PAGE headline numbers (public/data/home_stats.json headline_indicators + topEquityGaps)
 * against the live Census API, and checks the figures derived from them (rate_ratio = black / white, rr = group / state average).
 * Appends rows to <out>/ledger.jsonl and counts.json with family 'home'.   node scripts/audits/census-verify/home-stats.mjs [--out=<dir>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH, API, censusGet } from './lib/census-client.mjs';
import { pullGroup } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { classify } from './lib/classify.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const OUT = arg('out', path.join(SCRATCH, 'out', 'home'));
fs.mkdirSync(OUT, { recursive: true });
const hs = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'home_stats.json'), 'utf8'));
const L = { white: 'H', black: 'B', hispanic: 'I', asian: 'D', aian: 'C', nhpi: 'E', multiracial: 'G' };

// claimed provenance of each headline (vintage label -> table). 'acs_unemployment_rate' is labelled "BLS 2023": BLS LAUS publishes no race detail, so it is checked against ACS.
const vintageYear = (h) => { const m = String(h.vintage || '').match(/(\d{4})\D*$/); return m ? Number(m[1]) : 2023; };   // "ACS 5-year 2020–2024" -> 2024 (the file is regenerated, so the year is read from its own label)
const NO_M = [5, 8, 11, 14, 17, 20, 23, 26, 29]; const NO_F = NO_M.map((n) => n + 28);
const SPEC = {
  'health.uninsured': { year: 2023, table: 'C27001', all: 'B27001', rate: { num: [4, 7, 10], den: [1] }, allRate: { num: [...NO_M, ...NO_F], den: [1] } },
  acs_poverty_rate: { year: 2023, table: 'B17001', all: 'B17001', rate: { num: [2], den: [1] } },
  acs_unemployment_rate: { year: 2023, table: 'C23002', all: 'B23025', rate: { num: [8, 13, 21, 26], den: [6, 11, 19, 24] }, allRate: { num: [5], den: [3] } },
  acs_homeownership_rate: { year: 2023, table: 'B25003', all: 'B25003', rate: { num: [2], den: [1] } },
  acs_median_household_income: { year: 2023, table: 'B19013', all: 'B19013', median: 1 },
};
const rows = [];
const cells = {};
const bump = (k) => { cells[k] = (cells[k] || 0) + 1; };

async function truthAcs(id, race) {
  const s = SPEC[id];
  const grpId = race === 'ne_state_avg' ? s.all : s.table + L[race];
  const g = await pullGroup(s.year, 'acs5', grpId, 'state');
  const v = g.status === 'ok' ? g.rows.get('31')?.vars : null;
  if (!v) return null;
  if (s.median) return { value: evaluate({ kind: 'median', var: s.median }, v)?.value ?? null, kind: 'median', table: grpId };
  const spec = race === 'ne_state_avg' && s.allRate ? s.allRate : s.rate;
  const r = evaluate({ kind: 'rate', ...spec }, v);
  return { value: r?.value ?? null, kind: 'rate', table: grpId, den: r?.den ?? null };
}

const SAHIE_YEAR = (() => { const h = hs.headline_indicators.find((x) => /^SAHIE/i.test(x.vintage || '')); return h ? vintageYear(h) : 2022; })();
async function truthSahie() {
  const r = await censusGet(`${API}/timeseries/healthins/sahie?get=NAME,PCTUI_PT,PCTUI_MOE,RACECAT,RACE_DESC&for=state:31&time=${SAHIE_YEAR}&AGECAT=0&SEXCAT=0&IPRCAT=0`);
  const out = {};
  for (const x of r.slice(1)) out[x[3]] = { value: Number(x[1]), moe: Number(x[2]), desc: x[4] };
  return out;
}
const SAHIE_RACE = { ne_state_avg: '0', white: '1', black: '2', hispanic: '3', asian: '5', aian: '4', nhpi: '6', multiracial: '7' };

function add({ id, race, year, served, api, v, step }) {
  rows.push({ series_id: `home:${id}`, indicator_id: `home_stats.${id}`, geo_level: 'state', geo_id: '31', race, year, served_value: served, api_value: api.value, api_moe: api.moe ?? null, abs_diff: v.abs_diff, rel_diff: v.rel_diff, root_cause: v.root_cause, severity: v.severity, pipeline_step: step, proposed_fix: 'regenerate the curated headline from the verified API/shard value (public/data/home_stats.json is typed by hand)', note: v.note || '', source_file: 'home_stats.json', status: v.status });
  bump(`home|${id}|state|${year}|_n`); bump(`home|${id}|state|${year}|${v.status}`);
}

const sahie = await truthSahie().catch(() => ({}));
for (const h of hs.headline_indicators) {
  const id = h.indicator_id;
  const rbr = h.rates_by_race || {};
  const isSahie = /^SAHIE/i.test(h.vintage || '');
  const yr = vintageYear(h);
  if (SPEC[id]) SPEC[id].year = yr;
  const state = rbr.ne_state_avg?.rate;
  for (const [race, o] of Object.entries(rbr)) {
    let api, kind = h.unit === 'usd' ? 'median' : 'rate', year = yr;
    if (isSahie) {
      const t = sahie[SAHIE_RACE[race]];
      api = { value: t ? t.value : null, moe: t?.moe ?? null, kind };
    } else if (SPEC[id]) {
      const t = await truthAcs(id, race);
      api = { value: t ? t.value : null, kind: t ? t.kind : kind };
    } else continue;
    const v = classify({ served: { value: o.rate }, api });
    add({ id, race, year, served: o.rate, api, v, step: 'public/data/home_stats.json (curated headline_indicators; typed values)' });
    // derived: rr = rate / state average
    if (o.rr !== null && o.rr !== undefined && state && o.rate !== null) {
      const expect = o.rate / state;
      const dv = classify({ served: { value: o.rr }, api: { value: expect, kind: 'rate', tolAbs: 0.0051 } });
      add({ id: `${id}.rr`, race, year, served: o.rr, api: { value: expect }, v: dv, step: 'home_stats.json derived rr = rate / ne_state_avg' });
    }
  }
  // top-level black / white / rate_ratio consistency
  if (rbr.black && h.black !== rbr.black.rate) add({ id: `${id}.black`, race: 'black', year: 0, served: h.black, api: { value: rbr.black.rate }, v: classify({ served: { value: h.black }, api: { value: rbr.black.rate, kind: 'rate' } }), step: 'home_stats.json duplicated field' });
  if (rbr.white && h.white !== rbr.white.rate) add({ id: `${id}.white`, race: 'white', year: 0, served: h.white, api: { value: rbr.white.rate }, v: classify({ served: { value: h.white }, api: { value: rbr.white.rate, kind: 'rate' } }), step: 'home_stats.json duplicated field' });
  if (h.black != null && h.white) {
    const rr = h.black / h.white;
    const v = classify({ served: { value: h.rate_ratio }, api: { value: rr, kind: 'rate', tolAbs: 0.0051 } });
    add({ id: `${id}.rate_ratio`, race: 'black_over_white', year: 0, served: h.rate_ratio, api: { value: rr }, v, step: 'home_stats.json derived rate_ratio = black / white' });
  }
}
for (const g of hs.topEquityGaps || []) {
  const h = hs.headline_indicators.find((x) => x.indicator_id === g.indicator_id);
  if (!h) { bump('home|topEquityGaps|state|0|orphan'); continue; }
  for (const [k, ref] of [['black_rate', h.black], ['white_rate', h.white], ['rate_ratio', h.rate_ratio]]) {
    const v = classify({ served: { value: g[k] }, api: { value: ref, kind: 'rate', tolAbs: 0.0051 } });
    add({ id: `topEquityGaps.${g.indicator_id}.${k}`, race: k, year: 0, served: g[k], api: { value: ref }, v, step: 'home_stats.json topEquityGaps duplicates headline values' });
  }
}

const ledgerFile = path.join(OUT, 'ledger.jsonl');
const countsFile = path.join(OUT, 'counts.json');
const bad = rows.filter((r) => ['mismatch', 'coverage_gap'].includes(r.status));
// idempotent: drop this script's earlier rows (series_id 'home:*') from the ledger and counts before appending
if (fs.existsSync(ledgerFile)) fs.writeFileSync(ledgerFile, fs.readFileSync(ledgerFile, 'utf8').split('\n').filter((l) => l && !l.includes('"series_id":"home:')).map((l) => l + '\n').join(''));
if (bad.length) fs.appendFileSync(ledgerFile, bad.map((r) => JSON.stringify(r)).join('\n') + '\n');
const counts = fs.existsSync(countsFile) ? JSON.parse(fs.readFileSync(countsFile, 'utf8')) : { cells: {} };
for (const k of Object.keys(counts.cells)) if (k.startsWith('home|')) delete counts.cells[k];
for (const [k, n] of Object.entries(cells)) counts.cells[k] = (counts.cells[k] || 0) + n;
fs.writeFileSync(countsFile, JSON.stringify(counts));
console.log(`home stats: ${rows.length} comparisons, ${bad.length} mismatches`);
for (const r of bad) console.log([r.indicator_id, r.race, r.served_value, r.api_value, r.root_cause, r.severity].join(' | '));
