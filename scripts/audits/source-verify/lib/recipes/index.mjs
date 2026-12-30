// source-verify / lib / recipes / index.mjs: every ACS recipe adapter, in order of served cells. Each adapter returns census-verify style specs
// (see census-verify/lib/specs.mjs header) with `_generator` naming the declaring file; buildManifest() merges them with the older sources.
import { loadDisabilitySpecs } from './disability.mjs';
import { loadWorkforceSpecs } from './workforce.mjs';
import { loadHiSpecs } from './hi.mjs';
import { loadBirthsSpecs } from './births.mjs';
import { loadEducationSpecs } from './education.mjs';
import { loadEconDevSpecs } from './econdev.mjs';
import { loadCivicSpecs } from './civic.mjs';

const ADAPTERS = [['disability', loadDisabilitySpecs], ['workforce', loadWorkforceSpecs], ['health_insurance', loadHiSpecs], ['births', loadBirthsSpecs], ['education', loadEducationSpecs], ['econ_dev', loadEconDevSpecs], ['civic', loadCivicSpecs]];

const winOf = (s) => (s.years ? s.years : [0, 9999]);
const overlap = (a, b) => { const [x, y] = winOf(a), [p, q] = winOf(b); return x <= q && p <= y; };

/**
 * prior: specs that an older source (census-verify config, hde catalog, demographics specs) already declares. An adapter spec is skipped only when a prior spec has the same id, table
 * and survey and an overlapping vintage window, so a series is never declared twice for the same table and vintage, while a backfill table (C14007 for 2010-2011) is still added.
 */
export async function loadRecipeSpecs({ only = null, prior = [] } = {}) {
  const byId = new Map();
  for (const p of prior) (byId.get(p.id) ?? byId.set(p.id, []).get(p.id)).push(p);
  const out = [];
  for (const [name, fn] of ADAPTERS) {
    if (only && !only.includes(name)) continue;
    for (const s of await fn()) {
      const dup = (byId.get(s.id) || []).some((p) => p.table === s.table && (p.survey || 'acs5') === (s.survey || 'acs5') && overlap(p, s));
      if (!dup) out.push(s);
    }
  }
  return out;
}
