#!/usr/bin/env node
/**
 * census-verify / raw-vs-shard.mjs - layer check (no network): does each SERVED shard value equal the value in the RAW source file it claims to
 * come from (public/data/<source_file>)?  Catches merge / dedup / stale-cache errors between the pipeline output and the shard builder.
 * Also reports duplicate keys inside one raw file whose values disagree.
 *
 *   node scripts/audits/census-verify/raw-vs-shard.mjs [--levels=state,county] [--years=2014,2024] [--tag=v2]
 * Output: <scratch>/out/layer/{ledger.jsonl,counts.json}
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH } from './lib/census-client.mjs';
import { loadExtract, extractedYears } from './lib/served.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const LVLS = arg('levels', 'state,county').split(',');
const YEARS = arg('years', '2014,2024').split(',');
const TAG = arg('tag', 'v2');
const OUT = path.join(SCRATCH, 'out', 'layer');
fs.mkdirSync(OUT, { recursive: true });
const DATA = path.join(ROOT, 'public', 'data');
const ledger = [];
const counts = { cells: {}, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeIdRecoded: {} };
const bump = (k, n = 1) => { counts.cells[k] = (counts.cells[k] || 0) + n; };
const rowsOf = (j) => (Array.isArray(j) ? j : Object.values(j).find(Array.isArray) || []);
const gidOf = (r) => { const raw = String(r.geography_id ?? r.geo_code_long ?? ''); const lv = String(r.geography_level ?? r.geo_type ?? '').toLowerCase(); return lv === 'state' ? '31' : lv === 'county' || lv === 'zcta' ? raw.slice(-5) : raw; };

for (const level of LVLS) {
  for (const year of extractedYears(level, TAG).filter((y) => YEARS.includes(y))) {
    const served = await loadExtract(level, year, TAG);
    const bySrc = new Map();
    for (const [id, arr] of served) for (const r of arr) { (bySrc.get(r.src) ?? bySrc.set(r.src, []).get(r.src)).push({ id, ...r }); }
    for (const [src, rows] of bySrc) {
      const f = path.join(DATA, src);
      if (!fs.existsSync(f)) { bump(`layer|${src}|${level}|${year}|missing_raw_file`, rows.length); continue; }
      let txt = fs.readFileSync(f, 'utf8'); if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
      const raw = new Map();
      for (const r of rowsOf(JSON.parse(txt))) {
        if (String(r.year) !== year) continue;
        const lv = String(r.geography_level ?? r.geo_type ?? '').toLowerCase();
        if (lv !== level && !(level === 'place' && lv === 'city')) continue;
        const k = `${r.indicator_id ?? r.indicator}|${gidOf(r)}|${r.race_group ?? r.raceth}`;
        const prev = raw.get(k);
        if (prev !== undefined && prev.value !== r.value && !(prev.value == null && r.value == null)) bump(`layer|${src}|${level}|${year}|raw_duplicate_conflict`);
        raw.set(k, r);
      }
      for (const r of rows) {
        const k = `${r.id}|${r.gid}|${r.race}`;
        const rv = raw.get(k);
        bump(`layer|${r.id}|${level}|${year}|_n`);
        if (!rv) { bump(`layer|${r.id}|${level}|${year}|shard_row_not_in_raw`); ledger.push({ series_id: 'layer:shard_vs_raw', indicator_id: r.id, geo_level: level, geo_id: r.gid, race: r.race, year: Number(year), served_value: r.value, api_value: null, api_moe: null, abs_diff: null, rel_diff: null, root_cause: 'served_value_but_api_has_no_estimate', severity: 'medium', pipeline_step: 'scripts/data-pull/wiring/build-geo-shards.mjs', proposed_fix: 'shard row has no counterpart in its source file: rebuild shards', note: `source ${src}`, source_file: src, status: 'mismatch' }); continue; }
        const a = r.value, b = typeof rv.value === 'string' ? Number(rv.value) : rv.value;
        if ((a === null || a === undefined) && (b === null || b === undefined)) { bump(`layer|${r.id}|${level}|${year}|match`); continue; }
        if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))) { bump(`layer|${r.id}|${level}|${year}|match`); continue; }
        if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 0.0056 && Math.abs(a * 100 - Math.round(a * 100)) < 1e-6) { bump(`layer|${r.id}|${level}|${year}|rounding`); continue; }   // shard stores 2 decimals; double rounding of a 3+ decimal raw value differs by at most 0.0055
        bump(`layer|${r.id}|${level}|${year}|mismatch`);
        ledger.push({ series_id: 'layer:shard_vs_raw', indicator_id: r.id, geo_level: level, geo_id: r.gid, race: r.race, year: Number(year), served_value: a, api_value: b ?? null, api_moe: null, abs_diff: typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) : null, rel_diff: null, root_cause: 'duplicate_rows_disagree_merge_dedup', severity: 'high', pipeline_step: 'scripts/data-pull/wiring/build-geo-shards.mjs (shard value differs from raw source file value)', proposed_fix: 'rebuild shards from the corrected raw file; check the apply-fixes / legacy-rules transform for this indicator', note: `raw ${src} = ${b}`, source_file: src, status: 'mismatch' });
      }
    }
    console.log('layer', level, year, 'done');
  }
}
fs.writeFileSync(path.join(OUT, 'ledger.jsonl'), ledger.map((r) => JSON.stringify(r)).join('\n') + (ledger.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'counts.json'), JSON.stringify(counts));
const tot = Object.entries(counts.cells).reduce((a, [k, v]) => { const s = k.split('|')[4]; a[s] = (a[s] || 0) + v; return a; }, {});
console.log(JSON.stringify(tot), 'ledger', ledger.length);
