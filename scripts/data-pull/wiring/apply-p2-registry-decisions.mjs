#!/usr/bin/env node
/**
 * apply-p2-registry-decisions.mjs -- p2-integrate (R-2). Writes the R-2 registry and carry-list decisions into the two files the generators read; never touches public/data.
 *   scripts/data-quality/registry-overrides.json
 *     precisionBasis.ids       id -> basis, applied by build-registry.mjs AFTER precision-basis.generated.json (a provider manifest value still wins)
 *     definitionAppend.ids     id -> sentence appended to the registry definition (the FBI lower-bound caveat)
 *     indicators.nea_economics_poverty.source   the single source line (rows of the series carry the wrong row-level token 'Vera Institute of Justice, Incarceration Trends')
 *   scripts/data-pull/wiring/carry-fields.json
 *     ids += series whose staged / served rows carry numerator and denominator that the v1 shard build dropped (41 series of p2-pulls section 1, every staged series that carries
 *     both fields, the FBI rate ids whose rows carry both, the 3 County Health Rankings natality ids)
 *   node scripts/data-pull/wiring/apply-p2-registry-decisions.mjs [--write]
 * Idempotent. Inputs: p2-pulls master-208.json and flagged CSV, staged p2 files, public/data/indicator_registry.json, fbi-ids.json (scan of the FBI rows, written by the p2 report step).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const NOTES = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const P2 = `${NOTES}/moe-repull/p2`;
const WRITE = process.argv.includes('--write');
const OV_PATH = path.join(ROOT, 'scripts', 'data-quality', 'registry-overrides.json');
const CARRY_PATH = path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'carry-fields.json');
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const ov = JSON.parse(fs.readFileSync(OV_PATH, 'utf8')); const carry = JSON.parse(fs.readFileSync(CARRY_PATH, 'utf8'));

// ---- csv
const parse = (t) => { const rows = []; let cur = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { cur.push(f); f = ''; } else if (c === '\n') { cur.push(f); rows.push(cur); cur = []; f = ''; } else if (c !== '\r') f += c; } return rows; };
const flagged = (() => { const r = parse(fs.readFileSync(`${NOTES}/p2-pulls-flagged.csv`, 'utf8')); const h = r[0]; return r.slice(1).filter((x) => x.length >= h.length - 1).map((x) => Object.fromEntries(h.map((k, i) => [k, x[i]]))); })();

// ---- 1. precision basis reclassifications (series where the source publishes no sampling margin for ANY of the declared-missing cells and nothing could be pulled)
const basis = {}; const why = {};
const REASON_BASIS = { CONTROLLED_ESTIMATE: 'source_publishes_none', OPEN_INTERVAL_MEDIAN: 'source_publishes_none', MODELED_DERIVED: 'modeled' };
for (const f of flagged) {
  const b = REASON_BASIS[f.reason_code]; if (!b) continue;
  const fully = Number(f.flagged_cells) >= Number(f.declared_cells) && Number(f.obtainable_cells_pull) === 0 && Number(f.obtainable_cells_carry_through) === 0;
  if (!fully || !reg[f.series]) continue;
  basis[f.series] = b; why[f.series] = f.reason_code;
}
// County Health Rankings natality: no interval is published; the all-race rows carry numerator and denominator, so the precision is fixed by the counts (basis counts)
for (const id of ['nea_births_chr_lbw_pct', 'nea_births_chr_teen_birth_rate', 'nea_births_chr_infant_death_rate']) if (reg[id]) { basis[id] = 'counts'; why[id] = 'SOURCE_PUBLISHES_NO_CI'; }

// ---- 2. FBI: rate ids whose rows carry numerator and denominator -> counts; every FBI-sourced id gets the lower-bound caveat; no id is exact_count
const fbi = JSON.parse(fs.readFileSync(`${NOTES}/p2-integrate/fbi-ids.json`, 'utf8'));
const CAV_A = 'Reported counts are lower bounds: FBI reporting is voluntary, the agencies that reported covered less than 100 percent of the Nebraska population in every year from 2010 to 2025 (73 percent in 2021 and 85 percent in 2023), and agencies that did not report are not counted.';
const CAV_B = 'Reported counts are lower bounds: reporting by law-enforcement agencies to the FBI is voluntary, and agencies that did not report are not counted.';
const append = {}; const fbiRate = [];
for (const f of fbi) {
  if (!reg[f.id]) continue;
  const arrest = /\/arrest\/|Percent of Population Coverage|\/arrest\/state|\{offenseId\}|\/arrest\/agency/.test(f.source ?? '');
  append[f.id] = arrest ? CAV_A : CAV_B;
  if (f.unit === 'rate_per_100k' && f.withCounts) { basis[f.id] = 'counts'; why[f.id] = 'FBI_RATE_WITH_COUNTS'; fbiRate.push(f.id); }
}

// ---- 3. carry list
const stagedCarry = new Set();
for (const fam of ['acs', 'acs-legacy', 'abs', 'hmda', 'dec-dhc']) { const d = path.join(P2, fam); if (!fs.existsSync(d)) continue; for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.p2v1.json'))) { const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); const ix = Object.fromEntries(j.fields.map((n, i) => [n, i])); if (ix.numerator === undefined || ix.denominator === undefined) continue; if (j.rows.some((r) => typeof r[ix.numerator] === 'number' && typeof r[ix.denominator] === 'number')) stagedCarry.add(j.series); } }
const master = JSON.parse(fs.readFileSync(`${P2}/master-208.json`, 'utf8'));
const carry41 = master.filter((x) => x.carry_through > 0).map((x) => x.series);
// NAEP (R-2 follow-up): the 10 series' served source files carry se, moe and the cell count (334 of 369 cells, API-verified by p2-pulls-followup); the v1 shard build drops se unless the id is on the carry list. The other 35 cells are withheld by NAEP itself (stdError -1) and stay without se.
const naepIds = fs.readFileSync(`${P2}/naep/naep-all-summary.csv`, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[0]).filter((id) => id && id !== 'TOTAL');
const want = [...new Set([...carry41, ...stagedCarry, ...naepIds, ...fbiRate, 'nea_births_chr_lbw_pct', 'nea_births_chr_teen_birth_rate', 'nea_births_chr_infant_death_rate'])].filter((id) => reg[id] || stagedCarry.has(id));
const have = new Set(carry.ids); const added = want.filter((id) => !have.has(id)).sort((a, b) => a.localeCompare(b));

// ---- apply
// the true householder definition of the Decennial homeownership rate (p2-pulls-followup section c: 1,834 of 1,834 race cells reproduce under it)
append.dec_dhc2020_homeownership_rate = 'Race groups are householders who are not Hispanic or Latino and report one race alone (Census table HCT1); Hispanic is a householder of Hispanic or Latino origin of any race (table H4H) and All is all occupied housing units (table H4). The counts carry the Bureau\'s 2020 disclosure-avoidance noise and no margin of error is published.';
const ovNext = { ...ov };
ovNext.precisionBasis = { _doc: 'R-2 (p2-integrate): precision_basis decisions applied by build-registry.mjs AFTER precision-basis.generated.json (a provider manifest value still wins). Series whose source publishes no sampling margin for the cells p2-pulls could not fill (controlled counts, open-interval medians, modeled derivations), the County Health Rankings natality ids (all-race rows carry the counts), and the FBI rate ids whose rows carry numerator and denominator (counts). No FBI id is exact_count: reported counts are lower bounds (decision of 2026-12-25, tracker). FBI counts, shares and ratios stay unset (flagged).', why, ids: Object.fromEntries(Object.entries(basis).sort(([a], [b]) => a.localeCompare(b))) };
ovNext.definitionAppend = { _doc: 'R-2 (p2-integrate): sentence appended to the registry definition by build-registry.mjs (idempotent). FBI lower-bound caveat per the tracker decision of 2026-12-25; the participation percentages are measured from the CDE arrest endpoints (fix-reports/moe-repull/p2/fbi/fbi-participation-summary.csv): 93.1 percent in 2010 to 99.5 percent in 2025, lowest 73.3 percent in 2021 and 84.9 percent in 2023.', ids: Object.fromEntries(Object.entries(append).sort(([a], [b]) => a.localeCompare(b))) };
ovNext.indicators = { ...ov.indicators, nea_economics_poverty: { source: 'National Equity Atlas (PolicyLink and USC Equity Research Institute), poverty indicators for Nebraska geographies (IPUMS-based age and income-ratio poverty rates)', why: 'R-2: the registry source read "Vera Institute of Justice, Incarceration Trends" because rows of this series carry that row-level source token; the series is the National Equity Atlas poverty download (measure labelSource cx__dl_trackc_nea_poverty_nebraska_geos.*), the Vera label belongs to the jail series' } };
const carryNext = { ...carry, ids: [...carry.ids, ...added] };
if (!String(carry._doc).includes('R-2 p2-integrate')) carryNext._doc = `${carry._doc} R-2 p2-integrate: +${added.length} ids (the 41 series of p2-pulls section 1 whose staged rows carry numerator and denominator that the v1 shard build dropped, every p2 staged series that carries both fields, 76 FBI rate ids, 3 County Health Rankings natality ids).`;
console.log('basis decisions', Object.keys(basis).length, JSON.stringify(Object.values(basis).reduce((a, b) => (a[b] = (a[b] || 0) + 1, a), {})), 'FBI caveats', Object.keys(append).length, 'FBI counts', fbiRate.length);
console.log('carry list', carry.ids.length, '+', added.length, '=', carryNext.ids.length, 'of wanted', want.length);
if (WRITE) { fs.writeFileSync(OV_PATH, JSON.stringify(ovNext, null, 1) + '\n'); fs.writeFileSync(CARRY_PATH, JSON.stringify(carryNext, null, 1) + '\n'); console.log('written'); }
