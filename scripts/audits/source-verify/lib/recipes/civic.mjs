// source-verify / lib / recipes / civic.mjs
// Limited-English-speaking household share (nea_civ_limited_english_household_share_pct), all households only, declared by the label rules of
// scripts/data-pull/justice/05_census_acs_civic.py c16002(): table B16002 for vintages up to 2015, C16002 from 2016; total = the 'Total' line; numerator = the line labelled
// 'Limited English speaking household' (2010-2013 vintages label the same cell 'No one 14 and over speaks English only or speaks English "very well"'; case-sensitive in the
// generator, so 'Not a limited English speaking household' is excluded here by a look-behind). share = 100 * LEP households / households.
const GEN = 'scripts/data-pull/justice/05_census_acs_civic.py';
const T = { rx: '^Total$' };
const LEP = { rx: '(?<!Not a )(?:Limited English speaking household|No one 14 and over speaks English only or speaks English "very well")$' };

export function loadCivicSpecs() {
  const spec = (table, years) => ({ id: 'nea_civ_limited_english_household_share_pct', family: 'civic2', domain: 'civic', table, mode: 'all', kind: 'rate', unit: 'percent', survey: 'acs5', years, num: [LEP], den: [T], scale: 100, minDen: 1, _generator: GEN });
  return [spec('B16002', [2010, 2015]), spec('C16002', [2016, 2024])];
}
