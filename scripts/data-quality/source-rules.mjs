/**
 * Registry `source` backfill (SOURCE_MISSING). Evidence-based only: a source string is assigned when the indicator id, its files or the
 * row-level `source` tokens it carries NAME a known publisher/series. Ids that match nothing stay without a source and are reported by the
 * validator (SOURCE_MISSING) so the owning session supplies one; nothing is guessed.
 * Order matters (first match wins). Tokens come from scripts/data-quality/.row-sources.json (collect-row-sources.mjs).
 */
const RULES = [
  [/(^|_)chr_|county.health.rankings/i, 'County Health Rankings & Roadmaps (University of Wisconsin Population Health Institute)'],
  [/(^|[^a-z])acs1[_-]|ACS1-|acs 1-year/i, 'U.S. Census Bureau, American Community Survey 1-year estimates'],
  [/brfss/i, 'CDC Behavioral Risk Factor Surveillance System (BRFSS), Nebraska'],
  [/cdc_mort|NCHS Mortality|nvss|(^|_)mortality/i, 'CDC National Center for Health Statistics, mortality (National Vital Statistics System)'],
  [/cdc_places|(^|[^a-z])places_/i, 'CDC PLACES (local data for better health)'],
  [/(^|[^a-z])qwi|QWI-|QWI /i, 'U.S. Census Bureau, Quarterly Workforce Indicators (QWI)'],
  [/(^|[^a-z])abs[_-]|ABSCS|ABSNESD/i, 'U.S. Census Bureau, Annual Business Survey (ABS)'],
  [/saipe/i, 'U.S. Census Bureau, Small Area Income and Poverty Estimates (SAIPE)'],
  [/bls[-_]laus/i, 'U.S. Bureau of Labor Statistics, Local Area Unemployment Statistics (LAUS)'],
  [/(^|[^a-z])cbp[-_]|CBP-/, 'U.S. Census Bureau, County Business Patterns (CBP)'],
  [/nonemp/i, 'U.S. Census Bureau, Nonemployer Statistics'],
  [/lodes/i, 'U.S. Census Bureau, LEHD Origin-Destination Employment Statistics (LODES)'],
  [/(^|[_.])pep[_.-]|demographics\.pep|pep_v/i, 'U.S. Census Bureau, Population Estimates Program (PEP)'],
  [/coi30/i, 'diversitydatakids.org, Child Opportunity Index 3.0'],
  [/nibrs|(^|_)fbi_/i, 'FBI Crime Data Explorer (NIBRS / UCR)'],
  [/(^|[_.])bjs[_.-]|dl_bjs/i, 'U.S. Bureau of Justice Statistics'],
  [/vera/i, 'Vera Institute of Justice, Incarceration Trends'],
  [/naep/i, 'NCES, National Assessment of Educational Progress (NAEP)'],
  [/nscas/i, 'Nebraska Department of Education, Nebraska Student-Centered Assessment System (NSCAS)'],
  [/sahie/i, 'U.S. Census Bureau, Small Area Health Insurance Estimates (SAHIE)'],
  [/hmda/i, 'FFIEC / CFPB, Home Mortgage Disclosure Act (HMDA) data'],
  [/eeo1/i, 'U.S. Equal Employment Opportunity Commission, EEO-1 public-use data'],
  [/crdc/i, 'U.S. Department of Education, Civil Rights Data Collection (CRDC)'],
  [/ccd_|(^|_)nces_ccd/i, 'NCES, Common Core of Data (CCD)'],
  [/(^|[^a-z])acs[_.0-9-]|census_acs|acs5|acs 5-year|(^|_)b\d{5}/i, 'U.S. Census Bureau, American Community Survey 5-year estimates'],
];

const KNOWN_SOURCES = new Set(RULES.map(([, s]) => s));

export function deriveSource(id, tokens = [], files = []) {
  // a row-level source that already IS one of the canonical source strings (Release 2: the fold stamps it on rows whose legacy FILE NAME was the evidence) is kept as is
  for (const t of tokens) if (KNOWN_SOURCES.has(t)) return t;
  const hay = [id, ...tokens, ...files].join(' ');
  for (const [re, s] of RULES) if (re.test(hay)) return s;
  return null;
}
