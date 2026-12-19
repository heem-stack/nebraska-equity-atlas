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
]);
