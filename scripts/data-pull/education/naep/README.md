# NAEP (National Assessment of Educational Progress), Nebraska state results

Family `naep` of topic-education. Staged only (integration is done by stat-datawriter).

## Source
- NAEP Data Service API (NCES / National Center for Education Statistics), public, no key, no login:
  `https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx` (documented at https://www.nationsreportcard.gov/api_documentation.aspx).
- Jurisdictions pulled: `NE` (Nebraska public schools) and `NP` (national public schools, the comparator). Nebraska has no Trial Urban District, so there is no district series; NAEP publishes no county, school or ZIP value for any state.
- Participation and exclusion rates: NCES NAEP Technical Documentation, Sample Design tables "Weighted student response and exclusion rates ... state mathematics/reading assessment" (HTML, nces.ed.gov), years 2013-2024.
- Verification: NCES State Snapshot reports (PDF), e.g. `https://nces.ed.gov/nationsreportcard/subject/publications/stt2024/pdf/2024219NE4.pdf`.
- Terms: the API documentation says the results "are not intended to be stored in spreadsheets or databases because these results may change over time". The staged files record the Data Service version and retrieval date; re-run the puller to refresh. NCES publications are public domain; cite NCES NAEP.

## Files
| file | what |
|---|---|
| `naep_api.mjs` | cached (shared cache `C:\Users\meeha\gate-scratch\source-cache\naep`, keyed by URL hash), rate limited (>= 650 ms between calls per process, 2 processes at most), retrying client |
| `plan.mjs` | the call plan: NE+NP, QCData=true (adds stdError, cellN, StatCV), 14 statistics per call |
| `pull_naep.mjs [rev]` | network step (idempotent; `rev` walks the plan backwards so two processes can share it) |
| `fetch_participation.mjs` | NCES TDW response/exclusion pages (cached in `source-cache\naep_tdw`) |
| `build_naep.mjs` | offline build of the staged files, metadata and manifest (fails if any planned call is not cached; `--partial-ok` inspects without writing) |
| `reconcile_naep.mjs` | internal consistency checks on the API responses |
| `verify_naep.py` | independent re-pull (Python parser, categoryindex single-cell calls, ShowDetails instead of QCData) of a seeded random sample |
| `snapshot_check.py` | compares the 2022/2024 NCES State Snapshot PDFs (rounded integers) with the staged values |
| `probe_*.mjs`, `scan_*.mjs`, `inspect_cache.mjs`, `remaining.mjs` | discovery helpers used to find subjects, scales, variables, years |

Re-run: `node pull_naep.mjs` (about 1 hour: the service takes 3-10 s per call), then `node build_naep.mjs`.

## Transform
- value: `value` field of the API, rounded to 4 decimals; unit `index` (scale score 0-500) or `percent_0_100`.
- `se` = `stdError`; `moe` = 1.96 x se with `moe_level` 0.95 (NAEP publishes standard errors, not margins).
- `denominator` = `cellN`, the unweighted number of assessed students in the group; for share rows it is the total assessed sample.
- Suppression: `isStatDisplayable = 0`, value 999, or error flag bit 1 (reporting standards not met; NCES standard: fewer than 62 students in the group) gives `value: null`, `suppressed: true`, reason from the flag (`reporting standards not met` for bit 1). `quality_flag` carries `errorFlag` and `isStatDisplayable` verbatim plus the decoded flag names. Categories NAEP flags as not defined (bits 32/64, for example Two or more races before 2011) produce no row.
- Race: `SDRACE` (the trend variable) is the main family; `SRACE10` (2011 guidelines, from 2011) is the `_race10` family. Asian/Pacific Islander in SDRACE is stored as `asian` and labelled "Asian and Pacific Islander" (source label Asian/Pacific Islander).
- Year = NAEP assessment year (spring of the school year ending that year, same as the legacy `education.naep_*` ids); `period` = school year ('2023-24').
- Sample: R3 (accommodations permitted, default) is used where Nebraska has it; R2 (accommodations not permitted) is the only Nebraska sample before 2000 and is flagged by `sample`. 2000 R2 duplicates and other non-primary samples are in `education_entities/naep_state_r2_sample_*.json`.
