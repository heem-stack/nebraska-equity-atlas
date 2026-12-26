#!/usr/bin/env node
// Builds fix-reports\topic-race-counts-code-sweep.csv (+ rules json) from code-sweep-analysis.json, served-dup.json and the fixed evidence below.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib/engine.mjs';
const FIX = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const A = JSON.parse(fs.readFileSync(path.join(OUT, 'code-sweep-analysis.json'), 'utf8'));
const idx = JSON.parse(fs.readFileSync('public/data/geo_shards/index.json', 'utf8')); const served = new Set(idx.sources);
const fam = (f) => f.replace(/^geo_indicators_/, '').replace(/\.json$/, '').replace(/_suppressed$/, '').replace(/_(19|20)\d\d(_\d{4})?$/, '').replace(/_p\d$/, '').replace(/_(place|county|zcta|tract|statecounty|state)(_.*)?$/, '');
const SYS_A = { '01': 'White', '02': 'Black', '03': 'Hispanic/Latino', '04': 'Asian alone', '05': 'American Indian/Alaska Native', '06': 'Native Hawaiian/Pacific Islander', '07': 'Two or more races', '08': 'Some other race' };
// how each family's race codes were checked against the SOURCE's own definition
const SRC = [
  [/^cancer_uscs/, 'CDC USCS Selectors_Race (live lookup): 8 White NH, 11 Black NH, 12 AIAN NH, 13 Asian and Pacific Islander NH, 14 Asian NH, 15 NHPI NH, 6 Hispanic, 1 All', 'live source code list; pipeline RACE_INC/RACE_MORT equal it (6 of 6 codes)', 6, 6],
  [/^(education_ccd|education_assess|education_crdc_ext_t[12]|education_highered|education_census_backfill)/, 'Urban Education Data API race codes 1 White, 2 Black, 3 Hispanic, 4 Asian, 5 AIAN, 6 NHPI, 7 Two or more, 99 Total', 'code map verified empirically: NE 2021 enrollment by code (64.1/6.6/20.5/2.9/1.3/0.2/4.4 %) vs ACS under-18 (67.1 NH White/5.7/18.3/2.5/1.3/0.04 %): same ranking, within 3 points', 7, 7],
  [/^education_crdc/, 'OCR CRDC column suffixes HI Hispanic, AM AIAN, AS Asian, HP NHPI, BL Black, WH White, TR Two or more races (CRDC data notes)', 'documented codebook; pipeline RACE map (crdc_core.py) equal to it; not live-API verified', null, null],
  [/^workforce_(lodes|lehd)/, 'LEHD LODES RAC: CR01 White, CR02 Black, CR03 AIAN, CR04 Asian, CR05 NHPI, CR07 Two or more; CT02 Hispanic', 'documented codebook (LODES format doc); pipeline map equal; not live-API verified', null, null],
  [/^workforce_qwi/, 'Census QWI race A1 White, A2 Black, A3 AIAN, A4 Asian, A5 NHPI, A7 Two+ ; ethnicity A2 Hispanic', 'documented codebook; metadata endpoint publishes no value list; not live-API verified', null, null],
  [/^econdev_abs/, 'Census ABS RACE_GROUP 00 All, 30 White, 40 Black, 50 AIAN, 60 Asian, 70 NHPI', 'documented codebook; pipeline map (abs_owner.py) equal; live metadata call returned no value list', null, null],
  [/^disability_(nsch|idea|hcbs)/, 'NSCH SC_RACE_R 1 White, 2 Black, 3 AIAN, 4 Asian, 5 NHPI, 7 Two+; T-MSIS TAF race labels (Asian and Pacific Islander combined)', 'documented codebooks; HCBS "asian" is Asian AND Pacific Islander combined', null, null],
  [/^criminal_justice_fbi/, 'FBI NIBRS/SHR race values (White, Black or African American, American Indian or Alaska Native, Asian, Native Hawaiian or Other Pacific Islander, Unknown)', 'documented definitions; not live-API sampled in this sweep', null, null],
];
const srcOf = (family) => SRC.find(([rx]) => rx.test(family)) ?? [null, 'pipeline label text (no separate source code list for this family)', 'self-consistent in file; no source codebook checked', null, null];
// served-data evidence
const WRONG = [
  { file: 'geo_indicators_fold_economics.json', code: /^0?7$/, group: 'people_of_color', ind: 'nea_economics_poverty', dupWith: 'multiracial (Two or more races)', checked: 402, match: 402 },
  { file: 'geo_indicators_fold_economics.json', code: /^other$|^$/, group: 'other', ind: 'nea_economics_poverty', dupWith: 'asian (code 8 Asian American)', checked: 141, match: 141 },
  { file: 'geo_indicators_fold_economics.json', code: /^04$/, group: 'other', ind: 'occupational_representation', dupWith: 'asian (code 04 Asian)', checked: 63, match: 63 },
  { file: 'geo_indicators_fold_economics.json', code: /^07$/, group: 'people_of_color', ind: 'occupational_representation', dupWith: 'multiracial (code 07 Multiracial)', checked: 90, match: 90 },
  { file: 'geo_indicators_fold_economics.json', code: /^06$/, group: 'multiracial', ind: 'occupational_representation', dupWith: 'nhpi (code 06 NHPI)', checked: 23, match: 23 },
  { file: 'geo_indicators_fold_education.json', code: /^7$|^07$/, group: 'people_of_color', ind: 'nea_economics_school_poverty', dupWith: 'multiracial (Two or more races)', checked: 184, match: 184 },
];
const byKey = new Map();
for (const r of A.rows) {
  if (!/^geo_indicators_|^canonical_/.test(r.file)) continue;
  const family = fam(r.file); const key = [family, r.code, r.group, r.label].join('|');
  let e = byKey.get(key); if (!e) byKey.set(key, (e = { family, code: r.code, group: r.group, label: r.label, files: new Set(), served: false, cells: 0, flags: new Set() }));
  e.files.add(r.file); if (served.has(r.file)) e.served = true; e.cells += r.cells_sampled; r.flags.forEach((f) => e.flags.add(f));
}
const rows = [];
for (const e of byKey.values()) {
  const [, srcLabel, method, nChk, nOk] = srcOf(e.family);
  let source_label = srcLabel, verdict = 'consistent', checked = nChk ?? '', match = nOk ?? '', rule = '';
  const sysAlabel = e.code && SYS_A[e.code];
  const flags = [...e.flags].filter((f) => !/merges multiracial and other/.test(f));
  if (/^cancer_uscs/.test(e.family) && /asian/i.test(e.group)) { verdict = 'label narrower than source'; source_label = 'Asian and Pacific Islander (non-Hispanic): combined group (USCS RaceID 13); Asian alone only from 2018 mortality (RaceID 14)'; rule = 'on-site: label "Asian and Pacific Islander"; never plot with Asian-alone series'; }
  else if (/Asian and Pacific Islander/i.test(e.label || '')) { verdict = 'label narrower than group'; rule = 'label kept in the series; do not pool with Asian-alone years (NAEP before 2011 / HCBS)'; }
  if (flags.length) { verdict = 'label disagrees with code'; if (sysAlabel) source_label = `code ${e.code} = ${sysAlabel} in the 2-digit system the data were built with (stat-census evidence for economics R1)`; }
  for (const w of WRONG) if (e.files.has(w.file) && w.code.test(e.code) && w.group === e.group) { verdict = 'WRONG: values equal another group'; source_label = `values equal ${w.dupWith} in ${w.ind}`; checked = w.checked; match = w.match; rule = `remove ${w.ind} rows with raceth_label "${e.label}"`; }
  if (verdict === 'label disagrees with code' && e.served && !rule) rule = 'values not shown equal to a sibling; remove unless every recomputable cell equals one group (then relabel)';
  rows.push({ file_family: e.family, example_file: [...e.files][0], code: e.code, engine_label: e.label, engine_group: e.group, source_label, cells_checked: checked, cells_matching: match, verified_by: method, visible: e.served ? 'served in shards' : 'raw file only (folded/legacy)', verdict, proposed_rule: rule, sampled_rows: e.cells });
}
rows.sort((a, b) => (a.verdict === 'consistent') - (b.verdict === 'consistent') || a.file_family.localeCompare(b.file_family));
const cols = ['file_family', 'example_file', 'code', 'engine_label', 'engine_group', 'source_label', 'cells_checked', 'cells_matching', 'verified_by', 'visible', 'verdict', 'proposed_rule', 'sampled_rows'];
const esc = (v) => { v = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
fs.writeFileSync(path.join(FIX, 'topic-race-counts-code-sweep.csv'), [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n');
const tally = {}; for (const r of rows) tally[r.verdict] = (tally[r.verdict] || 0) + 1;
console.log(JSON.stringify({ rows: rows.length, tally }));
