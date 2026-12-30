# Precision re-pull generators (Phase 2 closure, work package S1)

Generators that re-pull, from the documented source API, the precision fields (margin of error, standard error, numerator,
denominator) that the served rows lack. They write ONLY to the notes folder
`fix-reports/moe-repull/p2/` (override with `PRECISION_STAGE_ROOT`), never to a registered `public/data` file. Raw responses are cached
under `C:/Users/meeha/gate-scratch/source-cache/precision/<family>/` (override with `PRECISION_CACHE_ROOT`).

Rules built into `_lib.mjs`: keys are read in-process from the environment or `.env.local` (variable NAMES only: `CENSUS_API_KEY`,
`DATA_GOV_API_KEY`), sent only on the outgoing request (query parameter or `X-Api-Key` header) and never cached, logged or written;
every recorded URL goes through `sanitizeUrl`; at most 4 requests per second, one request in flight per process; HTTP 403 is recorded
as blocked and never retried with another User-Agent; C: free space is checked and the run stops under 30 GB.

| script | family | writes |
|---|---|---|
| `inventory.mjs`, `inventory_all.mjs` | read-only scan of the registered files: which cells lack the declared field | `inventory/` |
| `pull_acs_moe.mjs` (+ `_acs_engine.mjs`) | ACS 1-year / 5-year margins of error for the demographics spec series | `acs/` |
| `pull_acs_legacy_cfg.mjs` | legacy ACS ids configured by stat-census (SS003, overcrowding, bachelor, owner occupancy, DEM001 ...) | `acs-legacy/` |
| `pull_acs_median_flags.mjs` | ACS median earnings by disability (B18140): why no margin | `acs-median/` |
| `pull_abs_rse.mjs` | ABS employer firms, shares and SBO 2012 (published relative standard errors) | `abs/` |
| `pull_naep_se.mjs` | NAEP standard errors | `naep/` |
| `pull_hmda.mjs` | HMDA numerators and denominators (Data Browser aggregations and csv) | `hmda/` |
| `pull_bds.mjs` | Business Dynamics Statistics numerators and denominators | `bds/` |
| `pull_cancer_stage.mjs` | CDC USCS stage-at-diagnosis numerators and denominators | `cancer-stage/` |
| `pull_dec_dhc.mjs` | Decennial 2020 DHC homeownership numerators | `dec-dhc/` |
| `pull_fbi_participation.mjs` | FBI CDE agency participation (population and participated population) | `fbi/` |

Controlled-estimate rule (`_acs_engine.mjs`): the Census API publishes M = -555555555 for controlled estimates (state and county totals fixed to the
Population Estimates Program). A controlled component contributes a margin of 0 to a derived margin; a cell made only of controlled components has
no margin at all and is reported as `controlled_estimate_no_moe`, never given an invented one.

Run (light, network): `node scripts/data-pull/precision/inventory_all.mjs --filemap=<file map json>` then any `pull_*.mjs`.
See `fix-reports/p2-pulls.md` for results, sha1 of every staged file and the series that must stay flagged.
