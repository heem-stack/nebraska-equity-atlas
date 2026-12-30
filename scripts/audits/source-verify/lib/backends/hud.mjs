// source-verify / lib / backends / hud.mjs   (Wave 2C)
// Place-based designations of HUD's open ArcGIS feature services (services.arcgis.com/VTyQ9soqVukalItT, keyless) joined with Census tract populations:
//   designation lists (origin = the HUD service, queried for Nebraska tracts; one call per list):
//     Opportunity Zones 2018 (Opportunity_Zones layer 13, GEOID10) and 2027 (OpportunityZones2, FIPS), OZ 2.0 eligible tracts (OZ2EligibleCensusTracts, eligible_lic = 1),
//     HUD Qualified Census Tracts 2024 / 2025 / 2027 (three QUALIFIED_CENSUS_TRACTS services) and the housing series hud_qct_* 2025 / 2026,
//     NMTC low-income-community flags (NMTC20: NMTC_LIC_INC, HI_MI_CNTY_LIC_TRACT; every tract served 1 / 0), persistent-poverty tracts (2020_Persistent_Poverty_Census_Tracts)
//   populations (origin = the Census API, exhaustive: tract, county and state in one call each): 2020 PL 94-171 (api.census.gov/data/2020/dec/pl) for 2020-tract lists,
//     2010 SF1 (api.census.gov/data/2010/dec/sf1) for the 2010-tract Opportunity Zones
// Derived cells follow scripts/data-pull/econ_dev/place/03_build_designation_rows.py exactly: tract_count = designated tracts of the area that exist in the tract universe of the vintage;
//   pop = sum of the tracts' population of the race group; pop_share = 100 x pop / area population of the group (hidden when that is zero); pop_composition = 100 x group pop / all pop of the tracts.
// NOT reachable through an API (reason bulk_file_not_api): CDFI-certified institution counts (CDFI Fund xlsx list) and NMTC QLICI dollars / project counts (CDFI Fund public data release xlsx).
// The generator staged the OZ lists from the CDFI Fund / Treasury files; the HUD ArcGIS layers are the independent API route (the generator's own 07_verify.py compared the two).
// Never writes public/data, never applies a fix.
import { smallGet, num, emit } from './small-common.mjs';

export const SYSTEM = 'hud-arcgis-feature-services';
const HUD = 'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const API = 'https://api.census.gov/data';
const DESIGN_RX = /^econdev_(oz_eligible|oz|qct|nmtc_lic|nmtc_hm|persistent_poverty)_(designated|tract_count|pop_share|pop_composition|pop)$/;
export const BULK_IDS = ['econdev_cdfi_certified_count', 'econdev_cdfi_native_certified_count', 'econdev_nmtc_qlici_dollars', 'econdev_nmtc_project_count'];
export const claims = (id) => DESIGN_RX.test(id) || id === 'hud_qct_designated' || id === 'hud_qct_tract_count' || BULK_IDS.includes(id);

// cohorts: `${prog}|${year}` -> how to read the designated tract set and which tract vintage its populations use
const L = (svc, layer, where, fields, order, key, ok = () => true) => ({ svc, layer, where, fields, order, key, ok });
export const COHORTS = {
  'oz|2018': { vint: '2010', src: L('Opportunity_Zones', 13, "STATE='31'", 'GEOID10,STATE,COUNTY,TRACT,Rural', 'OBJECTID', 'GEOID10') },
  'oz|2027': { vint: '2020', src: L('OpportunityZones2', 0, "STATE_FIPS='31'", 'FIPS,QOZID,STATE_FIPS', 'OBJECTID', 'FIPS') },
  'oz_eligible|2027': { vint: '2020', src: L('OZ2EligibleCensusTracts', 0, "STATE='31'", 'GEOID,eligible_lic,STATE', 'OBJECTID', 'GEOID', (a) => Number(a.eligible_lic) === 1) },
  'qct|2024': { vint: '2020', src: L('QUALIFIED_CENSUS_TRACTS__2003776292342308532', 0, "STATE='31'", 'GEOID,STATE,COUNTY,TRACT,NAME', 'FID', 'GEOID') },
  'qct|2025': { vint: '2020', src: L('QUALIFIED_CENSUS_TRACTS', 0, "STATE='31'", 'GEOID,STATE,COUNTY,TRACT,NAME', 'OBJECTID', 'GEOID') },
  'qct|2027': { vint: '2020', src: L('QUALIFIED_CENSUS_TRACTS_2026', 0, "STATE='31'", 'GEOID,STATE,COUNTY,TRACT,NAME', 'OBJECTID', 'GEOID') },
  'nmtc_lic|2020': { vint: '2020', src: L('NMTC20', 0, "STCNTY LIKE '31%'", 'GEOID,STCNTY,NMTC_LIC_INC,HI_MI_CNTY_LIC_TRACT', 'OBJECTID', 'GEOID', (a) => Number(a.NMTC_LIC_INC) === 1), all: true },
  'nmtc_hm|2020': { vint: '2020', src: L('NMTC20', 0, "STCNTY LIKE '31%'", 'GEOID,STCNTY,NMTC_LIC_INC,HI_MI_CNTY_LIC_TRACT', 'OBJECTID', 'GEOID', (a) => Number(a.HI_MI_CNTY_LIC_TRACT) === 1), all: true },
  'persistent_poverty|2020': { vint: '2020', src: L('2020_Persistent_Poverty_Census_Tracts', 0, "GEOID20 LIKE '31%'", 'GEOID20,PvR2000,PvR2010,PvR2020,prpv_fl', 'FID', 'GEOID20') },
  'hud_qct|2025': { vint: '2020', src: L('QUALIFIED_CENSUS_TRACTS', 0, "STATE='31'", 'GEOID,STATE,COUNTY,TRACT,NAME', 'OBJECTID', 'GEOID') },
  'hud_qct|2026': { vint: '2020', src: L('QUALIFIED_CENSUS_TRACTS_2026', 0, "STATE='31'", 'GEOID,STATE,COUNTY,TRACT,NAME', 'OBJECTID', 'GEOID') },
};
// race slug -> [2020 PL variable, 2010 SF1 variable] (econ_dev/place/common.py RACES)
export const RACE_VARS = { all: ['P1_001N', 'P003001'], white: ['P2_005N', 'P005003'], black: ['P1_004N', 'P003003'], aian: ['P1_005N', 'P003004'], asian: ['P1_006N', 'P003005'], nhpi: ['P1_007N', 'P003006'], other: ['P1_008N', 'P003007'], multiracial: ['P1_009N', 'P003008'], hispanic: ['P2_002N', 'P004003'] };
const VARS = { 2020: Object.values(RACE_VARS).map((v) => v[0]), 2010: Object.values(RACE_VARS).map((v) => v[1]) };

/** credential-free ArcGIS query URL (one page) */
export function arcgisUrl(c, offset = 0) {
  const q = new URLSearchParams({ where: c.where, outFields: c.fields, returnGeometry: 'false', f: 'json', orderByFields: c.order, resultOffset: String(offset), resultRecordCount: '1000' });
  return `${HUD}/${c.svc}/FeatureServer/${c.layer}/query?${q.toString()}`;
}
const popUrl = (vint, level) => {
  const geo = level === 'state' ? 'for=state:31' : level === 'county' ? 'for=county:*&in=state:31' : 'for=tract:*&in=state:31&in=county:*';
  const ds = vint === '2020' ? '2020/dec/pl' : '2010/dec/sf1';
  return `${API}/${ds}?get=NAME,${VARS[vint].join(',')}&${geo}`;
};

export function makeGetter({ rec } = {}) {
  const lists = new Map(); const pops = new Map();
  return {
    /** designated tract list of a source: { all: Set(GEOID) of every tract the layer lists, designated: Set(GEOID) satisfying ok() } | { missing | blocked | nf } */
    async list(src) {
      const k = JSON.stringify([src.svc, src.layer, src.where]);
      if (!lists.has(k)) {
        const feats = []; let out = null;
        for (let off = 0; ; off += 1000) {
          const r = await smallGet({ source: 'hud', vintage: 'arcgis', url: arcgisUrl(src, off), gapMs: 400 });
          rec?.noteOrigin(SYSTEM, `${src.svc}/${src.layer}`, 'arcgis', r.fetched_at, r.from);
          if (r.status !== 'ok' || !r.body || !Array.isArray(r.body.features)) { out = r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true }; break; }
          feats.push(...r.body.features.map((f) => f.attributes));
          if (!r.body.exceededTransferLimit && r.body.features.length < 1000) break;
        }
        lists.set(k, out || { feats });
      }
      return lists.get(k);
    },
    /** population by tract / county / state for a tract vintage: Map(gid -> { slug: n }) per level */
    async pop(vint, level) {
      const k = `${vint}|${level}`;
      if (!pops.has(k)) {
        const r = await smallGet({ source: 'census', vintage: vint, url: popUrl(vint, level), keyParam: KEY, gapMs: 270, rateBucket: 'census' });
        rec?.noteOrigin('census-decennial', vint === '2020' ? 'dec/pl' : 'dec/sf1', vint, r.fetched_at, r.from);
        if (r.status !== 'ok' || !Array.isArray(r.body) || r.body.length < 2) pops.set(k, r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true });
        else {
          const h = r.body[0]; const ix = Object.fromEntries(h.map((c, i) => [c, i])); const m = new Map();
          for (const x of r.body.slice(1)) {
            const gid = level === 'state' ? '31' : level === 'county' ? '31' + x[ix.county] : '31' + x[ix.county] + x[ix.tract];
            const o = {}; for (const [slug, v] of Object.entries(RACE_VARS)) o[slug] = num(x[ix[v[vint === '2020' ? 0 : 1]]]);
            m.set(gid, o);
          }
          pops.set(k, { m });
        }
      }
      return pops.get(k);
    },
  };
}

const reasonOfT = (t) => (t.missing ? 'cache_miss_offline' : t.blocked ? 'source_blocked' : 'origin_not_published');
const sumRace = (m, tracts) => { const o = {}; for (const s of Object.keys(RACE_VARS)) o[s] = tracts.reduce((a, g) => a + (m.get(g)?.[s] || 0), 0); return o; };

/** per-cohort derived tables, memoised: { designated: Set, listed: Set, matched: Set, tractPop, countyPop, statePop } or { fail } */
async function cohort(getter, memo, key) {
  if (memo.has(key)) return memo.get(key);
  const c = COHORTS[key]; const [prog, year] = key.split('|');
  const L = await getter.list(c.src); if (!L.feats) { const f = { fail: reasonOfT(L) }; memo.set(key, f); return f; }
  const T = await getter.pop(c.vint, 'tract'), C = await getter.pop(c.vint, 'county'), S = await getter.pop(c.vint, 'state');
  for (const t of [T, C, S]) if (!t.m) { const f = { fail: reasonOfT(t) }; memo.set(key, f); return f; }
  const listed = new Set(L.feats.map((a) => String(a[c.src.key])).filter((g) => g.startsWith('31')));
  const designated = new Set(L.feats.filter((a) => String(a[c.src.key]).startsWith('31') && c.src.ok(a)).map((a) => String(a[c.src.key])));
  const matched = new Set([...designated].filter((g) => T.m.has(g)));
  const out = { prog, year, c, listed, designated, matched, T: T.m, C: C.m, S: S.m };
  memo.set(key, out); return out;
}

export function deriveCell(co, suffix, level, gid, race) {
  if (suffix === 'designated') {
    if (level !== 'tract') return { found: false, why: 'no_rule_for_level' };
    if (co.c.all) return co.listed.has(gid) ? { found: true, value: co.designated.has(gid) ? 1 : 0 } : { found: false, why: 'tract_not_in_origin_list' };
    return co.designated.has(gid) ? { found: true, value: 1 } : { found: true, value: 0, why: 'tract_not_designated_in_origin' };
  }
  if (level !== 'county' && level !== 'state') return { found: false, why: 'no_rule_for_level' };
  const tl = level === 'state' ? [...co.matched] : [...co.matched].filter((g) => g.slice(0, 5) === gid);
  if (suffix === 'tract_count') return { found: true, value: tl.length, transform: 'count_of_designated_tracts' };
  const area = (level === 'state' ? co.S : co.C).get(gid); if (!area) return { found: false, why: 'area_not_in_census_response' };
  const inT = sumRace(co.T, tl);
  if (!(race in RACE_VARS)) return { found: false, why: 'unknown_race_group' };
  if (suffix === 'pop') return { found: true, value: inT[race], transform: 'sum_of_tract_populations' };
  if (suffix === 'pop_share') return area[race] > 0 ? { found: true, value: (100 * inT[race]) / area[race], transform: 'share_pct_of_area_group_population' } : { found: false, why: 'zero_population_in_area' };
  if (suffix === 'pop_composition') return tl.length && inT.all > 0 ? { found: true, value: (100 * inT[race]) / inT.all, transform: 'share_pct_of_designated_tract_residents' } : { found: false, why: 'no_residents_in_designated_tracts' };
  return { found: false, why: 'no_rule' };
}

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const memo = new Map();
  for (const level of levels.filter((l) => ['state', 'county', 'tract', 'zcta'].includes(l))) {   // zcta: only the bulk-file CDFI counts have rows there
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!idIn.has(id)) continue;
        const decimals = meta.get(id)?.decimals ?? null; const yr = String(year);
        if (level === 'zcta' && !BULK_IDS.includes(id)) continue;
        if (BULK_IDS.includes(id)) { for (const r of rows) rec.unverifiableCell({ id, level, year: yr, served: r, reason: 'bulk_file_not_api' }); continue; }
        const m = id.match(DESIGN_RX); const hud = id.startsWith('hud_qct_');
        const prog = hud ? 'hud_qct' : m[1]; const suffix = hud ? id.slice('hud_qct_'.length) : m[2];
        const key = `${prog}|${year}`;
        if (!COHORTS[key]) { for (const r of rows) rec.unverifiableCell({ id, level, year: yr, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
        const co = await cohort(getter, memo, key);
        for (const r of rows) {
          if (co.fail) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: co.fail }); continue; }
          const d = deriveCell(co, suffix, level, r.gid, r.race);
          const origin = { found: d.found, value: d.value ?? null, moe: null, directlyPublished: !d.transform, transform: d.transform || null, suppressByRule: null };
          emit({ rec, id, level, year: yr, r, decimals, origin, root: d.why, request: `HUD ArcGIS ${co.c.src.svc}/${co.c.src.layer} where ${co.c.src.where} + Census ${co.c.vint === '2020' ? '2020 dec/pl' : '2010 dec/sf1'} ${level} ${r.gid}${r.race && r.race !== 'all' ? ' ' + r.race : ''}` });
        }
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('hud: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const base = {
    source: { system: SYSTEM, api: 'services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/{service}/FeatureServer/{layer}/query', dataset: 'HUD ArcGIS open feature services' },
    vintage: { rule: 'served year = the year of the designation list; tract populations: 2010 SF1 for 2010-tract lists, 2020 PL 94-171 for 2020-tract lists' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with (4 decimals for shares)' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'designation lists and decennial counts carry no margin of error (2020 counts carry disclosure-avoidance noise)' },
  };
  if (BULK_IDS.includes(id)) return { ...base, source: { system: SYSTEM, api: 'cdfifund.gov bulk xlsx (not an API)', dataset: id.includes('cdfi') ? 'CDFI Fund certified CDFI list' : 'NMTC Public Data Release' }, request: { template: 'https://www.cdfifund.gov/sites/default/files/{file}.xlsx', note: 'BULK FILE, not an API: reported bulk_file_not_api by the verifier' }, vintage: { rule: id.includes('cdfi') ? 'list as of 2026-11-16 (served year 2026)' : 'served year = NMTC origination year' }, geography: { levels: id.includes('nmtc') ? ['state', 'county', 'tract'] : ['state', 'county', 'zcta'] }, selection: { file: id.includes('cdfi') ? 'List of Currently Certified CDFIs (Nebraska rows; headquarters county and ZCTA)' : 'Projects sheet (QLICI amount, 2020 census tract, origination year)' }, transform: { id: 'sum_of_lines', formula: id.includes('dollars') ? 'sum of Project QLICI Amount by tract / county / state and origination year' : 'count of rows by area' }, generator: ['scripts/data-pull/econ_dev/place/04_build_cdfi_nmtc_rows.py'] };
  const hud = id.startsWith('hud_qct_'); const m = id.match(DESIGN_RX);
  const prog = hud ? 'hud_qct' : m[1]; const suffix = hud ? id.slice(8) : m[2];
  const cohorts = Object.entries(COHORTS).filter(([k]) => k.startsWith(prog + '|')).map(([k, v]) => `${k.split('|')[1]}: ${v.src.svc} layer ${v.src.layer} where ${v.src.where}`);
  return {
    ...base,
    request: { template: `${HUD}/{service}/FeatureServer/{layer}/query?where={where}&outFields={fields}&returnGeometry=false&f=json; Census ${hud ? '' : 'api.census.gov/data/{2020/dec/pl|2010/dec/sf1}?get=NAME,{race variables}&for={tract:*|county:*|state:31}'}`, note: 'keyless; one call per list and one per (vintage, level)' },
    geography: { levels: suffix === 'designated' ? ['tract'] : hud ? ['county'] : ['state', 'county'] },
    selection: { lists: cohorts, race: suffix.startsWith('pop') ? 'slug -> PL 94-171 P1 / P2 variable (white = not Hispanic, black = alone any ethnicity, hispanic = any race); 2010 SF1 P003 / P004 / P005 equivalents' : 'not by race' },
    transform: suffix === 'designated' ? { id: 'published_value', formula: 'flag from the HUD layer (1 = listed / flag set; NMTC: 1 or 0 for every listed tract)' } : suffix === 'tract_count' ? { id: 'sum_of_lines', formula: 'count of designated tracts of the area that exist in the tract universe of the vintage' } : suffix === 'pop' ? { id: 'sum_of_lines', formula: 'sum of the residents of the group in the designated tracts of the area' } : { id: 'share_pct', formula: suffix === 'pop_share' ? '100 x residents of the group in designated tracts / residents of the group in the area (hidden when zero)' : '100 x residents of the group in designated tracts / all residents of the designated tracts' },
    generator: hud ? ['scripts/data-pull/housing/hud_qct.mjs'] : ['scripts/data-pull/econ_dev/place/01_pull_designations.py', 'scripts/data-pull/econ_dev/place/02_pull_populations.py', 'scripts/data-pull/econ_dev/place/03_build_designation_rows.py'],
  };
}
