/**
 * race-basis.mjs -- the ONE classifier for the ethnicity basis of an indicator's race series (single writer: data-integrity).
 *
 * Codes (registry `race_basis`; the provider's own wording is kept in `race_basis_note`):
 *   acs_iteration       ACS race-iteration tables (B/C ....A-I): White = White alone NOT Hispanic (iteration H); Hispanic = any race (I);
 *                       Black, AIAN, Asian, NHPI, Other, Multiracial = race ALONE, ANY ethnicity (iterations B-G overlap Hispanic: never sum groups)
 *   nonhispanic_all     every single-race group is non-Hispanic; Hispanic = any race (decennial DHC/PL, CDC BRFSS/WONDER/NCHS, KIDS COUNT, CRDC, EEO-1, IPEDS, BJS, PolicyLink/IPUMS)
 *   alone_any_origin    race alone INCLUDING Hispanic persons; Hispanic is a separate ethnicity series that overlaps the race series (FBI/NIBRS arrests, HMDA applicants, LODES)
 *   mixed               documented per id in race_basis_note (PEP, QWI, ABS, CPS ...)
 *   not_applicable      no race dimension (race 'all' only)
 *   unverified          the source table could not be established from the registry: needs the owner's statement (validator warns)
 * Evidence: Census API concept labels for the iteration tables, e.g. B25003A ... B25003I (reports/race-basis-evidence.json).
 */
export const RACE_BASIS_CODES = ['acs_iteration', 'nonhispanic_all', 'alone_any_origin', 'mixed', 'not_applicable', 'unverified'];

/** [rule id, test on `${id} ${label} ${source} ${note} ${provider race text}` (lower case), code, evidence] -- first match wins */
export const RULES = [
  ['R01', /\b(hmda|loan_decisions|denial_rate)\b|^hmda_|home_purchase_denial|mortgage_denial/, 'alone_any_origin', 'HMDA: applicant race as reported, ethnicity is a separate field (CFPB HMDA data browser)'],
  ['R16', /stanford|open policing|traffic stop|arrest_given_stop|search_rate|stop_count/, 'nonhispanic_all', 'Stanford Open Policing Project standardises subject_race to mutually exclusive categories (white, black, hispanic, asian/pacific islander, other): Hispanic is its own category'],
  ['R02', /nea_cj_fbi|fbi (cde|shr)|nibrs|\bucr\b|hate_crime|fbi/, 'alone_any_origin', 'FBI collects race (alone) separately from Hispanic ethnicity; Hispanic persons are counted inside the race groups'],
  ['R03', /lodes|longitudinal employer/, 'alone_any_origin', 'LODES race = race alone; ethnicity is a separate dimension'],
  ['R04', /\bdec_|decennial|dhc|pl94171|pl 94-171/, 'nonhispanic_all', 'Decennial PL/DHC tables P2/H-series: race alone NOT Hispanic for every group; Hispanic any race'],
  ['R22', /cdc_mort_/, 'not_applicable', 'legacy CDC WONDER extract (dataset bi63-dtpu) is all-race only (data-gap-health)'],
  ['R23', /heart_disease_mortality|stroke_mortality/, 'unverified', 'CDC Atlas groups carry no non-Hispanic qualifier in the data; the Atlas documentation says non-Hispanic but it is not re-verified (data-gap-health): unverified until checked at cdc.gov/heart-disease-stroke-atlas'],
  ['R24', /sahie/, 'nonhispanic_all', 'Census SAHIE: state race groups are non-Hispanic race + Hispanic; county estimates are all-race (Census documentation, per data-gap-health)'],
  ['R05', /brfss|cdc wonder|wonder_|nchs|places_|health_nchs|mortality \(nchs\)/, 'nonhispanic_all', 'CDC BRFSS/WONDER/NCHS race-ethnicity: Hispanic separate; single races non-Hispanic'],
  ['R06', /kidscount|kids count/, 'nonhispanic_all', "AECF KIDS COUNT labels e.g. 'American Indian non-Hispanic' (row labels in education_kidscount)"],
  ['R07', /crdc|civil rights data collection/, 'nonhispanic_all', 'CRDC: Hispanic any race; White/Black/Asian/AIAN/NHPI/two-or-more non-Hispanic (collection definition)'],
  ['R08', /eeo-?1|eeo1/, 'nonhispanic_all', 'EEO-1: Hispanic or Latino reported separately; other categories are non-Hispanic'],
  ['R09', /ipeds|college scorecard/, 'nonhispanic_all', 'IPEDS race/ethnicity categories: Hispanic any race, others non-Hispanic'],
  ['R10', /\bbjs\b|bureau of justice statistics|nea_cj_bjs/, 'nonhispanic_all', 'BJS prisoner/probation tables: non-Hispanic race; Hispanic any race'],
  ['R11', /opportunity atlas|nea_cj_oa/, 'nonhispanic_all', 'Opportunity Atlas: non-Hispanic Black/White; Hispanic any race'],
  ['R12', /\bpep\b|pep_/, 'mixed', 'PEP: race alone + Hispanic origin published as both overlapping and non-Hispanic series; see note'],
  ['R13', /(^|[^a-z])qwi([^a-z]|$)|quarterly workforce|(^|[^a-z])abs([^a-z]|$)|annual business survey|survey of business owners|cps voting|cps_voter|nea_civ_cps/, 'mixed', 'race alone with ethnicity reported separately; the overlap differs by table (see note)'],
  ['R18', /^(dem|inf|ss|wf)\d{3}(\s|$)/, 'acs_iteration', 'IPUMS/ACS-derived workforce, demographics, social-services and infrastructure ids; value-level check against the Census API: WF001-3 / SS001 / DEM003 (reports/census-verification.json; DEM003 399/399 cells vs B01002B-I) -> ACS iteration basis'],
  ['R14', /eac|eavs|not tabulated|no race dimension/, 'not_applicable', 'source has no race dimension (all only)'],
  ['R17', /nea_health_chr|county health rankings|(^|[^a-z])chr([^a-z]|$)/, 'nonhispanic_all', "County Health Rankings race rows are labelled 'Black, non-Hispanic', 'White, non-Hispanic', 'Hispanic' (row labels in health_expanded)"],
  ['R15', /^nea\.|^nea_.*_\d{8}(\s|$)|policylink|ipums|national equity atlas/, 'nonhispanic_all', 'PolicyLink/IPUMS National Equity Atlas: mutually exclusive race-ethnicity groups, Latino separate'],
];

/**
 * @param {string} id @param {object} e registry entry @param {string[]|null} racesServed races (canonical slugs) the coverage snapshot saw for the id's family, or null
 * @param {boolean} acsTable true when the id is backed by an ACS B/C table
 */
export function classifyRaceBasis(id, e, racesServed, acsTable) {
  const text = `${id} ${(e.files ?? []).join(' ')} ${e.label ?? ''} ${e.source ?? ''} ${e.note ?? ''} ${e.definition ?? ''} ${typeof e.race_basis === 'string' ? e.race_basis : ''}`.toLowerCase();
  if (racesServed && racesServed.length && racesServed.every((r) => r === 'all')) return { code: 'not_applicable', rule: 'R00', evidence: 'only race "all" is served for this id' };
  for (const [rid, re, code, ev] of RULES) if (re.test(text)) return { code, rule: rid, evidence: ev };
  if (acsTable && /acs|census/.test(text + ' acs')) return { code: 'acs_iteration', rule: 'R20', evidence: 'ACS race-iteration table: White = iteration H (not Hispanic), Black..Multiracial = iterations B-G (alone, any ethnicity), Hispanic = iteration I' };
  if (/acs|american community survey|b\d{5}|c\d{5}|s\d{4}/.test(text)) return { code: 'acs_iteration', rule: 'R21', evidence: 'ACS source named in the registry entry' };
  return { code: 'unverified', rule: 'R99', evidence: 'source table not identifiable from the registry entry' };
}
