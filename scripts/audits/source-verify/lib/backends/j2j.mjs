// source-verify / lib / backends / j2j.mjs   (Wave 2C)
// Census Job-to-Job Flows (J2J, LEHD). There is NO API for J2J: api.census.gov publishes QWI under timeseries/qwi but no J2J dataset (timeseries/j2j, timeseries/qwi/j2j and
// timeseries/lehd/j2j all answer HTTP 404, probed 2026-12-28), and the only origin is the public LEHD bulk file https://lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/
// j2j_ne_rh_f_gs_n_oslp_u.csv.gz. Under the standing API-only rule the cells are reported UNVERIFIABLE bulk_file_not_api (no download is made here); the breadcrumb recipe documents the
// exact file, selection and annual rule so a reviewer can repeat the check once a bulk read is allowed. Never writes public/data, never applies a fix.
export const SYSTEM = 'census-j2j';
export const J2J_SERIES = ['j2j_job_to_job_hires', 'j2j_job_to_job_separations', 'j2j_hires_from_nonemployment', 'j2j_separations_to_nonemployment', 'j2j_job_to_job_separation_rate'];
export const claims = (id) => J2J_SERIES.includes(id);
const VAR = { j2j_job_to_job_hires: 'J2JHire', j2j_job_to_job_separations: 'J2JSep', j2j_hires_from_nonemployment: 'NEHire', j2j_separations_to_nonemployment: 'ENSep' };

export async function runBackend({ idIn, byLevel, levels, years, rec, log }) {
  let n = 0;
  for (const level of levels) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) { if (!idIn.has(id)) continue; for (const r of rows) { rec.unverifiableCell({ id, level, year: String(year), served: r, reason: 'bulk_file_not_api' }); n++; } }
    }
  }
  log(`j2j: ${n} cells reported bulk_file_not_api (no J2J API exists; bulk LEHD file only)`);
}

export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0; const rate = id === 'j2j_job_to_job_separation_rate';
  return {
    source: { system: SYSTEM, api: 'lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/j2j_ne_rh_f_gs_n_oslp_u.csv.gz (bulk file, not an API)', dataset: 'J2J race x ethnicity, state geography, all industries and ownership' },
    request: { template: 'https://lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/j2j_ne_rh_f_gs_n_oslp_u.csv.gz', note: 'BULK FILE, not an API: api.census.gov has no J2J dataset; reported bulk_file_not_api by the verifier' },
    vintage: { rule: 'served year = calendar year of four quarterly flows; the release (R2026Q4) is recorded in the series vintage' },
    geography: { levels: ['state'] },
    selection: { filter: 'geography 31, industry 00, ownercode A00, sex 0, agegrp A00, education E0, firmage 0, firmsize 0, seasonadj U, geo_level S', variable: rate ? 'J2JSep and MainB' : VAR[id], race: 'RH_COMBOS (race x ethnicity)' },
    transform: rate ? { id: 'other', formula: '100 x sum of the four quarterly J2JSep / mean of the four quarterly MainB; only when all four quarters carry status flag 1, 6, 7, 9, 10 or 12' } : { id: 'sum_of_lines', formula: 'sum of the four quarterly flows of the year; only when all four carry status flag 1, 6, 7, 9, 10 or 12 (never 5, -1)' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'J2J flows are administrative counts (some quarters fuzzed by the Bureau: status flag 9, 10, 12); no margin is published' },
    generator: ['scripts/data-pull/workforce_jobs/lehd/j2j_build.py'],
  };
}
