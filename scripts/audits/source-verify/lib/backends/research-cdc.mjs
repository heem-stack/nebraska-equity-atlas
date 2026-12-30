// source-verify / lib / backends / research-cdc.mjs   (Wave 2B research bulk files: CDC/ATSDR Social Vulnerability Index and Environmental Justice Index, Nebraska)
// Origin rules (publisher files, re-read in place; the project's staging code is not used):
//   SVI (https://svi.cdc.gov/Documents/Data/<release>/csv/...): Nebraska state files (tracts) and Nebraska county files, releases 2010, 2014, 2016, 2018, 2020, 2022. Percentile ranks RPL_THEMES (overall)
//     and RPL_THEME1..4 are published as 0-1 fractions, ranked WITHIN the Nebraska file (state-specific SVI file); the 2010 release spells the columns R_PL_THEMES, R_PL_THEME1..4. -999 = no data
//     (zero population, group quarters, suppressed ACS). Served = 100 x published rank, two decimals. The ranks are the publisher's: nothing is re-ranked here.
//   EJI (https://eji.cdc.gov/Documents/Data/<release>/<release>_CSV/EJI_<release>_Nebraska_CSV.zip): national percentile ranks (0-1 fractions) of the modules (RPL_EJI, RPL_EBM, RPL_SVM, RPL_HVM, climate
//     RPL_CBM and RPL_EJI_CBM from 2024), the five environmental-burden domains (RPL_EBM_DOM1..5), the indicator ranks (EPL_*, 2024) and the indicator values (E_*, 2024). Ranks and the module / domain
//     ranks are served x100 (two decimals); values as published (four decimals) except E_IMPWTR (a fraction in the 2024 file, served as a percent). A negative value / -999 = no data.
import fs from 'node:fs';
import { csvSplit, zipIndex, zipRead } from './wave2b-common.mjs';
import { localOf } from './research-files.mjs';

export const SVI_ID_RX = /^nea_env_svi_/;
export const EJI_ID_RX = /^nea_env_eji_/;

export const SVI_COL = { nea_env_svi_overall: 'RPL_THEMES', nea_env_svi_theme1_socioeconomic: 'RPL_THEME1', nea_env_svi_theme2_household: 'RPL_THEME2', nea_env_svi_theme3_minority: 'RPL_THEME3', nea_env_svi_theme4_housing_transport: 'RPL_THEME4' };

const EJI_MODULE = { overall: 'RPL_EJI', env_burden: 'RPL_EBM', social_vulnerability: 'RPL_SVM', health_vulnerability: 'RPL_HVM', climate_burden: 'RPL_CBM', overall_with_climate: 'RPL_EJI_CBM',
  dom_air_pollution: 'RPL_EBM_DOM1', dom_toxic_sites: 'RPL_EBM_DOM2', dom_built_environment: 'RPL_EBM_DOM3', dom_transportation: 'RPL_EBM_DOM4', dom_water_pollution: 'RPL_EBM_DOM5' };
// indicator stem -> [rank column, value column]
const EJI_IND = { ozone_days: ['EPL_OZONE', 'E_OZONE'], pm25_days: ['EPL_PM', 'E_PM'], diesel_pm: ['EPL_DSLPM', 'E_DSLPM'], air_toxics_cancer: ['EPL_TOTCR', 'E_TOTCR'], near_superfund: ['EPL_NPL', 'E_NPL'],
  near_tri: ['EPL_TRI', 'E_TRI'], near_hazwaste: ['EPL_TSD', 'E_TSD'], near_rmp: ['EPL_RMP', 'E_RMP'], near_park: ['EPL_PARK', 'E_PARK'], housing_pre1980: ['EPL_HOUAGE', 'E_HOUAGE'], walkability: ['EPL_WLKIND', 'E_WLKIND'],
  near_rail: ['EPL_RAIL', 'E_RAIL'], near_highway: ['EPL_ROAD', 'E_ROAD'], near_airport: ['EPL_AIRPRT', 'E_AIRPRT'], impaired_watershed: ['EPL_IMPWTR', 'E_IMPWTR'] };
const EJI_CBM = { extreme_heat_days: 'E_NEHD', smoke_days: 'E_SMOKE', burned_area: 'E_BURN', riverine_flood_freq: 'E_RFLD', strong_wind_freq: 'E_SWND', tornado_freq: 'E_TRND', drought_freq: 'E_DRGT' };
const MODULE_2022 = new Set(['overall', 'env_burden', 'social_vulnerability', 'health_vulnerability', 'dom_air_pollution', 'dom_toxic_sites', 'dom_built_environment', 'dom_transportation', 'dom_water_pollution']);

/** csv text -> { header, rows: Map(key -> fields) } keyed by the column `keyCol` (first occurrence wins) */
export function parseTable(text, keyCol, pad = 0) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = csvSplit(lines[0]).map((h) => h.trim());
  const k = header.indexOf(keyCol);
  if (k < 0) throw new Error(`column ${keyCol} missing in header: ${header.slice(0, 6).join(',')}`);
  const rows = new Map();
  for (let i = 1; i < lines.length; i++) { if (!lines[i]) continue; const f = csvSplit(lines[i]); const key = String(f[k] ?? '').trim().padStart(pad, '0'); if (key && !rows.has(key)) rows.set(key, f); }
  return { header, ix: Object.fromEntries(header.map((h, i) => [h, i])), rows };
}
const numOf = (s) => { const t = String(s ?? '').trim(); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null; };

// ---------- SVI ----------
/** column of a served SVI series in a release (the 2010 release spells it R_PL_*) */
export const sviColumn =(id, year) => { const c = SVI_COL[id]; return c ? (Number(year) === 2010 ? c.replace('RPL_', 'R_PL_') : c) : null; };
/** origin of one SVI cell from a parsed table: { origin, request } (origin.found false for a missing row / blank / -999) */
export function sviOrigin(table, id, year, gid, level) {
  const col = sviColumn(id, year);
  if (!col) return { unver: 'no_origin_rule_for_cell' };
  if (!(col in table.ix)) return { origin: { found: false, value: null }, note: 'column_missing_in_release' };
  const f = table.rows.get(gid);
  if (!f) return { origin: { found: false, value: null }, note: 'geography_not_in_file' };
  const v = numOf(f[table.ix[col]]);
  if (v === null) return { origin: { found: false, value: null }, note: 'blank' };
  if (v < 0) return { origin: { found: false, value: null, sentinel: true }, note: 'no_data_minus_999' };   // -999 = no data
  return { origin: { found: true, value: v * 100, directlyPublished: false, transform: 'scale_x100_of_published_fraction', suppressByRule: null } };
}

// ---------- EJI ----------
/** { col, scale, kind } of a served EJI series in a release, or null when the release does not publish it */
export function ejiRule(id, year) {
  let m;
  if ((m = /^nea_env_eji_rank_(.+)$/.exec(id))) { const c = EJI_IND[m[1]]; return c && Number(year) === 2024 ? { col: c[0], scale: 100, kind: 'rank' } : null; }
  if ((m = /^nea_env_eji_value_(.+)$/.exec(id))) {
    const stem = m[1];
    if (EJI_IND[stem]) return Number(year) === 2024 ? { col: EJI_IND[stem][1], scale: stem === 'impaired_watershed' ? 100 : 1, kind: 'value' } : null;
    if (EJI_CBM[stem]) return Number(year) === 2024 ? { col: EJI_CBM[stem], scale: 1, kind: 'value' } : null;
    return null;
  }
  m = /^nea_env_eji_(.+)$/.exec(id);
  if (m && EJI_MODULE[m[1]]) return Number(year) === 2022 && !MODULE_2022.has(m[1]) ? null : { col: EJI_MODULE[m[1]], scale: 100, kind: 'module' };
  return null;
}
export function ejiOrigin(table, id, year, gid) {
  const rule = ejiRule(id, year);
  if (!rule) return { unver: 'no_origin_rule_for_cell' };
  if (!(rule.col in table.ix)) return { origin: { found: false, value: null }, note: 'column_missing_in_release' };
  const f = table.rows.get(gid);
  if (!f) return { origin: { found: false, value: null }, note: 'geography_not_in_file' };
  const v = numOf(f[table.ix[rule.col]]);
  if (v === null) return { origin: { found: false, value: null }, note: 'blank' };
  if (v < 0) return { origin: { found: false, value: null, sentinel: true }, note: 'no_data_minus_999' };
  return { origin: { found: true, value: v * rule.scale, directlyPublished: rule.scale === 1, transform: rule.scale === 1 ? null : (rule.kind === 'value' ? 'fraction_to_percent_x100' : 'scale_x100_of_published_fraction'), suppressByRule: null } };
}

// ---------- file readers ----------
export function loadSviTable(year, level) {
  const key = `svi/${year}/${level}`; const f = localOf(key);
  if (!f) return null;
  return parseTable(fs.readFileSync(f, 'utf8'), 'FIPS', level === 'county' ? 5 : 11);
}
export function loadEjiTable(year) {
  const f = localOf(`eji/${year}`);
  if (!f) return null;
  const idx = zipIndex(f);
  const names = [...idx.entries.keys()].filter((n) => n.toLowerCase().endsWith('.csv') && !n.toUpperCase().includes('DICT'));
  if (names.length !== 1) throw new Error(`EJI ${year} zip: expected one data csv, found ${names.join(', ')}`);
  return parseTable(zipRead(idx, idx.entries.get(names[0])).toString('latin1'), 'GEOID', 11);
}

/**
 * rows of the SVI / EJI series -> sink.cell / sink.unver. env = { sink, log, used }  (used collects the registry keys of the files actually read)
 */
export function verifySviEji(rows, env) {
  const { sink, log, used } = env;
  const tabs = new Map();
  const table = (kind, year, level) => {
    const k = `${kind}|${year}|${level}`;
    if (!tabs.has(k)) { tabs.set(k, kind === 'svi' ? loadSviTable(year, level) : loadEjiTable(year)); if (tabs.get(k)) used.add(kind === 'svi' ? `svi/${year}/${level}` : `eji/${year}`); }
    return tabs.get(k);
  };
  let n = 0;
  for (const r of rows) {
    const kind = SVI_ID_RX.test(r.id) ? 'svi' : 'eji';
    if ((kind === 'svi' && r.level !== 'county' && r.level !== 'tract') || (kind === 'eji' && r.level !== 'tract')) { sink.unver(r, 'no_origin_rule_for_cell'); continue; }
    const t = table(kind, r.year, r.level);
    if (!t) { sink.unver(r, 'origin_not_published'); continue; }
    const d = kind === 'svi' ? sviOrigin(t, r.id, r.year, r.gid, r.level) : ejiOrigin(t, r.id, r.year, r.gid);
    if (d.unver) { sink.unver(r, d.unver); continue; }
    const request = kind === 'svi' ? `svi.cdc.gov ${r.year} ${r.level === 'tract' ? 'Nebraska.csv' : 'Nebraska_county.csv'} FIPS=${r.gid} col=${sviColumn(r.id, r.year)}` : `eji.cdc.gov EJI_${r.year}_Nebraska_CSV.zip GEOID=${r.gid} col=${ejiRule(r.id, r.year).col}`;
    sink.cell(r, d.origin, request, d.note || '');
    if (++n % 20000 === 0) log(`research svi/eji ${n} cells`);
  }
}
