'use strict';
/**
 * Legacy "fold" FBI/NIBRS series (geo_indicators_fold_criminal_justice.json, geo_indicators_fold_social_justice.json) have NO generator in
 * scripts/ (no lineage). They are state-level, 2025 only. Verified here for internal consistency and against the CDE/PEP base:
 *   - justice.arrests (race counts)            vs FBI CDE arrests (same state/year)     [universe check]
 *   - criminal_justice.arrest_share_race        vs share recomputed from justice.arrests
 *   - nea_sj_nibrs_arrests_black_rr_*           vs (Black share of offense arrests) / (Black share of population, PEP 2025)
 *   - criminal_justice.arrest_representation_ratio_black likewise
 */
async function run({ ledger, http, served, log }) {
  const SRC = 'legacy fold series vs FBI CDE state arrests + Census PEP 2025';
  const s = served.loadServed('state', '31');
  const by = (id) => Object.fromEntries(s.rows.filter((r) => r.indicator_id === id && !r.suppressed).map((r) => [r.race, r.value]));
  const a = await http.get('https://api.census.gov/data/2025/pep/charv', { params: { get: 'POP,POPGROUP,MONTH', YEAR: '2025', AGE: '0000', SEX: '0', HISP: '0', for: 'state:31' }, secretParam: ['key', 'CENSUS_API_KEY'] });
  const p = {}; for (const r of a.slice(1)) if (r[2] === '7') p[r[1]] = +r[0];
  const blackShare = (p['004'] / p['001']) * 100;
  log('PEP 2025 black alone share %', blackShare.toFixed(3));

  // universe check: fold justice.arrests (sum of races) vs served FBI CDE state arrests 2025 (which matched the API 180/180)
  const ja = by('justice.arrests');
  const cde = Object.fromEntries(s.rows.filter((r) => r.indicator_id === 'nea_cj_fbi_arrests_count' && r.year === 2025).map((r) => [r.race, r.value]));
  for (const race of ['white', 'black', 'aian', 'asian']) {
    if (ja[race] == null) continue;
    ledger.record({ family: 'fbi_fold_arrests', indicator_id: 'justice.arrests', source: SRC + ' (FBI CDE /arrest/state/NE/all 2025)', geo_level: 'state', geo_id: '31', race, year: 2025, served: ja[race], source_value: cde[race], unit: 'count',
      rootCause: 'different_universe_no_lineage', pipeline_step: 'public/data/geo_indicators_fold_criminal_justice.json (legacy fold; no generator in scripts/)',
      proposed_fix: 'Series has no lineage and its totals are ~54% of the FBI CDE arrest totals for the same state-year; retire it or document it as NIBRS-only and label the universe, never show it beside nea_cj_fbi_arrests_count' });
  }
  // share recomputed from the fold's own counts
  const share = by('criminal_justice.arrest_share_race');
  const known = ['white', 'black', 'aian', 'asian', 'multiracial'].reduce((t, k) => t + (ja[k] || 0), 0);
  for (const race of Object.keys(share)) if (ja[race] != null) {
    const other = ['white', 'black', 'aian', 'asian', 'multiracial'].filter((k) => k !== race && ja[k] != null && Math.abs((ja[k] / known) * 100 - share[race]) < 1e-6)[0];
    ledger.record({ family: 'fbi_fold_share', indicator_id: 'criminal_justice.arrest_share_race', source: SRC + ' (recomputed from justice.arrests)', geo_level: 'state', geo_id: '31', race, year: 2025, served: share[race], source_value: (ja[race] / known) * 100, unit: 'percent',
      candidates: other ? { other_race: share[race] } : {}, pipeline_step: 'fold share derived from fold counts (legacy fold, no generator)',
      proposed_fix: other ? `served '${race}' share equals the ${other} share (${share[race].toFixed(4)}%): race slug mislabeled in geo_indicators_fold_criminal_justice.json; AIAN share is ${((ja[race] / known) * 100).toFixed(2)}%` : '' });
  }

  // representation ratios: (Black share of arrests) / (Black share of population)
  const checkRatio = (id, ratio, blkShareArrest, extra) => {
    if (ratio == null || blkShareArrest == null) return;
    ledger.record({ family: 'fbi_fold_rr', indicator_id: id, source: SRC + ' (Black arrest share / PEP 2025 Black-alone population share)', geo_level: 'state', geo_id: '31', race: 'black', year: 2025, served: ratio, source_value: blkShareArrest / blackShare, unit: 'ratio',
      rootCause: 'derived_from_derived_unreproducible_population_base', pipeline_step: 'legacy fold ratio (no generator); ' + extra,
      proposed_fix: `Ratio cannot be reproduced: it implies a Black population share of ${(blkShareArrest / ratio).toFixed(2)}%, which differs by offense and from PEP ${blackShare.toFixed(2)}% (ACS 2024 4.79%). Recompute from served counts with one documented population base or retire.` });
  };
  checkRatio('criminal_justice.arrest_representation_ratio_black', by('criminal_justice.arrest_representation_ratio_black').black, share.black, 'share of known-race arrests');
  const ids = [...new Set(s.rows.map((r) => r.indicator_id))].filter((x) => x.startsWith('nea_sj_nibrs_arrests_black_rr_'));
  for (const id of ids) {
    const base = id.replace('_black_rr_', '_');
    const c = by(base), v = by(id).black;
    if (!c.all || c.black == null) continue;
    checkRatio(id, v, (c.black / c.all) * 100, 'share of all arrests incl. unreported');
  }
  // fold share series from NIBRS victims/offenders/arrestees: shares must sum to ~100
  for (const id of ['social_justice.nibrs_arrestees_share_race', 'social_justice.nibrs_offenders_share_race', 'social_justice.nibrs_victims_share_race']) {
    const v = by(id); const sum = Object.values(v).reduce((t, x) => t + x, 0);
    ledger.record({ family: 'fbi_fold_share_sum', indicator_id: id, source: 'internal consistency: shares sum to 100', geo_level: 'state', geo_id: '31', race: 'all', year: 2025, served: sum, source_value: 100, unit: 'percent', pipeline_step: 'legacy fold' });
  }
  ledger.recordUnverified('fbi_fold', { indicator: 'nea_sj_nibrs_arrests_* (counts by offense x race), social_justice.nibrs_*_share_race', reason: 'No generator or API lineage in the repo; the NIBRS arrestee/offender/victim tables are not exposed by the CDE routes available to the keys; not reproducible from api.data.gov. Best published source: FBI CDE NIBRS downloads (cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads) bulk NIBRS 2025 Nebraska master files; no token needed but a manual download.' });
}
module.exports = { run };
