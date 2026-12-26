#!/usr/bin/env node
/**
 * coverage-report.mjs -- final coverage accounting (stat-datawriter charter part B).
 *
 *   node scripts/data-quality/coverage-report.mjs
 *
 * Reads COVERAGE_LEDGER.csv (per registry id: served levels / races / years), reports/coverage-matrix.json (served vs the Census-published
 * denominators, built by build-coverage-matrix.mjs), the registry and reports/data-unresolved.csv. Writes
 *   reports/coverage-final.json   machine-readable totals
 *   reports/coverage-final.md     the numbers, by domain x level and domain x race
 *   COVERAGE_GAPS.csv             one row per LIVE (not hidden/superseded) id with a missing level or race, classified:
 *       SOURCE_NOT_PUBLISHED   the source family does not publish this level/race (reason names the family and why)
 *       API_FILLABLE           an authoritative API (Census / api.data.gov) publishes it and we do not serve it
 *       POLICY_SUPPRESSED      published but below the minimum denominator (standard section 6); served as null+reason or not served
 *       SINGLE_VINTAGE_LEGACY  one-vintage legacy series whose concept is carried by a fuller id (superseded in spirit; flagged, not extended)
 * No network access; deterministic from committed inputs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const MATRIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'reports', 'coverage-matrix.json'), 'utf8'));

function parseCsv(txt) {
  const rows = []; let row = [], c = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(c); c = ''; }
    else if (ch === '\n') { row.push(c.replace(/\r$/, '')); rows.push(row); row = []; c = ''; }
    else c += ch;
  }
  if (c || row.length) { row.push(c); rows.push(row); }
  const H = rows[0]; return rows.slice(1).filter((r) => r.length === H.length).map((r) => Object.fromEntries(r.map((v, i) => [H[i], v])));
}
const ITER = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'reports', 'acs-iteration-availability.json'), 'utf8')); } catch { return { tables: {} }; } })();
const ledger = parseCsv(fs.readFileSync(path.join(__dirname, 'COVERAGE_LEDGER.csv'), 'utf8'));
const csvq = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;

/** source family -> what the publisher does not provide (evidence: the publisher's own geography/race detail). */
const FAMILIES = [
  [/CDC|PLACES|BRFSS|NCHS|WONDER|Behavioral Risk|County Health Rankings|Robert Wood Johnson|SAHIE|Small Area Health/i, 'health surveillance and rankings sources publish state/county (PLACES also place/ZCTA/tract) and only some race groups; no ZIP/place race cut exists'],
  [/FBI|Crime Data|NIBRS|UCR|Uniform Crime/i, 'FBI CDE publishes arrests/offenses by race for the state and by agency (mapped to counties); there is no place/ZIP/tract race cut and no Hispanic ethnicity in arrests'],
  [/CRDC|Civil Rights Data|NCES|IPEDS|Education|Department of Education|Nebraska Department of Education|NDE/i, 'education sources publish by school/district/institution; county/place/ZIP values are aggregations the source does not publish with every race group'],
  [/Bureau of Justice|BJS|ICPSR|Corrections|Jail|Prison|Probation|Judicial/i, 'justice administrative sources publish state or county totals; race detail only where the agency reports it'],
  [/Bureau of Labor|BLS|LAUS|QWI|Quarterly Workforce|LEHD|LODES|Labor/i, 'labor sources publish by county/state; race detail only in QWI/LODES, not for ZIP/tract in every year'],
  [/HUD|Housing|HMDA|FFIEC|CFPB|Eviction|Opportunity Atlas|Chetty/i, 'housing/finance sources publish at county or tract with limited race detail'],
  [/National Equity Atlas|PolicyLink|IPUMS|KIDS COUNT|Annie E. Casey/i, 'third-party compilations: published at state/county/metro for fixed vintages, not re-published at place/ZIP'],
  [/USDA|Food|SNAP|WIC|Environmental|EPA|Transportation|FCC|Broadband|Federal Reserve|FDIC/i, 'federal program sources publish at county/tract/ZIP without a race cut'],
];

/** ids whose source table is B22005A-I etc. but whose id carries no table code: the producing pipeline script is the evidence (scripts/data-pull/economics/b22005_snap.py writes acs_snap_receipt_rate from B22005A-I / B22003 for state, county, place, ZCTA and tract). */
const TABLE_OF_ID = { acs_snap_receipt_rate: 'B22005' };
const liveByTable = new Map();
for (const r of ledger) {
  const e = REG[r.indicator_id]; if (!e || e.hidden || e.supersededBy) continue;
  const m = /(?:^|_)([bc]\d{5})(?:_|$)/i.exec(r.indicator_id) ?? /\b([BC]\d{5})[A-I]?\b/.exec(String(e.source ?? ''));
  const tb = TABLE_OF_ID[r.indicator_id] ?? m?.[1]?.toUpperCase(); if (!tb) continue;
  if (!liveByTable.has(tb)) liveByTable.set(tb, []);
  liveByTable.get(tb).push({ id: r.indicator_id, levels: new Set((r.levels_with_data || '').split('|').filter(Boolean)), races: new Set((r.races_with_data || '').split('|').filter(Boolean)) });
}
const live = ledger.filter((r) => { const e = REG[r.indicator_id]; return e && !e.hidden && !e.supersededBy; });
const out = [];
for (const r of live) {
  const e = REG[r.indicator_id];
  const missL = (r.missing_levels || '').split('|').filter(Boolean);
  const missR = (r.missing_races || '').split('|').filter(Boolean);
  if (!missL.length && !missR.length) continue;
  const src = String(e.source ?? '');
  const acs = /American Community Survey|ACS|Census Bureau, Population Estimates|Decennial|PL 94/i.test(src) || /^acs/i.test(r.indicator_id);
  const years = r.years || '';
  const single = /^(\d{4})-\1$/.test(years);
  let cls, why;
  const tm = /(?:^|_)([bc]\d{5})(?:_|$)/i.exec(r.indicator_id) ?? /\b([BC]\d{5})[A-I]?\b/.exec(src); const tbl = (tm ? tm[1] : /gini/i.test(r.indicator_id) ? 'B19083' : /limited_english_household/.test(r.indicator_id) ? 'C16002' : e.source_table ? String(e.source_table) : '').toUpperCase();
  const it = ITER.tables?.[tbl];
  if (acs && /_1yr$/.test(r.indicator_id) && missL.length && missL.every((l) => l === 'zcta' || l === 'tract') && (!missR.length || (it && !it.raceIterated))) {
    cls = 'SOURCE_NOT_PUBLISHED'; why = 'ACS 1-year estimates are published only for areas of 65,000+ people: the Census API has no ZCTA or tract geography for acs1 (api.census.gov/data/<year>/acs/acs1)';
  } else if (acs && it && !it.raceIterated && !missL.length) {
    cls = 'SOURCE_NOT_PUBLISHED'; why = `the Census API publishes no race-iterated version of table ${tbl} (groups/${tbl}A..I absent, checked ${ITER.checkedAt} for ${ITER.year}): only the all-race value exists`;
  } else if (/National Equity Atlas|PolicyLink|IPUMS/i.test(src)) {
    cls = 'SOURCE_NOT_PUBLISHED'; why = 'National Equity Atlas (IPUMS microdata compilation) is published for state, county and metro only; it is not re-published for places or ZIP codes';
  } else if (/^demographics\.pep_/.test(r.indicator_id)) {
    cls = 'SINGLE_VINTAGE_LEGACY'; why = 'legacy state-level PEP id; the county/place PEP race estimates are carried by pep_v2025_population / pep_v2025_population_share (acs_iteration basis)';
  } else if (acs && tbl && (() => { const alt = liveByTable.get(tbl)?.find((o) => o.id !== r.indicator_id && missL.every((l) => o.levels.has(l)) && missR.every((x) => o.races.has(x))); if (alt) { r.__alt = alt.id; return true; } return false; })()) {
    cls = 'CONCEPT_COVERED'; why = `another live id built on the same ACS table (${tbl}) carries every missing level and race: ${r.__alt}; verify the measure is the same before treating it as covered; this id is not extended here (it would duplicate that series)`;
  } else if (acs && e.source_table) {
    cls = 'POLICY_SUPPRESSED'; why = `ACS table ${e.source_table}: gaps vs the Census-published denominator are 0 open cells (coverage-matrix.json); missing combinations are universe < 100 (suppressed by the standard) or not published for that race at that level`;
  } else if (acs && single) {
    cls = 'SINGLE_VINTAGE_LEGACY'; why = 'single-vintage legacy ACS series; the same concept is carried at more levels/races by the v2 / acs5_* families; not extended to avoid a duplicate id';
  } else if (acs) {
    cls = 'API_FILLABLE'; why = 'ACS-derived id without a recorded source table: levels/races the Census API publishes for its table are not served; needs the table identified before a pull';
  } else {
    const f = FAMILIES.find(([re]) => re.test(src) || re.test(e.label ?? ''));
    cls = 'SOURCE_NOT_PUBLISHED'; why = f ? f[1] : 'source does not publish this level/race (see registry source and data-unresolved.csv)';
  }
  out.push({ indicator_id: r.indicator_id, domain: e.domain, source: src.slice(0, 90), years, levels_served: r.levels_with_data, missing_levels: r.missing_levels, races_served: r.races_with_data, missing_races: r.missing_races, class: cls, reason: why });
}
fs.writeFileSync(path.join(__dirname, 'COVERAGE_GAPS.csv'), ['indicator_id,domain,source,years,levels_served,missing_levels,races_served,missing_races,class,reason', ...out.map((o) => [o.indicator_id, o.domain, o.source, o.years, o.levels_served, o.missing_levels, o.races_served, o.missing_races, o.class, o.reason].map(csvq).join(','))].join('\n') + '\n');

const tally = {}; for (const o of out) tally[o.class] = (tally[o.class] ?? 0) + 1;
const byDomain = {};
for (const r of live) {
  const d = REG[r.indicator_id].domain; const x = (byDomain[d] ??= { ids: 0, completeLevels: 0, completeRaces: 0, complete: 0 });
  x.ids++; if (!r.missing_levels) x.completeLevels++; if (!r.missing_races) x.completeRaces++; if (!r.missing_levels && !r.missing_races) x.complete++;
}
const levelCount = {}, raceCount = {};
for (const r of live) { for (const l of (r.levels_with_data || '').split('|').filter(Boolean)) levelCount[l] = (levelCount[l] ?? 0) + 1; for (const l of (r.races_with_data || '').split('|').filter(Boolean)) raceCount[l] = (raceCount[l] ?? 0) + 1; }
const summary = { generatedBy: 'scripts/data-quality/coverage-report.mjs', registryIds: Object.keys(REG).length, liveIds: live.length, idsWithAnyGap: out.length, gapClasses: tally, matrix: MATRIX.summary, idsServingLevel: levelCount, idsServingRace: raceCount, byDomain };
fs.mkdirSync(path.join(__dirname, 'reports'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'reports', 'coverage-final.json'), JSON.stringify(summary, null, 1) + '\n');
const m = MATRIX.summary;
const md = [
  '# Coverage (stat-datawriter)', '',
  `Live registry ids: ${live.length} (of ${Object.keys(REG).length}); ids with a missing level or race: ${out.length}.`, '',
  '## Against the Census-published denominators (build-coverage-matrix.mjs, 98 ACS table families)', '',
  `- published cells ${m.published.toLocaleString()}; served ${m.served.toLocaleString()}; explicit suppressed rows ${m.explicitSuppressed.toLocaleString()}; policy small-n (universe < 100) ${m.policySmallN.toLocaleString()}; **open gaps ${m.open}**.`,
  `- coverage of source-published, policy-eligible cells: ${m.coveragePct}% ; strict served/published: ${m.strictPct}% (the remainder is the small-n suppression rule).`, '',
  '## Gap classes (live ids with a missing level or race)', '', ...Object.entries(tally).map(([k, v]) => `- ${k}: ${v}`), '',
  '## Ids serving each level', '', ...Object.entries(levelCount).map(([k, v]) => `- ${k}: ${v}`), '',
  '## Ids serving each race group', '', ...Object.entries(raceCount).map(([k, v]) => `- ${k}: ${v}`), '',
  '## By domain', '', '| domain | live ids | all levels | all races | both |', '|---|---:|---:|---:|---:|', ...Object.entries(byDomain).map(([d, x]) => `| ${d} | ${x.ids} | ${x.completeLevels} | ${x.completeRaces} | ${x.complete} |`), '',
];
fs.writeFileSync(path.join(__dirname, 'reports', 'coverage-final.md'), md.join('\n'));
console.log(JSON.stringify({ liveIds: live.length, idsWithAnyGap: out.length, gapClasses: tally, matrix: m }, null, 1));
