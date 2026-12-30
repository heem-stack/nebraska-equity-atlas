// source-verify / lib / backend-registry.mjs
// The ONE list of verifier backends. run.mjs takes its default (--backend= omitted) from here, so the default run, `--check`, the report and the baseline all cover every
// backend. Names are unique across the dispatchers (checked by __tests__/source-verify-integration.test.ts: no name is listed twice, and the lists below equal the
// WAVE1C_BACKENDS / WAVE2A_BACKENDS / SMALL_BACKENDS / W2B_BACKENDS the dispatchers export).
export const CORE_BACKENDS = Object.freeze(['acs', 'censusds', 'urban', 'bea']);                                       // run.mjs blocks
export const WAVE1C_NAMES = Object.freeze(['qwi', 'decennial', 'business']);                                          // lib/backends/wave1c.mjs
export const WAVE2A_NAMES = Object.freeze(['cdc', 'cms', 'fbi']);                                                     // lib/backends/wave2a.mjs
export const WAVE2C_NAMES = Object.freeze(['bls', 'fcc', 'sahie', 'pep', 'hud', 'hmda', 'uscs', 'naep', 'usaspending', 'j2j', 'cps']);   // lib/backends/small.mjs
export const WAVE2B_NAMES = Object.freeze(['lodes', 'crdc', 'qcew', 'ipeds', 'epa', 'sba', 'edfacts', 'ccd', 'misc', 'research']);       // lib/backends/wave2b.mjs
export const WAVE3B_NAMES = Object.freeze(['cdc2', 'cms2', 'fbi2', 'fars']);                                        // lib/backends/wave3b.mjs (CDC Socrata + EPHT, CMS facility counts, FBI county / SHR / hate, NHTSA FARS)
export const WAVE3A_NAMES = Object.freeze(['abs', 'scorecard']);                                                       // lib/backends/wave3a.mjs (Census ABS / SBO / ASE, College Scorecard API)
export const ALL_BACKEND_LIST = Object.freeze([...CORE_BACKENDS, ...WAVE1C_NAMES, ...WAVE2A_NAMES, ...WAVE2C_NAMES, ...WAVE2B_NAMES, ...WAVE3B_NAMES, ...WAVE3A_NAMES]);
export const ALL_BACKENDS = ALL_BACKEND_LIST.join(',');
