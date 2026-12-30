// source-verify / lib / adapters.mjs
// Translate the declared specs of OTHER pull generators into the verifier's spec shape, so the manifest stays GENERATED from the generators.
//  * demographics (scripts/data-pull/demographics/specs/acs_specs.mjs): measures named by normalized LABEL PATHS ('Total!!Male!!65 to 74 years',
//    or an array of wordings of which the first present in a vintage wins), iter (race tables A..I) or plain (base table, optionally one race via
//    raceGroup). Translated into label-regex items that are resolved against the Census metadata of each vintage by the ACS backend.
//    denFrom (denominator from ANOTHER table, e.g. alone-or-in-combination shares over B01003): translated into spec.denFrom, merged by lib/backends/acs.mjs.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './paths.mjs';

const esc = (s) => String(s).replace(/[.*+?^${}()[\]\\/]/g, '\\$&');
/** 'Total!!Male!!Under 5 years' | ['a', 'b'] -> { rx } over the census-verify normalised label ('Total|Male|Under 5 years') */
export function pathItem(p) {
  const one = (x) => String(x).replace(/:/g, '').split('!!').map((seg) => esc(seg.replace(/\s+/g, ' ').trim())).join('\\|');
  const alts = Array.isArray(p) ? p : [p];
  return { rx: '^(?:' + alts.map(one).join('|') + ')$' };
}

export async function loadDemographicsSpecs() {
  const m = await import(pathToFileURL(path.join(ROOT, 'scripts', 'data-pull', 'demographics', 'specs', 'acs_specs.mjs')).href);
  const out = [];
  for (const s of m.SPECS) {
    const base = { id: s.id, family: 'demo', domain: 'demographics', table: s.table, mode: s.iter ? 'iter' : 'all', unit: s.kind === 'count' || s.kind === 'median' ? s.unit : 'percent', survey: 'acs5' };
    if (s.raceGroup) base.raceGroup = s.raceGroup;
    let spec;
    if (s.kind === 'count') {
      spec = { ...base, kind: 'count', vars: (s.paths ?? [s.path]).map(pathItem) };
      spec.baseMap = s.base ? { vars: (s.base.paths ?? []).map(pathItem) } : (s.iter ? { vars: spec.vars } : undefined);   // no finer base-table list: the same label paths are looked up in the all-race base table
    } else if (s.kind === 'median') {
      spec = { ...base, kind: 'median', varRx: pathItem(s.path ?? s.paths[0]) };
    } else {
      spec = { ...base, kind: 'rate', num: s.num.map(pathItem), den: s.denFrom ? [] : s.den.map(pathItem), scale: 100 };
      if (s.denFrom) spec.denFrom = { table: s.denFrom.table, items: [pathItem(s.denFrom.path)] };   // denominator read from ANOTHER table (B01003 total population): lines resolved there, merged by the ACS backend
      if (s.denMinus) spec.denMinus = s.denMinus.map(pathItem);
      if (s.kind === 'ratio') spec.noMoe = true;   // N is not a subset of D: the pipeline uses the ratio MOE formula, the verifier compares the value only
      spec.baseMap = s.base ? { num: (s.base.num ?? []).map(pathItem), den: (s.base.den ?? []).map(pathItem) } : (s.iter ? { num: spec.num, den: spec.den, ...(spec.denMinus ? { denMinus: spec.denMinus } : {}) } : undefined);
    }
    if (s.baseTable) spec.allTable = s.baseTable;   // generator-declared all-race base table (B12002 -> B12001, B07004 -> B07003): the all-race row is published there, not the sum of A..G (Wave 1D, manifest/spec-overrides.json)
    out.push(spec);
    // ACS 1-year twin (same declared lines on /acs/acs1): ids acs5_* -> acs1_*, state / county / place only (pull_acs.mjs PLAN)
    if (/^acs5_/.test(s.id)) out.push({ ...spec, id: s.id.replace(/^acs5_/, 'acs1_'), family: 'demo1', survey: 'acs1', levels: ['state', 'county', 'place'] });
  }
  return out;
}
