// Indicator metadata for the non-ACS series (decennial census 'cen_*' and population estimates 'pep_*'), generated from their specs.
import { SPECS as CEN } from '../pull_census.mjs';
import { SUBTOPIC } from './acs_specs.mjs';

const NOTES = {
  alone_any_origin: 'Race ALONE including Hispanic persons (decennial table P3): White includes Hispanic White residents; Hispanic is a separate, overlapping series. Never sum with a non-Hispanic series.',
  alone_or_in_combination: 'Race ALONE OR IN COMBINATION with one or more other races, any ethnicity (decennial table P6): groups overlap (a Black-and-White person is counted in both); never sum them; White includes Hispanic.',
  not_applicable: 'All-race measure: no race dimension is published for it in this table, so only the All row exists.',
};
const CAV = '2020 counts carry differential-privacy noise, most visible in small places, tracts and ZIP areas (Census Bureau disclosure avoidance); counts are exact tabulations of the census, not survey estimates, so no margin of error exists.';
export const META_EXTRA = {};
for (const s of CEN) {
  if (META_EXTRA[s.id] || s.noMeta) continue;
  const rb = s.race_basis ?? 'not_applicable';
  META_EXTRA[s.id] = {
    label: s.label, domain: 'demographics', subtopic: s.subtopic, subtopic_label: SUBTOPIC[s.subtopic], unit: s.kind === 'rate' ? 'percent_0_100' : s.unit === 'years' ? 'years' : 'count',
    kind: s.kind === 'rate' ? 'share' : s.kind === 'count' ? 'count' : 'duration', decimals: s.decimals ?? 1, direction: 'neutral', comparableAcrossRaces: false,
    measureType: s.kind === 'count' ? 'count' : s.kind === 'median' ? 'median' : 'descriptive',
    definition: `${s.label}. U.S. Decennial Census 2010 (SF1 table ${s.table}${s.tables?.[2010] ? '/' + s.tables[2010] : ''}) and 2020 (DHC table ${s.table}). ${CAV}${s.kind === 'median' ? ' A median has no numerator or denominator: it is computed from the complete-count age distribution, so it carries no sampling error and no margin of error (2020 values carry disclosure-avoidance noise).' : ''}`,
    source: 'U.S. Census Bureau, Decennial Census 2010 Summary File 1 and 2020 Demographic and Housing Characteristics (api.census.gov /data/<year>/dec/sf1|dhc)', vintage: '2010, 2020 (decennial census)',
    race_basis: rb === 'alone_or_in_combination' ? 'mixed' : rb, race_basis_note: NOTES[rb] ?? NOTES.not_applicable, estimate_type: 'complete count (decennial census); 2020 includes differential privacy noise',
  };
}

// Reliability wording (topic-reliability ask 2026-12-24): PEP publishes no margin of error, so the series says so instead of leaving its reliability unknown.
const PEP_PRECISION = 'Modeled estimate, no sampling error published: the Census Bureau builds population estimates with its demographic component method from administrative records (births, deaths, migration), not from a survey or a count, and publishes no margin of error or standard error, so no confidence interval exists for this value.';
// ---- PEP series (definitions live in pull_pep.mjs PEP_META: [label, unit, kind, decimals, race_basis, note])
import { PEP_META } from './pep_meta.mjs';
for (const [id, [label, unit, kind, decimals, rb, note]] of Object.entries(PEP_META)) {
  META_EXTRA[id] = {
    label, domain: 'demographics', subtopic: id.includes('components') ? 'composition' : 'composition', subtopic_label: id.includes('components') ? 'Population change: components of change' : SUBTOPIC.composition, unit, kind, decimals, direction: 'neutral', comparableAcrossRaces: false,
    measureType: kind === 'count' ? 'count' : unit === 'percent_0_100' ? 'composition' : 'descriptive', definition: `${label}. ${note} ${PEP_PRECISION}`,
    ...(unit === 'rate' ? { per: 'per square mile of land area', unitLabel: 'people per square mile' } : {}),
    source: 'U.S. Census Bureau, Population Estimates Program (api.census.gov /data/2019/pep/charagegroups, /population, /components; county totals file co-est2025-alldata.csv for 2020-2025 components)', vintage: 'PEP vintage 2019 (2010-2019); components also vintage 2025 (2020-2025)',
    race_basis: rb, race_basis_note: note, estimate_type: 'model-based population estimate (no margin of error published)',
  };
}
