// source-verify / lib / backends / crdc-legacy.mjs   (Wave 2B: ED CRDC 2023-24, the 11 legacy "fold" ids ap_enrollment ... gifted_talented, state + county)
// The legacy series come from a sibling script outside the repo (Desktop/State of Black Nebraska/staging/race_data_pipeline/education_enrollment/fetch_education_enrollment_race.py)
// that reads the ORIGINAL 2023-24 zip. Its documented rule (header of that script), re-implemented here from the raw cells:
//   value = 100 * sum(students of the race in the topic file) / sum(enrollment of the race, SCH_ENR), over every Nebraska school of the topic file, rounded to 4 decimals;
//   male + female + non-binary cells summed, a reserve-coded (negative) cell is read as 0 (this differs from the extended family, which treats it as unknown: reported, not corrected);
//   county = the school's county in the SEDA school-to-county crosswalk (Stanford CEPA, seda_crosswalk_6.0_NE.csv; the latest year row of the school), fallback = the NDE county
//   membership file by district; schools with no county count in the state only.
import fs from 'node:fs';
import { loadFile, RACES } from './crdc-core.mjs';
import { csvSplit } from './wave2b-common.mjs';

export const SEDA_FILE = process.env.CRDC_SEDA_FILE || 'C:/Users/meeha/Desktop/State of Black Nebraska/procedure data/trackC/Education/r9_extra/seda/seda_crosswalk_6.0_NE.csv';
export const NDE_FILE = process.env.CRDC_NDE_FILE || 'C:/Users/meeha/Desktop/State of Black Nebraska/procedure data/trackC/Education/nde_data_reports/CountyMembershipByGrade_20242025.csv';
export const LEGACY = {
  ap_enrollment: { file: 'Advanced_Placement', enr: 'SCH_APENR' }, algebra1_enrollment: { file: 'Algebra_I', enr: 'SCH_MATHENR_ALG1' }, algebra2_enrollment: { file: 'Algebra_II', enr: 'SCH_MATHENR_ALGT1' },
  biology_enrollment: { file: 'Biology', enr: 'SCH_SCIENR_BIOL' }, chemistry_enrollment: { file: 'Chemistry', enr: 'SCH_SCIENR_CHEM' }, physics_enrollment: { file: 'Physics', enr: 'SCH_SCIENR_PHYS' },
  calculus_enrollment: { file: 'Calculus', enr: 'SCH_MATHENR_CALC' }, computer_science_enrollment: { file: 'Computer_Science', enr: 'SCH_CSENR' }, geometry_enrollment: { file: 'Geometry', enr: 'SCH_MATHENR_GEOM' },
  gifted_talented: { file: 'Gifted_and_Talented', enr: 'SCH_GTENR' }, dual_enrollment: { file: 'Dual_Enrollment', enr: 'SCH_DUALENR' },
};
const NE_COUNTIES = '001 Adams,003 Antelope,005 Arthur,007 Banner,009 Blaine,011 Boone,013 Box Butte,015 Boyd,017 Brown,019 Buffalo,021 Burt,023 Butler,025 Cass,027 Cedar,029 Chase,031 Cherry,033 Cheyenne,035 Clay,037 Colfax,039 Cuming,041 Custer,043 Dakota,045 Dawes,047 Dawson,049 Deuel,051 Dixon,053 Dodge,055 Douglas,057 Dundy,059 Fillmore,061 Franklin,063 Frontier,065 Furnas,067 Gage,069 Garden,071 Garfield,073 Gosper,075 Grant,077 Greeley,079 Hall,081 Hamilton,083 Harlan,085 Hayes,087 Hitchcock,089 Holt,091 Hooker,093 Howard,095 Jefferson,097 Johnson,099 Kearney,101 Keith,103 Keya Paha,105 Kimball,107 Knox,109 Lancaster,111 Lincoln,113 Logan,115 Loup,117 Madison,119 McPherson,121 Merrick,123 Morrill,125 Nance,127 Nemaha,129 Nuckolls,131 Otoe,133 Pawnee,135 Perkins,137 Phelps,139 Pierce,141 Platte,143 Polk,145 Red Willow,147 Richardson,149 Rock,151 Saline,153 Sarpy,155 Saunders,157 Scotts Bluff,159 Seward,161 Sheridan,163 Sherman,165 Sioux,167 Stanton,169 Thayer,171 Thomas,173 Thurston,175 Valley,177 Washington,179 Wayne,181 Webster,183 Wheeler,185 York';
const FIPS_BY_NAME = new Map(NE_COUNTIES.split(',').map((s) => [s.slice(4).toUpperCase(), '31' + s.slice(0, 3)]));

let refMemo = null;
/** { seda: Map(ncessch -> county fips), nde: Map(leaid -> county fips) } */
export function countyRefs() {
  if (refMemo) return refMemo;
  const seda = new Map();
  const lines = fs.readFileSync(SEDA_FILE, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const h = csvSplit(lines[0]); const ix = (n) => h.indexOf(n);
  const [inc, iy, ic, is] = [ix('ncessch'), ix('year'), ix('countyid'), ix('stateabb')];
  const best = new Map();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue; const f = csvSplit(lines[i]);
    if (f[is] !== 'NE') continue;
    const k = f[inc].padStart(12, '0'), y = Number(f[iy]);
    const cur = best.get(k); if (!cur || y >= cur.y) best.set(k, { y, c: f[ic] ? f[ic].padStart(5, '0') : null });
  }
  for (const [k, v] of best) if (v.c) seda.set(k, v.c);
  const nde = new Map();
  if (fs.existsSync(NDE_FILE)) {
    const nl = fs.readFileSync(NDE_FILE, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/); const nh = csvSplit(nl[0]); const ico = nh.indexOf('CO_DIST'), icn = nh.indexOf('COUNTY_NAME');
    for (let i = 1; i < nl.length; i++) {
      if (!nl[i]) continue; const f = csvSplit(nl[i]); const cd = (f[ico] || '').trim(); if (!cd.includes('-')) continue;
      const leaid = '31' + cd.split('-')[1].trim().padStart(5, '0'); const fips = FIPS_BY_NAME.get((f[icn] || '').trim().toUpperCase());
      if (!nde.has(leaid) && fips) nde.set(leaid, fips);
    }
  }
  refMemo = { seda, nde };
  return refMemo;
}

const pos = (v) => { const s = String(v ?? '').trim(); const x = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s) ? Number(s) : 0; return x > 0 ? x : 0; };   // reserve codes and blanks read as 0
export const sexSum = (rec, base) => ['M', 'F', 'X'].reduce((a, s) => a + (`${base}_${s}` in rec ? pos(rec[`${base}_${s}`]) : 0), 0);

/** Map(`level|gid|race` -> [numerator, denominator]) of one legacy topic (race 'all' = total), or null when the topic file / columns are missing */
export function deriveLegacy(id, year = 2024) {
  const spec = LEGACY[id]; if (!spec) return null;
  const f = loadFile(year, spec.file), e = loadFile(year, 'Enrollment');
  if (!f || !e) return null;
  let pre = Object.keys(RACES).some((R) => f.cols.has(`${spec.enr}_${R}_M`)) ? spec.enr : null;
  if (!pre) { const c = [...f.cols].find((x) => x.endsWith('_HI_M') && x.includes('ENR')); pre = c ? c.replace('_HI_M', '') : null; }
  if (!pre) return null;
  const { seda, nde } = countyRefs();
  const agg = new Map(); const add = (lv, gid, r, n, d) => { const k = `${lv}|${gid}|${r}`; const a = agg.get(k) ?? agg.set(k, [0, 0]).get(k); a[0] += n; a[1] += d; };
  for (const [key, rec] of f.rows) {
    const en = e.rows.get(key);
    const county = seda.get(key) ?? nde.get(key.slice(0, 7)) ?? null;
    let tn = 0;
    for (const R of Object.keys(RACES)) {
      const num = sexSum(rec, `${pre}_${R}`), den = en ? sexSum(en, `SCH_ENR_${R}`) : 0;
      tn += num;
      add('state', '31', RACES[R], num, den); if (county) add('county', county, RACES[R], num, den);
    }
    const td = en ? sexSum(en, 'TOT_ENR') : 0;
    add('state', '31', 'all', tn, td); if (county) add('county', county, 'all', tn, td);
  }
  return { agg, prefix: pre };
}
/** served value of a legacy cell: round(100 x num / den, 4) when den > 0, else no row */
export function legacyValue(a) { if (!a || !(a[1] > 0)) return null; return { value: a[0] / a[1] * 100, num: a[0], den: a[1] }; }
