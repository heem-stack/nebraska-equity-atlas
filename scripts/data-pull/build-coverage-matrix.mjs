// Coverage matrix for the housing / demographics / education indicators: race group x geography level x year x indicator.
// DENOMINATOR = what the SOURCE publishes: the Census API's own geography list for that table-year (geos_in_source) x the race groups the
// table tabulates x the indicators derived from it, recorded by the pulls in .cache/rows/*.cov.json. NUMERATOR = rows actually present in the
// output files named by scripts/data-pull/manifests/housing_demographics_education.json.
// Per cell the matrix states one of: value | flagged-suppressed (row present, value hidden, MOE kept) | source zero population | source returned no
// estimate | race not tabulated by the source | table/vintage not published | MISSING (source published a value/flag we have no row for; must be 0).
// Usage: node scripts/data-pull/build-coverage-matrix.mjs   -> scripts/data-pull/reports/hde-coverage-matrix.json (+ .md summary)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, OUT_DIR } from './_shared-hde/census.mjs';
import { ROWS_DIR } from './_shared-hde/engine.mjs';

const REPORTS = path.join(ROOT, 'scripts', 'data-pull', 'reports');
fs.mkdirSync(REPORTS, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'housing_demographics_education.json'), 'utf8'));

// ---- numerator: rows we publish ----
const ours = new Map(); // `${id}|${geo}|${year}|${race}` -> [value, flagged]
for (const o of manifest.outputs) {
  const rows = JSON.parse(fs.readFileSync(path.join(OUT_DIR, o.file), 'utf8').replace(/^\uFEFF/, ''));
  for (const r of rows) {
    const k = `${r.indicator_id}|${r.geography_level}|${r.year}|${r.race_group}`;
    const e = ours.get(k) ?? [0, 0];
    if (r.suppressed) e[1]++; else e[0]++;
    ours.set(k, e);
  }
}

// ---- denominator: what the source published ----
const cells = new Map(); // key -> {geos, ok, supp, zero, nul, nottab}
const notPublished = []; // table-years the source does not carry
const geoCounts = {};    // geo -> year -> [min,max] of geographies the source listed
let covFiles = 0;
for (const f of fs.readdirSync(ROWS_DIR).filter((x) => x.endsWith('.cov.json'))) {
  const m = f.match(/^(A1)?([A-Z][A-Z0-9]+)_(state|county|place|zcta|tract)_(\d{4})\.cov\.json$/);
  if (!m) continue;
  const [, a1, tbl, geo, yr] = m;
  const year = Number(yr);
  if (tbl === 'DECPL' || tbl === 'PEP' || tbl === 'HUDQCT') continue;
  const c = JSON.parse(fs.readFileSync(path.join(ROWS_DIR, f), 'utf8'));
  covFiles++;
  if (c.not_published) { notPublished.push({ table: (a1 ? 'ACS1 ' : 'ACS5 ') + tbl, geo, year, reason: c.not_published }); continue; }
  const gc = ((geoCounts[(a1 ? 'acs1:' : tbl === 'SPP' ? 'spp:' : 'acs5:') + geo] ??= {})[year] ??= c.geos_in_source ?? c.zctas_in_universe);
  for (const [ind, byRace] of Object.entries(c.tally ?? {})) {
    const id = a1 ? ind.replace(/^acs5_/, 'acs1_') : ind;
    for (const [race, st] of Object.entries(byRace)) {
      const k = `${id}|${geo}|${year}|${race}`;
      const e = cells.get(k) ?? { geos: 0, ok: 0, supp: 0, zero: 0, nul: 0, nottab: 0 };
      e.geos += 0;
      e.ok += st.ok ?? 0; e.supp += st.suppressed ?? 0; e.zero += st.zero_population ?? 0; e.nul += st.no_estimate ?? 0; e.nottab += st.not_tabulated ?? 0;
      cells.set(k, e);
    }
  }
}

// ---- reconcile ----
const matrix = {}; const byGeo = {}; const missingList = [];
const bump = (o, k, n) => { o[k] = (o[k] ?? 0) + n; };
for (const [k, e] of cells) {
  const [id, geo, year, race] = k.split('|');
  const [ov, of] = ours.get(k) ?? [0, 0];
  const published = e.ok + e.supp;
  // zcta: placeholder rows (zero population / no estimate) are ours too, so compare published cells only against value rows + flagged rows
  const have = ov + of;
  const missing = Math.max(0, published - have);
  (((matrix[id] ??= {})[geo] ??= {})[year] ??= {})[race] = [e.ok, e.supp, e.zero, e.nul, e.nottab, ov, of, missing];
  const g = (byGeo[geo] ??= { source_cells: 0, source_value: 0, source_flagged_suppressed: 0, source_zero_population: 0, source_no_estimate: 0, source_not_tabulated: 0, ours_value_rows: 0, ours_flagged_rows: 0, missing: 0 });
  g.source_cells += e.ok + e.supp + e.zero + e.nul + e.nottab; g.source_value += e.ok; g.source_flagged_suppressed += e.supp; g.source_zero_population += e.zero; g.source_no_estimate += e.nul; g.source_not_tabulated += e.nottab;
  g.ours_value_rows += ov; g.ours_flagged_rows += of; g.missing += missing;
  if (missing) missingList.push({ id, geo, year: Number(year), race, missing });
}

const out = {
  generated_at: new Date().toISOString(),
  definition: 'denominator = cells the source itself lists (Census API geography list x race groups the table tabulates x derived indicators), from the pull accounting; numerator = rows in the published output files',
  statuses: ['source_value', 'source_flagged_suppressed', 'source_zero_population', 'source_no_estimate', 'source_not_tabulated', 'ours_value_rows', 'ours_flagged_rows', 'missing'],
  cell_array_order: 'matrix[indicator][geo][year][race] = [source value, source flagged-suppressed, source zero population, source no estimate, race not tabulated, our value rows, our flagged rows, MISSING]',
  totals_by_geography_level: byGeo,
  geographies_listed_by_source: geoCounts,
  table_vintages_not_published_by_source: notPublished,
  missing_cells: missingList.length,
  missing_sample: missingList.slice(0, 50),
  matrix,
};
fs.writeFileSync(path.join(REPORTS, 'hde-coverage-matrix.json'), JSON.stringify(out));

let md = `# Coverage matrix: housing / demographics / education (generated ${out.generated_at})\n\n`;
md += `Denominator = what the source publishes (Census API geography list per table-vintage x race groups tabulated x indicators). Numerator = rows in public/data.\n\n`;
md += `| geography level | source cells | source values | source flagged-suppressed | zero population (source) | no estimate (source) | race not tabulated | our value rows | our flagged rows | MISSING |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
for (const [geo, g] of Object.entries(byGeo)) md += `| ${geo} | ${g.source_cells} | ${g.source_value} | ${g.source_flagged_suppressed} | ${g.source_zero_population} | ${g.source_no_estimate} | ${g.source_not_tabulated} | ${g.ours_value_rows} | ${g.ours_flagged_rows} | ${g.missing} |\n`;
md += `\nTable-vintages the source does not carry (proof recorded per entry in the JSON): ${notPublished.length}\n`;
fs.writeFileSync(path.join(REPORTS, 'hde-coverage-matrix.md'), md);
console.log(md);
console.log('cov files:', covFiles, ' missing cells:', missingList.length);
