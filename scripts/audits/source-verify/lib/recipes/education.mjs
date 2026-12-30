// source-verify / lib / recipes / education.mjs
// Education ACS series (nea_edu_acs_*, nea_edu_acs1_*, and the acs5_b14007_* / acs5_c15002_* backfills) declared in scripts/data-pull/education/census/acs/catalog.mjs:
// per table key, `variants` (table + vintage window + layout assertions, e.g. C14007 for 2010-2011 and B14007 from 2012) and per indicator the numeric lines of each variant
// (rate = 100 * sum(num) / (sum(den.plus) - sum(den.minus)), count = sum(vars), median = one var). `base` is the all-race layout of the plain table when it differs from the race
// iteration layout. The catalog is imported, so the lines are the generator's own. School-district catalogs (CATALOG_SD) are not served through the shard tree and are not read.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../paths.mjs';

const GEN = 'scripts/data-pull/education/census/acs/catalog.mjs';
const asserts = (a) => {
  const hints = {}, labelAsserts = {};
  for (const [n, p] of Object.entries(a || {})) { if (p instanceof RegExp) hints[n] = p.source; else labelAsserts[n] = String(p); }
  return { hints, labelAsserts };
};

function emit(entry, ind, variant, survey) {
  const v = ind.v[variant.k];
  if (!v) return null;
  const s = {
    id: ind.id, family: survey === 'acs1' ? 'edu1' : 'edu', domain: 'education', table: variant.table, mode: entry.race ? 'iter' : 'all', kind: ind.type, unit: ind.type === 'rate' ? 'percent' : ind.unit || 'count',
    survey, years: variant.years, ..._pick(asserts(variant.assert)), _generator: GEN,
  };
  if (ind.type === 'rate') { s.num = v.num; s.den = v.den.plus; if (v.den.minus && v.den.minus.length) s.denMinus = v.den.minus; s.scale = 100; }
  else if (ind.type === 'count') s.vars = v.vars;
  else s.var = v.var;
  if (survey === 'acs1') s.levels = ['state', 'county', 'place'];
  if (entry.race && ind.base && ind.type === 'rate') s.baseMap = { num: ind.base.num, den: ind.base.den.plus, ...(ind.base.den.minus && ind.base.den.minus.length ? { denMinus: ind.base.den.minus } : {}) };
  else if (entry.race && ind.base && ind.type === 'count') s.baseMap = { vars: ind.base.vars };
  return s;
}
function _pick(a) { const o = {}; if (Object.keys(a.hints).length) o.hints = a.hints; if (Object.keys(a.labelAsserts).length) o.labelAsserts = a.labelAsserts; return o; }

export async function loadEducationSpecs() {
  const m = await import(pathToFileURL(path.join(ROOT, GEN)).href);
  const out = [];
  for (const [catalog, survey] of [[m.CATALOG, 'acs5'], [m.CATALOG_1YR, 'acs1']]) {
    for (const entry of catalog) {
      const sv = entry.survey || survey;
      for (const ind of entry.indicators) for (const variant of entry.variants) { const s = emit(entry, ind, variant, sv); if (s) out.push(s); }
    }
  }
  return out;
}
