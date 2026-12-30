#!/usr/bin/env node
/**
 * stage-chr-missing-cells.mjs -- p2-integrate (R-2, Q10 decided by the user: include the County Health Rankings cells that the both-Black-and-White policy omitted).
 * Stages the 1,510 published CHR 2025 county cells that no served shard carries (White 1,066 where Black is blank, Hispanic 307, AIAN 87, Asian 49, NHPI 1;
 * package stat-apidata-fixdata/chr_2025_missing_cells, built from analytic_data2025_v2.csv) as ONE new row file, so the normal intake (integrate-batch.mjs)
 * validates, registers and shards it. Nothing is replaced: every key is a cell the served shards lack.
 *   - measure = the indicator label ("CHR 2025: Life Expectancy"), exactly as the served Black and White rows carry it (a blank measure would be a second measure of the id)
 *   - raceth = race slug (the page maps race from it; without it the intake lint RACE gate rejected the 87 AIAN and 1 NHPI rows)
 *   - the SOURCE FLAG: CHR flags Premature Death (v001) as Unreliable per race; a row whose CHR race flag is 1 gets quality_flag 'chr_unreliable_flag' (value kept, not hidden);
 *     CHR publishes no flag for the other measures. A row CHR publishes without a 95 percent interval carries no moe (precision shown as not published, never invented).
 *   node scripts/data-pull/wiring/stage-chr-missing-cells.mjs [--pkg <dir>] [--csv <analytic_data2025_v2.csv>]   (python -I is not needed: the flag file is read here)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const PKG = arg('pkg', 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/stat-apidata-fixdata/chr_2025_missing_cells');
const CSV = arg('csv', 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/chr_dl/analytic_data2025_v2.csv');
const OUT = path.join(ROOT, 'public', 'data', 'geo_indicators_health_chr_missing_cells_2025.json');
const rows = JSON.parse(fs.readFileSync(path.join(PKG, 'rows.json'), 'utf8').replace(/^\uFEFF/, '')); const list = Array.isArray(rows) ? rows : rows.rows;
// CHR race flag columns (v001 Premature Death; v037 low birthweight has an all-race flag only)
const FLAG_COL = { nea_health_chr_ypll_rate: { code: 'v001', race: { white: 'white', hispanic: 'hispanic', aian: 'aian', asian: 'asian', nhpi: 'nhopi' } } };
const parseCsv = (t) => { const out = []; let cur = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { cur.push(f); f = ''; } else if (c === '\n') { cur.push(f); out.push(cur); cur = []; f = ''; } else if (c !== '\r') f += c; } return out; };
const csv = parseCsv(fs.readFileSync(CSV, 'utf8').replace(/^\uFEFF/, '')); const code = csv[1]; const ix = Object.fromEntries(code.map((c, i) => [c, i]));
const byFips = new Map(); for (const l of csv.slice(2)) if (l[ix.statecode] === '31') byFips.set(String(l[ix.fipscode]).padStart(5, '0'), l);
let flagged = 0, noCi = 0;
const out = list.map((r) => {
  // raceth = the race slug, as the served CHR rows carry it (the results page maps race from raceth first; the lint RACE gate failed 88 AIAN/NHPI rows without it)
  const row = { ...r, measure: r.indicator, raceth: r.race_group };
  // labels as the served CHR rows spell them (the page's race map reads these exact spellings; CHR groups are non-Hispanic, registry race_basis nonhispanic_all says so)
  if (r.race_group === 'nhpi') row.raceth_label = 'Native Hawaiian or Other Pacific Islander';
  if (r.race_group === 'aian') row.raceth_label = 'American Indian or Alaska Native';
  const fc = FLAG_COL[r.indicator_id];
  if (fc && fc.race[r.race_group]) { const l = byFips.get(String(r.geography_id)); const v = l?.[ix[`${fc.code}_race_${fc.race[r.race_group]}_flag`]]; if (v === '1') { row.quality_flag = 'chr_unreliable_flag'; flagged++; } }
  if (row.moe === null || row.moe === undefined) { delete row.moe; noCi++; }
  delete row.numerator; delete row.denominator; // CHR race columns carry no numerators
  return row;
});
const seen = new Set(); for (const r of out) { const k = [r.indicator_id, r.geography_level, r.geography_id, r.year, r.race_group].join('|'); if (seen.has(k)) throw new Error(`duplicate key ${k}`); seen.add(k); }
fs.mkdirSync(path.join(ROOT, 'scripts', 'data-pull', 'fixdata'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-pull', 'fixdata', 'chr_2025_missing_cells.rows.json'), JSON.stringify(list));
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`chr_2025_missing_cells: ${out.length} rows -> public/data/${path.basename(OUT)}; CHR unreliable-flagged ${flagged}; without a published interval ${noCi}`);
