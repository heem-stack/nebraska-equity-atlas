// source-verify / lib / backends / research-coi.mjs   (Wave 2B research bulk files: Child Opportunity Index 3.0-2024, ZIP codes (ZCTA), Nebraska)
// Origin: the publisher's ZIP-code files (diversitydatakids.org, Brandeis University), each zip holding data.csv + dictionary.csv:
//   ZIP codes, overall index and domains (COI 3.0-2024).zip  : r_HE_nat / r_SE_nat = Child Opportunity Score (1-100, nationally normed) of the health & environment and social & economic domains
//   ZIP codes, subdomains (COI 3.0-2024).zip                 : 14 subdomains x { c5 level (Very Low..Very High), r score (1-100), z z-score } x { nat, stt (state normed), met (metro normed) }
// Columns of this backend, by the publisher's dictionary: z_<SUB>_stt (state-normed subdomain z-scores), r_<SUB>_nat (national subdomain scores), r_<SUB>_stt (state-normed scores), c5_<SUB>_stt (state-normed
// level: Very Low=1 .. Very High=5, the served "quintile"). Subdomain codes: ED_SP secondary and post-secondary education, HE_EP pollution, HE_HR health resources, HE_SE safety-related resources,
// HE_HE healthy environments, SE_EI concentrated socio-economic inequity, SE_EO employment, SE_ER economic resources, SE_HQ housing resources, SE_WL wealth.
// The generator of the COI fold files is not in the repository (no pull script writes the coi30_* ids), so the column of each served id was fixed by comparing the served values with the dictionary columns:
// every served cell of every series equals exactly one column (see the report; the table below is that mapping). Where the served LABEL names something other than the publisher's own label of that column,
// the report lists it as a labelling finding: the value is verified against the column it came from, which is not the thing the label says.
// Cache: the Nebraska rows (zip prefix 68 / 69, state_fips 31) of the two original zips, with the fingerprint of each zip recorded inside; rebuilt when a fingerprint changes.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { csvSplit, zipIndex, zipStream, fingerprint } from './wave2b-common.mjs';
import { atomicWrite } from '../paths.mjs';
import { localOf } from './research-files.mjs';

export const COI_ID_RX = /^coi30_/;
export const COI_CACHE = process.env.RESEARCH_CACHE_DIR ? path.join(process.env.RESEARCH_CACHE_DIR, 'coi-ne.json') : 'C:/Users/meeha/gate-scratch/source-verify/w2b-research/coi-ne.json';
const LEVEL = { 'Very Low': 1, Low: 2, Moderate: 3, High: 4, 'Very High': 5 };

/** served id -> { col, file, kind } (kind: num = published number, level = c5 text label -> 1..5) */
export const COI_MAP = {
  coi30_employment_opp_zcta: { col: 'z_SE_EO_stt', file: 'sub' }, coi30_employment_rate_zcta: { col: 'z_SE_ER_stt', file: 'sub' }, coi30_health_resources_zcta: { col: 'z_HE_HR_stt', file: 'sub' },
  coi30_housing_quality_zcta: { col: 'z_SE_HQ_stt', file: 'sub' }, coi30_income_level_zcta: { col: 'z_SE_EI_stt', file: 'sub' }, coi30_lead_exposure_zcta: { col: 'z_HE_EP_stt', file: 'sub' },
  coi30_school_proficiency_zcta: { col: 'z_ED_SP_stt', file: 'sub' }, coi30_wealth_level_zcta: { col: 'z_SE_WL_stt', file: 'sub' }, coi30_health_environment_zcta: { col: 'z_HE_HE_stt', file: 'sub' },
  coi30_health_socioeconomic_zcta: { col: 'z_HE_SE_stt', file: 'sub' },
  coi30_health_environment_rank_zcta: { col: 'r_HE_HE_stt', file: 'sub' }, coi30_health_socioeconomic_rank_zcta: { col: 'r_HE_SE_stt', file: 'sub' },
  coi30_he_env_quality: { col: 'r_HE_EP_nat', file: 'sub' }, coi30_he_food_access: { col: 'r_HE_SE_nat', file: 'sub' }, coi30_he_health_access: { col: 'r_HE_HR_nat', file: 'sub' }, coi30_he_housing_quality: { col: 'r_HE_HE_nat', file: 'sub' },
  coi30_se_employment: { col: 'r_SE_EO_nat', file: 'sub' }, coi30_se_hq_jobs: { col: 'r_SE_HQ_nat', file: 'sub' }, coi30_se_income: { col: 'r_SE_EI_nat', file: 'sub' }, coi30_se_low_poverty: { col: 'r_SE_ER_nat', file: 'sub' }, coi30_se_wealth: { col: 'r_SE_WL_nat', file: 'sub' },
  coi30_he_overall: { col: 'r_HE_nat', file: 'overall' }, coi30_se_overall: { col: 'r_SE_nat', file: 'overall' },
  coi30_health_environment_quintile_zcta: { col: 'c5_HE_HE_stt', file: 'sub', kind: 'level' }, coi30_health_socioeconomic_quintile_zcta: { col: 'c5_HE_SE_stt', file: 'sub', kind: 'level' },
  coi30_housing_quintile_zcta: { col: 'c5_SE_HQ_stt', file: 'sub', kind: 'level' }, coi30_income_quintile_zcta: { col: 'c5_SE_EI_stt', file: 'sub', kind: 'level' },
};
/** publisher's own label of each column used (data dictionary of the two zips), to flag served labels that say something else */
export const COI_COL_LABEL = {
  z_SE_EO_stt: 'employment subdomain', z_SE_ER_stt: 'economic resources subdomain', z_HE_HR_stt: 'health resources subdomain', z_SE_HQ_stt: 'housing resources subdomain', z_SE_EI_stt: 'concentrated socio-economic inequity subdomain',
  z_HE_EP_stt: 'pollution subdomain', z_ED_SP_stt: 'secondary and post-secondary education subdomain', z_SE_WL_stt: 'wealth subdomain', z_HE_HE_stt: 'healthy environments subdomain', z_HE_SE_stt: 'safety-related resources subdomain',
  r_HE_HE_stt: 'healthy environments subdomain', r_HE_SE_stt: 'safety-related resources subdomain', r_HE_EP_nat: 'pollution subdomain', r_HE_SE_nat: 'safety-related resources subdomain', r_HE_HR_nat: 'health resources subdomain',
  r_HE_HE_nat: 'healthy environments subdomain', r_SE_EO_nat: 'employment subdomain', r_SE_HQ_nat: 'housing resources subdomain', r_SE_EI_nat: 'concentrated socio-economic inequity subdomain', r_SE_ER_nat: 'economic resources subdomain',
  r_SE_WL_nat: 'wealth subdomain', r_HE_nat: 'health and environment domain', r_SE_nat: 'social and economic domain', c5_HE_HE_stt: 'healthy environments subdomain', c5_HE_SE_stt: 'safety-related resources subdomain',
  c5_SE_HQ_stt: 'housing resources subdomain', c5_SE_EI_stt: 'concentrated socio-economic inequity subdomain',
};
const colsOf = (file) => [...new Set(Object.values(COI_MAP).filter((m) => m.file === file).map((m) => m.col))];

/** stream one original zip's data.csv and keep the wanted columns of the Nebraska ZIP rows -> Map('zip|year' -> {col: text}) */
export async function scanCoiZip(zipFile, wanted, out = new Map()) {
  const idx = zipIndex(zipFile); const ent = idx.entries.get('data.csv');
  if (!ent) throw new Error('data.csv missing in ' + zipFile);
  const rl = readline.createInterface({ input: zipStream(idx, ent), crlfDelay: Infinity });
  let ix = null;
  for await (const line of rl) {
    if (!ix) { const h = csvSplit(line.replace(/^\uFEFF/, '')); ix = Object.fromEntries(h.map((c, i) => [c, i])); for (const c of ['zip', 'year', 'state_fips', ...wanted]) if (!(c in ix)) throw new Error(`COI column ${c} missing in ${zipFile}`); continue; }
    const c0 = line.charCodeAt(0) === 34 ? line.charCodeAt(1) : line.charCodeAt(0);   // fast reject: ZIP codes of Nebraska start with 6 (68xxx, 69xxx)
    if (c0 !== 54 || !line.length) continue;
    const f = csvSplit(line); const zip = f[ix.zip];
    if (!/^6[89]\d{3}$/.test(zip) || f[ix.state_fips] !== '31') continue;
    const k = `${zip}|${f[ix.year]}`; const o = out.get(k) ?? {};
    for (const c of wanted) o[c] = f[ix[c]];
    out.set(k, o);
  }
  return out;
}

/** the Nebraska cache (built once, then read): { sources: [{key,size,sha256}], rows: { 'zip|year': {col: text} } }; null when the originals are missing */
export async function loadCoiCache({ log = () => {}, rebuild = false } = {}) {
  const files = { overall: localOf('coi/overall'), sub: localOf('coi/sub') };
  if (!files.overall || !files.sub) return null;
  const sources = Object.entries(files).map(([key, f]) => ({ key, ...fingerprint(f) }));
  if (!rebuild) {
    try {
      const c = JSON.parse(fs.readFileSync(COI_CACHE, 'utf8'));
      if (JSON.stringify(c.sources) === JSON.stringify(sources)) return c;
      log('coi cache stale (source fingerprint changed): rebuilding');
    } catch { /* build */ }
  }
  const t0 = Date.now(); const m = new Map();
  await scanCoiZip(files.overall, colsOf('overall'), m); await scanCoiZip(files.sub, colsOf('sub'), m);
  const cache = { version: 1, built_utc: new Date().toISOString(), sources, rows: Object.fromEntries([...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) };
  atomicWrite(COI_CACHE, JSON.stringify(cache));
  log(`coi cache built: ${m.size} zip-years in ${Math.round((Date.now() - t0) / 1000)}s`);
  return cache;
}

/** origin of one COI cell from the cache rows: { origin, request, unver } */
export function coiOrigin(rows, id, gid, year, servedValue = null) {
  const m = COI_MAP[id];
  if (!m) return { unver: 'no_origin_rule_for_cell' };
  const request = `COI 3.0-2024 ZIP ${m.file === 'sub' ? 'subdomains' : 'overall index and domains'} zip=${gid} year=${year} col=${m.col}`;
  const row = rows[`${gid}|${year}`];
  const t = row ? String(row[m.col] ?? '').trim() : '';
  if (!row || t === '') {
    // the ZIP has no observation for the served year: say which other year (if any) carries the served value (a latest observation labelled with a later year)
    let note = row ? 'blank' : 'zip_year_not_in_file';
    if (typeof servedValue === 'number') for (let y = 2024; y >= 2012; y--) { const o = rows[`${gid}|${y}`]; const x = o ? (m.kind === 'level' ? LEVEL[String(o[m.col] ?? '').trim()] : Number(String(o[m.col] ?? '').trim() || NaN)) : undefined; if (Number.isFinite(x) && Math.abs(x - servedValue) <= 0.00006) { note = `value_is_the_${y}_observation_served_as_${year}`; break; } }
    return { origin: { found: false, value: null }, request, note };
  }
  if (m.kind === 'level') { const q = LEVEL[t]; return q === undefined ? { origin: { found: false, value: null }, request, note: 'unknown_level_label' } : { origin: { found: true, value: q, directlyPublished: false, transform: 'level_label_to_1_5', suppressByRule: null }, request }; }
  const v = Number(t);
  return Number.isFinite(v) ? { origin: { found: true, value: v, directlyPublished: true, transform: null, suppressByRule: null }, request } : { origin: { found: false, value: null }, request, note: 'not_numeric' };
}

export async function verifyCoi(rows, env) {
  const { sink, log, used } = env;
  const cache = await loadCoiCache({ log });
  if (!cache) { for (const r of rows) sink.unver(r, 'origin_not_published'); return; }
  used.add('coi/overall'); used.add('coi/sub');
  for (const r of rows) {
    if (r.level !== 'zcta') { sink.unver(r, 'no_origin_rule_for_cell'); continue; }
    const d = coiOrigin(cache.rows, r.id, r.gid, r.year, r.value);
    if (d.unver) { sink.unver(r, d.unver); continue; }
    sink.cell(r, d.origin, d.request, d.note || '');
  }
}
