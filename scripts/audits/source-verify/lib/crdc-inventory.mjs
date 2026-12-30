// source-verify / lib / crdc-inventory.mjs   (Wave 2B, ED CRDC)   node crdc-inventory.mjs <out.csv>
// Step-1 inventory: every served series of origin system ed-crdc -> generator -> the exact original file(s) per collection year (zip + inner member) -> publisher URL.
// Inner members are read from the Nebraska cache (lib/crdc_extract*.py): the member that carries each declared column. The served years / levels / cell counts come from the wave-2B extract.
import fs from 'node:fs';
import path from 'node:path';
import { streamServed } from './backends/wave2b-common.mjs';
import { COLLECTIONS, PUBLISHER, loadSource, loadFile } from './backends/crdc-core.mjs';
import { DISC, DISC_ID_RX, fileSlug } from './backends/crdc-disc.mjs';
import { extPlan, mergedYear, resolve, DEN } from './backends/crdc-ext.mjs';
import { adapt2012, DISC12, ENROLL12 } from './backends/crdc-x12.mjs';
import { MANIFEST_DIR } from './paths.mjs';

const man = JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, 'source-manifest.json'), 'utf8')).entries;
const ids = new Set(Object.keys(man).filter((id) => man[id].origin?.system === 'ed-crdc'));
const info = new Map();
for await (const r of streamServed({ want: (id) => ids.has(id) })) {
  const e = info.get(r.id) ?? info.set(r.id, { cells: 0, years: new Set(), levels: new Set() }).get(r.id);
  e.cells++; e.years.add(r.year); e.levels.add(r.level);
}
const members = (year, prefixes) => {
  const src = loadSource(year); const out = new Set();
  if (prefixes.some((p) => /^(PLC|DIS)_/.test(p))) {   // built from the EDFacts school files that ship inside the zip (one row per school x environment / disability category)
    const rx = prefixes.some((p) => p.startsWith('PLC_')) ? /ID 74 SCH - Race by Placement/ : /ID 74 SCH - Race by Sex by Disability plus LEP_/;
    return [...new Set(src.members.filter((m) => m.file && rx.test(m.member)).map((m) => m.member.split('/').pop()))].sort();
  }
  for (const m of src.members.filter((x) => x.file)) {
    const f = loadFile(year, m.file.replace(/\.json$/, ''));
    const cols = year === 2012 && f ? Object.keys(adapt2012(Object.fromEntries([...f.cols].map((c0) => [c0, ''])))) : (f ? [...f.cols] : []);
    if (f && prefixes.some((p) => cols.some((c) => c.startsWith(p + '_')))) out.add(m.member.split('/').pop());
  }
  return [...out].sort();
};
const rows = [['series_id', 'served_cells', 'served_years', 'served_levels', 'family', 'generator', 'collection', 'original_zip', 'inner_members_declared_columns', 'publisher_url', 'local_copy_is_original_official_file', 'backend_status']];
const allYears = [...new Set([...info.values()].flatMap((e) => [...e.years]))].sort();
for (const yy of allYears) for (const id of [...info.keys()].sort()) {
  const e = info.get(id); if (!e.years.has(yy)) continue;
  const legacy = !id.startsWith('nea_edu_crdc_');
  const fam = legacy ? 'legacy_fold' : DISC_ID_RX.test(id) ? 'disc' : (extPlan(id) ? 'ext' : 'unmapped');
  const LEG = new Set(['algebra1_enrollment', 'algebra2_enrollment', 'ap_enrollment', 'biology_enrollment', 'calculus_enrollment', 'chemistry_enrollment', 'computer_science_enrollment', 'dual_enrollment', 'geometry_enrollment', 'gifted_talented', 'physics_enrollment']);
  const gen = legacy ? (LEG.has(id) ? 'sibling script outside the repo: Desktop/State of Black Nebraska/staging/race_data_pipeline/education_enrollment/fetch_education_enrollment_race.py (2023-24 zip; county from a SEDA crosswalk; reserve codes clipped to 0; folded into geo_indicators_fold_education.json)' : 'none found (advanced_math_enrollment / harassment_reported_race, 2021-22 state rows in geo_indicators_fold_education.json)') : fam === 'disc' ? 'scripts/data-pull/justice/21_crdc_discipline.py (state+county 2018/2021/2022) + scripts/data-pull/education/crdc_extend.py (other years, place, ZCTA, retention correction)' : 'scripts/data-pull/education/crdc/build_crdc.py + crdc_core.py + crdc_catalog.py';
  for (const y of [yy]) {
    const col = COLLECTIONS[Number(y)];
    if (!col) { rows.push([id, e.cells, y, [...e.levels].join('|'), fam, gen, 'CRDC 2023-24 (label ' + y + ')', '2023-24-crdc-data.zip', LEG.has(id) ? 'SCH/<topic>.csv + SCH/Enrollment.csv of the 2023-24 zip (not re-derived: county reference is a SEDA crosswalk outside the repo and the rule clips reserve codes to 0)' : 'not re-derived: no generator found', PUBLISHER + '2023-24-crdc-data.zip', 'yes', LEG.has(id) ? 'reached (legacy rule: reserve codes read as 0; county from the SEDA crosswalk)' : 'not reached: no generator found']); continue; }
    let mem = '', st = 'reached';
    try {
      if (fam === 'disc' && Number(y) === 2012) { const mm = (rx) => loadSource(2012).members.filter((x) => x.file && rx.test(x.member)).map((x) => x.member.split('/').pop()); mem = [...DISC12[DISC_ID_RX.exec(id)[1]].files.flatMap(mm), ...mm(ENROLL12)].join('; '); }
      else if (fam === 'disc') { const sp = DISC[DISC_ID_RX.exec(id)[1]]; mem = [fileSlug(Number(y), sp.file), fileSlug(Number(y), 'Enrollment')].map((s) => s.replace(/_/g, ' ')).join(' + ') + ` [${members(Number(y), sp.prefixes.slice(0, 1)).join('; ')}]`; }
      else if (fam === 'ext') {
        const plan = extPlan(id); const { cols } = mergedYear(Number(y)); const pl = plan.spec.cands ? resolve(plan.spec.cands, cols) : null;
        const dcands = typeof plan.spec.den === 'string' ? DEN[plan.spec.den] : plan.spec.den; const dpl = plan.spec.kind === 'race' ? resolve(dcands || [], cols) : null;
        mem = pl ? `${pl.join('+')}: ${members(Number(y), pl).join('; ')}` + (dpl ? ` | denominator ${dpl.join('+')}: ${members(Number(y), dpl).join('; ')}` : '') : (plan.spec.kind === 'race' ? 'columns not in this collection' : `school-level columns of ${plan.mid}`);
        if (!pl && plan.spec.kind === 'race') st = 'columns_not_in_collection';
        if (plan.mid === 'chronic_absent' && Number(y) === 2022) { mem = 'NOT IN THE ORIGINAL ZIP: the 2021-22 zip has no chronic-absenteeism file; the generator read the Urban Institute API mirror (schools/crdc/chronic-absenteeism/2021)'; st = 'not reached: origin file has no such data (mirror only)'; }
      }
    } catch (err) { mem = 'raw cache not built for this collection yet'; st = 'raw_cache_missing'; }
    rows.push([id, e.cells, y, [...e.levels].join('|'), fam, gen, col.period, path.basename(col.zip), mem, PUBLISHER + path.basename(col.zip), 'yes', st]);
  }
}
const head = rows.shift(); rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : String(a[2]).localeCompare(String(b[2])))); rows.unshift(head);
const csv = rows.map((r) => r.map((x) => { const s = String(x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
fs.writeFileSync(process.argv[2], csv);
console.log('inventory rows', rows.length - 1, 'series', info.size);
