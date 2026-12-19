/**
 * Hand-maintained mirror of every `excludeRow` predicate in
 * components/results-client.tsx's ALL_DATA_FILES. Needed because
 * extract-wiring.mjs reads that array's source TEXT (it doesn't execute
 * TypeScript), so an arbitrary row-level predicate can't be extracted
 * automatically the way `excludeIndicatorIds: new Set([...])` can.
 *
 * `excludeRow` exists for the case `excludeIndicatorIds` can't handle
 * safely: an indicator_id that is a duplicate of a canonical file for
 * SOME rows but has real, unique rows (usually a race category the
 * canonical file lacks entirely) for others. Blanket-excluding the whole
 * id would silently delete those unique rows -- this audit hit that
 * exact regression once already (see git history / DUPLICATE_DATA_AUDIT.md)
 * before building this mirror and the `check-duplicate-data.mjs` guard
 * below that fails loudly if the two ever drift apart.
 *
 * Keyed by the file's ALL_DATA_FILES `url`. Each entry's `excludeRow(row)`
 * must return true for exactly the rows the real `excludeRow` in
 * results-client.tsx excludes -- copy it verbatim when you change one.
 */
export const ROW_LEVEL_EXCLUDES = new Map([
  [
    '/data/geo_indicators_economics__full_coverage.json',
    {
      excludeRow: (r) => {
        const id = r.indicator_id ?? '';
        if (id === 'nea_economics_neighborhood_poverty') return r.raceth_label !== 'People of color';
        if (id === 'nea_economics_poverty') {
          return r.raceth_label !== 'Native American' && r.raceth_label !== 'People of color' && r.raceth_label !== 'Asian American';
        }
        if (id === 'nea_economics_school_poverty') {
          return r.raceth_label !== 'Native American' && r.raceth_label !== 'People of color';
        }
        return false;
      },
    },
  ],
  [
    // nea_employment_20220725: 3,064 of 4,064 rows here exact-key duplicate
    // geo_indicators_economics__employment.json's content at every non-county geo level; the
    // remaining 990 county-level (geo_type '04') rows are genuinely unique (that file has no
    // county-level rows for this id at all), so only the non-county rows are dropped.
    '/data/geo_indicators_workforce.json',
    {
      excludeRow: (r) => (r.indicator_id ?? '') === 'nea_employment_20220725' && String(r.geo_type) !== '04',
    },
  ],
  [
    // 2026-12-19 (Census-verified): poverty_allrace.json's Asian American poverty rate is
    // overstated 2-3x vs. ACS 5-Year table B17001D for Nebraska (2022: 21.21% here vs Census's
    // 10.29%; 2010: 36.54% vs 11.89%) -- White/Black agree exactly between the two files at the
    // same cells, so this is specific to Asian American, not a general file-accuracy problem.
    // full_coverage.json's copy (already excluded above for other races) is correct for this one.
    '/data/geo_indicators_economics__poverty_allrace.json',
    {
      excludeRow: (r) => r.indicator_id === 'nea_economics_poverty' && r.raceth_label === 'Asian American',
    },
  ],
  [
    '/data/geo_indicators_other.json',
    {
      excludeRow: (r) => {
        const id = r.indicator_id ?? '';
        if (id === 'nea_business_ownership_20230111') return r.firm_type01 !== '0';
        if (id === 'nea_unemployment_20230110') return r.pov_escat01 !== '0' || r.ed_acs03 !== '0';
        if (id === 'nea_disconnected_youth_20230120' || id === 'nea_car_access_20230113') return r.pov_escat01 !== '0';
        return false;
      },
    },
  ],
  [
    '/data/geo_indicators_social_services_allrace.json',
    {
      excludeRow: (r) => {
        const contaminated = { SS001: 'pPOV_100_ipums', SS002: 'phipov_acsglyt', SS003: 'pPOV_100_ipums', SS005: 'race_p_hrnt', SS006: 'pPOV_100_ipums' };
        return r.measure === contaminated[r.indicator_id ?? ''];
      },
    },
  ],
  [
    // 2026-12-19: same cross-indicator contamination pattern as the Social Services entry above,
    // found systemically across all 8 Workforce indicators (38 rows total) -- see this file's own
    // ALL_DATA_FILES comment for the full per-indicator detail (which foreign indicator each
    // measure code traces back to).
    '/data/geo_indicators_workforce_allrace.json',
    {
      excludeRow: (r) => {
        const id = r.indicator_id ?? '';
        const m = r.measure ?? '';
        if (id === 'WF001') return m === 'nUNEMP_ipums';
        if (id === 'WF002') return m === 'nEMP_ipums';
        if (id === 'WF003') return m === 'nAge_ipums' || m === 'pAge_ipums';
        if (id === 'WF004' || id === 'WF008') return m === 'MEDWAGE_CURRdlrs_ipums';
        if (id === 'WF005') return m === 'pPOV_100_ipums';
        if (id === 'WF006' || id === 'WF007') return m === 'Nemp_civ_16pls_ipums';
        return false;
      },
    },
  ],
]);
