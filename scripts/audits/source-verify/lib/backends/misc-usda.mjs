// source-verify / lib / backends / misc-usda.mjs   (Wave 2B: USDA ERS Atlas of Rural and Small-Town America + USDA NASS Census of Agriculture, Nebraska)
// Re-derives the served rural_ers_* and rural_nass_ag_* cells from the ORIGINAL bulk files, independently of the pull generators:
//   * ERS Atlas county data files, release 2024: https://www.ers.usda.gov/media/5776/download-the-data-in-csv.zip (People.csv, Jobs.csv, Veterans.csv, VariableNameLookup.csv); one row per county FIPS,
//     one column per variable (varShort); the served value of a cell is the published column value (counts, percents, rates as published).
//   * NASS Quick Stats Census-of-Agriculture bulk files https://www.nass.usda.gov/sites/default/files/datasets/qs.census<year>.txt.gz (tab separated, STATE_ALPHA, AGG_LEVEL_DESC COUNTY / STATE,
//     DOMAIN_DESC TOTAL, SHORT_DESC, VALUE, COUNTY_CODE). VALUE (D) = withheld, (Z) = under half the unit, (NA)/(X)/(S) = not available: none of those is a number. No Quick Stats API key is used.
//     2017 and 2022 publish PRODUCERS by race (alone or in combination, overlapping rows) and 2017 PRINCIPAL producers; 2007 and 2012 publish OPERATORS by race (exclusive races + MULTI-RACE, Hispanic separate).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { zipIndex, zipRead, csvSplit, fingerprint } from './wave2b-common.mjs';
import { atomicWrite } from '../paths.mjs';

export const SYSTEM = 'usda';
export const USDA_ID_RX = /^rural_(ers|nass_ag)_/;
export const SRC_DIRS = [process.env.MISC_USDA_DIR, 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data/raw/src'].filter(Boolean);
export const CACHE_DIR = process.env.MISC_CACHE_DIR || 'C:/Users/meeha/gate-scratch/source-verify/w2b-misc';
export const ERS_URL = 'https://www.ers.usda.gov/media/5776/download-the-data-in-csv.zip';
export const NASS_URL = (y) => `https://www.nass.usda.gov/sites/default/files/datasets/qs.census${y}.txt.gz`;
const PARSER_VERSION = 1;
const find = (name) => { for (const d of SRC_DIRS) { const f = path.join(d, name); if (fs.existsSync(f)) return f; } return null; };

// ---- ERS: (series id, race) -> [file, varShort, expected words of the variable's long name]
const ERS = {};
const ers = (id, race, file, v, words) => { ERS[`${id}|${race}`] = [file, v, words]; };
for (const [race, v, w] of [['white', 'WhiteNonHispanicNum2020', /white/i], ['black', 'BlackNonHispanicNum2020', /black|african/i], ['aian', 'NativeAmericanNonHispanicNum2020', /native|indian/i], ['asian', 'AsianNonHispanicNum2020', /asian/i], ['hispanic', 'HispanicNum2020', /hispanic/i], ['multiracial', 'MultipleRaceNum2020', /multiple|two or more|more than one/i], ['all', 'TotalPop2020', /population/i]]) ers('rural_ers_population_2020', race, 'People.csv', v, w);
for (const [race, v, w] of [['black', 'BlackVetsPct', /black|african/i], ['white', 'WhiteNonHispVetsPct', /white/i], ['hispanic', 'HispanicVetsPct', /hispanic/i], ['other', 'OtherRaceVetsPct', /other/i]]) ers('rural_ers_veterans_race_share', race, 'Veterans.csv', v, w);
ers('rural_ers_veterans_count', 'all', 'Veterans.csv', 'Vets18ONum', /veteran/i);
for (const [id, v, w] of [['rural_ers_emp_share_agriculture', 'PctEmpAgriculture', /agricult/i], ['rural_ers_emp_share_mining', 'PctEmpMining', /mining/i], ['rural_ers_emp_share_manufacturing', 'PctEmpManufacturing', /manufactur/i], ['rural_ers_emp_share_public_admin', 'PctEmpGovt', /govern|public/i]]) ers(id, 'all', 'Jobs.csv', v, w);
ers('rural_ers_net_migration_rate_2010_2019', 'all', 'People.csv', 'NetMigrationRate1019', /migration/i);
ers('rural_ers_natural_change_rate_2010_2019', 'all', 'People.csv', 'NaturalChangeRate1019', /natural/i);
for (const [race, v, w] of [['all', 'PopChangeRate1020', /change/i], ['white', 'NonHispWhitePopChangeRate1020', /white/i], ['black', 'NonHispBlackPopChangeRate1020', /black|african/i], ['aian', 'NonHispNatAmerPopChangeRate1020', /native|indian/i], ['asian', 'NonHispAsianPopChangeRate1020', /asian/i], ['hispanic', 'HispanicPopChangeRate1020', /hispanic/i], ['multiracial', 'MultipleRacePopChangeRate1020', /multiple|two or more|more than one/i]]) ers('rural_ers_population_change_2010_2020', race, 'People.csv', v, w);

/** ERS zip (long format FIPS, State, County, Attribute, Value) -> { tables: { 'People.csv': { fips: { varShort: string } } }, lookup: { varShort: varLong } } */
export function readErsZip(file) {
  const idx = zipIndex(file); const tables = {}; let lookup = {};
  for (const [name, ent] of idx.entries) {
    const base = name.replace(/^.*\//, ''); if (!/\.csv$/i.test(base)) continue;
    const lines = zipRead(idx, ent).toString('latin1').replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]).map((c) => c.trim());
    if (base === 'VariableNameLookup.csv') { const a = h.indexOf('varShort'), b = h.indexOf('varLong'); for (const l of lines.slice(1)) { if (!l) continue; const f = csvSplit(l); lookup[f[a]] = f[b]; } continue; }
    const fi = h.indexOf('FIPS'), ai = h.indexOf('Attribute'), vi = h.indexOf('Value'); if (fi < 0 || ai < 0 || vi < 0) continue; const t = {};   // long format: one row per county and attribute
    for (const l of lines.slice(1)) { if (!l) continue; const f = csvSplit(l); const fips = String(f[fi]).trim().padStart(5, '0'); if (!fips.startsWith('31')) continue; (t[fips] ??= {})[f[ai]] = f[vi]; }
    tables[base] = t;
  }
  return { tables, lookup };
}

// ---- NASS
const RACE = { WHITE: 'white', 'BLACK OR AFRICAN AMERICAN': 'black', 'AMERICAN INDIAN OR ALASKA NATIVE': 'aian', ASIAN: 'asian', 'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER': 'nhpi', HISPANIC: 'hispanic', 'MULTI-RACE': 'multiracial', '(ALL)': 'all' };
const RNAME = Object.fromEntries(Object.entries(RACE).map(([k, v]) => [v, k]));
/** series id -> function(race, year) -> SHORT_DESC (or null when the series has no such cell) */
const NASS = {
  rural_nass_ag_producers: (r) => `PRODUCERS, ${RNAME[r]} - NUMBER OF PRODUCERS`, rural_nass_ag_operations_with_producer: (r) => `PRODUCERS, ${RNAME[r]} - NUMBER OF OPERATIONS`, rural_nass_ag_acres_operated: (r) => `PRODUCERS, ${RNAME[r]} - ACRES OPERATED`,
  rural_nass_ag_principal_producers: (r) => `PRODUCERS, PRINCIPAL, ${RNAME[r]} - NUMBER OF PRODUCERS`, rural_nass_ag_principal_operations: (r) => `PRODUCERS, PRINCIPAL, ${RNAME[r]} - NUMBER OF OPERATIONS`, rural_nass_ag_principal_acres: (r) => `PRODUCERS, PRINCIPAL, ${RNAME[r]} - ACRES OPERATED`,
  rural_nass_ag_operators: (r) => `OPERATORS, ${RNAME[r]} - NUMBER OF OPERATORS`, rural_nass_ag_operations_with_operator: (r) => `OPERATORS, ${RNAME[r]} - NUMBER OF OPERATIONS`, rural_nass_ag_acres_operated_by_operators: (r) => `OPERATORS, ${RNAME[r]} - ACRES OPERATED`,
  rural_nass_ag_farm_operations: () => 'FARM OPERATIONS - NUMBER OF OPERATIONS', rural_nass_ag_farm_acres: () => 'FARM OPERATIONS - ACRES OPERATED',
};
const WANT = new Set(); for (const f of Object.values(NASS)) for (const r of Object.keys(RNAME)) { const s = f(r); if (s) WANT.add(s); }

/** Nebraska TOTAL-domain county / state rows of one Quick Stats census file -> { 'gid|SHORT_DESC': [VALUE, CV] } */
export async function readNass(file, year) {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let ix = null; const out = {};
  for await (const line of rl) {
    if (!ix) { const h = line.split('\t').map((c) => c.trim()); ix = Object.fromEntries(h.map((c, i) => [c, i])); for (const c of ['STATE_ALPHA', 'AGG_LEVEL_DESC', 'DOMAIN_DESC', 'SHORT_DESC', 'VALUE', 'COUNTY_CODE', 'YEAR']) if (!(c in ix)) throw new Error('Quick Stats header lacks ' + c); continue; }
    const f = line.split('\t'); if (f[ix.STATE_ALPHA] !== 'NE' || f[ix.DOMAIN_DESC] !== 'TOTAL' || f[ix.YEAR] !== String(year)) continue;
    const lvl = f[ix.AGG_LEVEL_DESC]; if (lvl !== 'COUNTY' && lvl !== 'STATE') continue;
    const sd = f[ix.SHORT_DESC]; if (!WANT.has(sd)) continue;
    const gid = lvl === 'STATE' ? '31' : '31' + f[ix.COUNTY_CODE].trim().padStart(3, '0');
    const k = `${gid}|${sd}`; if (k in out) out[k].push(f[ix.VALUE].trim()); else out[k] = [f[ix.VALUE].trim()];
  }
  return out;
}
const nassNum = (v) => { const s = String(v).trim(); return /^-?[\d,]+(\.\d+)?$/.test(s) ? Number(s.replace(/,/g, '')) : null; };

export function makeUsda({ log }) {
  const mem = {};
  async function ersData() {
    if (mem.ers) return mem.ers;
    const f = find('atlas_csv.zip'); if (!f) return (mem.ers = { status: 'nofile' });
    const fp = { name: 'download-the-data-in-csv.zip', url: ERS_URL, ...fingerprint(f) }; const cf = path.join(CACHE_DIR, 'usda-ers.json');
    try { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); if (c.parser === PARSER_VERSION && JSON.stringify(c.file) === JSON.stringify(fp)) return (mem.ers = { status: 'ok', ...c }); } catch { /* rebuild */ }
    const d = readErsZip(f); atomicWrite(cf, JSON.stringify({ parser: PARSER_VERSION, file: fp, ...d })); return (mem.ers = { status: 'ok', file: fp, ...d });
  }
  async function nassData(year) {
    const k = 'nass' + year; if (mem[k]) return mem[k];
    const f = find(`qs.census${year}.txt.gz`); if (!f) return (mem[k] = { status: 'nofile' });
    const fp = { name: `qs.census${year}.txt.gz`, url: NASS_URL(year), ...fingerprint(f) }; const cf = path.join(CACHE_DIR, `usda-nass-${year}.json`);
    try { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); if (c.parser === PARSER_VERSION && JSON.stringify(c.file) === JSON.stringify(fp)) return (mem[k] = { status: 'ok', ...c }); } catch { /* rebuild */ }
    log(`misc-usda: reading qs.census${year}.txt.gz (heavy: run under the machine lock)`);
    const data = await readNass(f, year); atomicWrite(cf, JSON.stringify({ parser: PARSER_VERSION, file: fp, data })); return (mem[k] = { status: 'ok', file: fp, data });
  }
  return { ersData, nassData, prov: { get files() { return Object.values(mem).map((m) => m.file).filter(Boolean); } } };
}

export async function deriveUsdaCell({ r, src }) {
  if (r.id.startsWith('rural_ers_')) {
    const spec = ERS[`${r.id}|${r.race}`]; if (!spec || r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const D = await src.ersData(); if (D.status !== 'ok') return { unver: 'bulk_file_not_api' };
    const [file, v, words] = spec; const request = `USDA ERS Atlas ${file} county ${r.gid} ${v}`;
    if (!words.test(D.lookup[v] || '')) return { unver: 'no_origin_rule_for_cell' };   // the variable's published long name does not say what the series claims
    const row = D.tables[file]?.[r.gid]; if (!row) return { origin: { found: false, value: null }, request, why: 'county_not_in_origin' };
    const n = nassNum(row[v]);
    return n === null ? { origin: { found: false, value: null }, request, why: 'origin_blank_or_flagged' } : { origin: { found: true, value: n, directlyPublished: true, transform: null, suppressByRule: null }, request };
  }
  const fn = NASS[r.id]; if (!fn) return { unver: 'no_origin_rule_for_cell' };
  if (r.level !== 'county' && r.level !== 'state') return { unver: 'no_origin_rule_for_cell' };
  const sd = fn(r.race); if (!sd || (!(r.race in RNAME) && !/^FARM/.test(sd))) return { unver: 'no_origin_rule_for_cell' };
  const D = await src.nassData(Number(r.year)); if (D.status !== 'ok') return { unver: 'bulk_file_not_api' };
  const request = `USDA NASS qs.census${r.year}.txt.gz Nebraska ${r.level} ${r.gid} "${sd}"`;
  const vals = D.data[`${r.gid}|${sd}`]; if (!vals) return { origin: { found: false, value: null }, request, why: 'no_row_in_origin' };
  if (vals.length > 1) return { unver: 'no_origin_rule_for_cell' };   // two rows of the same description: not a unique published value
  const n = nassNum(vals[0]);
  return n === null ? { origin: { found: false, value: null }, request, why: `nass_value_${vals[0]}` } : { origin: { found: true, value: n, directlyPublished: true, transform: null, suppressByRule: null }, request };
}
