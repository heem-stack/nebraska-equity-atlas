// source-verify / lib / recovered.mjs   (pure apart from loadRecovered)
// Registers Wave 1D's manifest/recovered-origins.json: origins recovered or decided for the verifier remainders.
//   legacy[]            127 series that had no registry source (reason legacy_no_lineage). A series whose tier is generator_found, family_documented or
//                       partial_evidence gets the recorded source system and its access class (bulk file / no API / API without a spec) instead of the
//                       generic fallback. Tier `unrecovered`, an access text that names a project-built table, or one that names no class stays legacy_no_lineage.
//   scope_decisions[]   cells of series that HAVE a rule, but not for this level / year: `origin_not_published` -> that reason; `out_of_scope` (bulk file
//                       only, the API-only rule excludes it) -> bulk_file_not_api. `add_rule` / `add_backend` stay no_origin_rule_for_cell: they are work to do.
//   origin_not_published[]  cells whose origin table does not exist for that vintage (confirmed against the Census API metadata) -> origin_not_published; a
//                       decision of `add_rule` in that list is a rule gap and stays no_origin_rule_for_cell.
// Nothing here invents a value: it only changes the REASON a cell or a series is reported under.
import fs from 'node:fs';
import path from 'node:path';
import { MANIFEST_DIR } from './paths.mjs';

export const RECOVERED_FILE = path.join(MANIFEST_DIR, 'recovered-origins.json');
export const LEGACY_TIERS = ['generator_found', 'family_documented', 'partial_evidence'];

export function loadRecovered(file = RECOVERED_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** access class of a recorded `api_or_file` text -> a manifest reason, or null when the text names no class (the series stays legacy_no_lineage) */
export function accessClass(text) {
  const t = String(text || '');
  if (!t || /see source_system|not recorded|project-built/i.test(t)) return null;
  if (/api\.census\.gov/i.test(t)) return 'no_machine_spec';                   // an API source whose table and lines are not declared anywhere
  if (/\(API\)|Crime Data Explorer/i.test(t)) return 'backend_pending';        // an API exists; the verifier has no backend for it yet
  if (/agency report/i.test(t)) return 'no_api';
  if (/bulk|download|\.csv|zip|ArcGIS/i.test(t)) return 'bulk_file_not_api';
  if (/\bno API\b|manual|roster|scrape/i.test(t)) return 'no_api';
  if (/\bfile\b/i.test(t)) return 'bulk_file_not_api';
  return null;
}

/** mutates entries: legacy series with a recovered tier get their documented reason and source system; returns { changed, by_reason, kept } */
export function applyRecovered(entries, rec) {
  const by_reason = {}; let changed = 0, kept = 0;
  for (const item of rec?.legacy || []) {
    const e = entries[item.series];
    if (!e || e.reason !== 'legacy_no_lineage') continue;
    e.recovered = { tier: item.tier, source_system: item.source_system, api_or_file: item.api_or_file, vintage: item.vintage || null, transform: item.transform || null, evidence_paths: (item.evidence_paths || []).slice(0, 3) };
    const cls = LEGACY_TIERS.includes(item.tier) ? accessClass(item.api_or_file) : null;
    if (!cls) { kept++; continue; }
    e.reason = cls;
    e.origin = { ...(e.origin || {}), backend: null, system: String(item.source_system || '').slice(0, 220), api: item.api_or_file ? String(item.api_or_file).slice(0, 220) : null };
    e.rule = 'recovered:' + item.tier;
    e.note = `Wave 1D recovered lineage (${item.tier}): ${item.source_system}. Access: ${item.api_or_file}.`;
    delete e.unclassified;
    changed++; by_reason[cls] = (by_reason[cls] || 0) + 1;
  }
  return { changed, by_reason, kept };
}

/** (id, level, year) -> a documented reason for a cell the verifier would call no_origin_rule_for_cell, or null */
export function cellReasonRemap(rec) {
  const rules = [];
  const add = (s, reason) => rules.push({ ids: new Set([].concat(s.series)), levels: new Set(s.levels || []), years: new Set((s.years || []).map(String)), reason });
  for (const s of rec?.scope_decisions || []) { if (s.decision === 'origin_not_published') add(s, 'origin_not_published'); else if (s.decision === 'out_of_scope') add(s, 'bulk_file_not_api'); }
  for (const s of rec?.origin_not_published || []) if (s.decision === 'origin_not_published') add(s, 'origin_not_published');
  return (id, level, year) => { for (const r of rules) if (r.ids.has(id) && r.levels.has(level) && r.years.has(String(year))) return r.reason; return null; };
}
