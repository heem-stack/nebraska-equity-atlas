// Downloads layer: the raw public/data files users download vs the shard values /results serves, for the race-count series (all rows, all years in the file).
import './lib/boot.mjs';
import fs from 'node:fs';
import { servedRows } from './lib/engine.mjs';
const FILES = [
  ['geo_indicators_demographics_acs5_statecounty_2019_2024.json', ['state', 'county'], 'acs5_b01001_population'],
  ['geo_indicators_demographics_acs5_place_2024.json', ['place'], 'acs5_b01001_population'],
  ['geo_indicators_demographics_acs5_tract_2024.json', ['tract'], 'acs5_b01001_population'],
  ['geo_indicators_demographics_acs5_zcta_2024.json', ['zcta'], 'acs5_b01001_population'],
  ['geo_indicators_demographics_dec_pl94171_2010_2020.json', ['state', 'county', 'place', 'tract'], 'dec_pl94171_population'],
  ['geo_indicators_demographics_pep_v2025_2020_2025.json', ['state', 'county'], 'pep_v2025_population'],
];
const res = [];
for (const [f, levels, id] of FILES) {
  const raw = JSON.parse(fs.readFileSync('public/data/' + f, 'utf8').replace(/^\uFEFF/, ''));
  const rows = (Array.isArray(raw) ? raw : raw.rows || raw.data || []).filter((r) => r.indicator_id === id && r.value != null && !r.suppressed);
  const idx = new Map(); for (const r of rows) idx.set(`${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`, r.value);
  let n = 0, ok = 0, miss = 0, diff = 0; const ex = [];
  for (const level of levels) for (const y of (id.startsWith('dec') ? ['2010', '2020'] : id.startsWith('pep') ? ['2020','2021','2022','2023','2024','2025'] : ['2024'])) for await (const r of servedRows(level, y, new Set([id]))) {
    if (r.value === null) continue; n++;
    const cands = [`${level}|${r.gid}|${r.race}|${y}`, `${level}|${r.gid.replace(/^City:/, '')}|${r.race}|${y}`];
    const k = cands.find((c) => idx.has(c));
    if (!k) { miss++; if (ex.length < 3) ex.push(['missing', cands[0]]); continue; }
    if (Math.abs(idx.get(k) - r.value) < 0.5) ok++; else { diff++; if (ex.length < 3) ex.push(['diff', k, idx.get(k), r.value]); }
  }
  res.push({ file: f, raw_rows: rows.length, served_cells: n, equal: ok, not_in_raw: miss, different: diff, ex });
}
console.log(JSON.stringify(res, null, 1));
