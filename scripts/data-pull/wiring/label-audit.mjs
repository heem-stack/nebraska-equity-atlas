#!/usr/bin/env node
/**
 * label-audit.mjs -- reader-facing title audit of public/data/indicator_registry.json (the single label
 * source shared by /results, the Downloads catalog and the metadata owner, data-integrity).
 *
 *   node scripts/data-pull/wiring/label-audit.mjs [--out scripts/data-pull/reports/label-audit.json]
 *
 * Flags per indicator:  RAW_CODE (table codes / acs5_ / v2 / pct / per100k in the label), UNDERSCORE,
 * LOWERCASE_START, TITLE_CASE (Every Word Capitalised: suggests sentence case), TOO_LONG (>90 chars),
 * ABBREV (HH, pop, excl., ...), NO_UNIT, and DUP_LABEL (two ids in one domain with the same title: the user
 * sees two identical rows). Writes proposals (`suggest`) for TITLE_CASE; proposals are for the registry
 * owner to review, this script never edits the registry.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const argv = process.argv.slice(2);
const outPath = path.resolve(ROOT, argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'scripts/data-pull/reports/label-audit.json');
const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators;

// ids that have rows in the shards (live on the site via the new pipeline)
const liveInShards = new Set();
const SH = path.join(DATA, 'geo_shards');
if (fs.existsSync(SH)) for (const level of ['state', 'county']) for (const f of fs.readdirSync(path.join(SH, level))) {
  const s = JSON.parse(fs.readFileSync(path.join(SH, level, f), 'utf8'));
  for (const i of s.ind) liveInShards.add(i[0]);
}

const KEEP = new Set(['ACS', 'SNAP', 'HUD', 'FBI', 'BJS', 'QWI', 'ABS', 'CBP', 'SAIPE', 'SAHIE', 'CPS', 'CDE', 'EAVS', 'EAC', 'NHPI', 'AIAN', 'GQ', 'PIT', 'LEP', 'QCT', 'REI', 'US', 'COI', 'NAICS', 'HMDA', 'BRFSS', 'CDC', 'CRDC', 'HP2030', 'WIC', 'TANF', 'IPUMS', 'PEP', 'II', 'ZIP', 'ZCTA', 'K-12', 'K12', 'NE', 'COVID-19', 'HIV', 'STI', 'BMI']);
const PROPER = new Set(['Nebraska', 'Black', 'White', 'Hispanic', 'Latino', 'Asian', 'Native', 'American', 'Pacific', 'Islander', 'Alaska', 'Indian', 'Medicaid', 'Medicare', 'Census', 'English', 'Omaha', 'Lincoln', 'African']);
function sentenceCase(l) {
  return l.split(/(\s+)/).map((w, i) => {
    if (/^\s+$/.test(w) || !w) return w;
    const core = w.replace(/^[("']+|[)"',.:;]+$/g, '');
    if (KEEP.has(core.toUpperCase()) || /\d/.test(core) || (core === core.toUpperCase() && core.length > 1)) return w;
    if (PROPER.has(core.replace(/'s$/, ''))) return w;
    if (i === 0) return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    return w.toLowerCase();
  }).join('');
}

const issues = { RAW_CODE: [], UNDERSCORE: [], LOWERCASE_START: [], TITLE_CASE: [], TOO_LONG: [], ABBREV: [], NO_UNIT: [], NO_LABEL: [], DUP_LABEL: [] };
const byLabel = {};
for (const [id, e] of Object.entries(reg)) {
  const l = (e.label ?? '').trim();
  if (!l) { issues.NO_LABEL.push({ id }); continue; }
  (byLabel[`${l.toLowerCase()}|${e.domain}`] ??= []).push(id);
  const bare = l.replace(/\((ACS|SAIPE|QWI|CBP) [0-9-]*(year|yr)\)/gi, '');
  if (/\b[BCS]\d{4,5}[A-I]?\b|\bacs5?_|\bnea[_.]|\bv2\b|\bpct\b|\bper100k\b/i.test(bare)) issues.RAW_CODE.push({ id, label: l });
  if (/_/.test(l)) issues.UNDERSCORE.push({ id, label: l, suggest: sentenceCase(l.replace(/_/g, ' ')) });
  if (/^[a-z]/.test(l)) issues.LOWERCASE_START.push({ id, label: l, suggest: sentenceCase(l.replace(/_/g, ' ')) });
  const words = l.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  const caps = words.filter((w) => /^[A-Z][a-z]/.test(w)).length;
  if (words.length >= 4 && caps / words.length > 0.6) issues.TITLE_CASE.push({ id, label: l, suggest: sentenceCase(l) });
  if (l.length > 90) issues.TOO_LONG.push({ id, label: l, length: l.length });
  if (/\b(HH|hh|pop|fam|avg|med|est|incl|excl)\.?\b/.test(l)) issues.ABBREV.push({ id, label: l });
  if (!e.unit) issues.NO_UNIT.push({ id });
}
for (const [k, ids] of Object.entries(byLabel)) if (ids.length > 1) issues.DUP_LABEL.push({ label: k.split('|')[0], domain: k.split('|')[1], ids: ids.map((id) => ({ id, liveInShards: liveInShards.has(id) })) });

const summary = Object.fromEntries(Object.entries(issues).map(([k, v]) => [k, v.length]));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify({ generatedAt: new Date().toISOString(), indicators: Object.keys(reg).length, summary, issues }, null, 1));
console.log('indicators', Object.keys(reg).length, summary);
console.log('wrote ' + path.relative(ROOT, outPath));
