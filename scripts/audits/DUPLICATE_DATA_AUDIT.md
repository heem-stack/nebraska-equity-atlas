# Duplicate-data audit & dedup protocol — 2026-12-18

Scope: every `public/data/*.json` file (115 on disk, 103 wired into
`components/results-client.tsx`'s `ALL_DATA_FILES` at the start of this
audit, 94 after the fixes below). Not in scope: page UI, mobile layout,
missing-data coverage (other sessions own those this round).

Tooling (committed, reusable):
- `scripts/audits/dup-lib.mjs` — shared identity-key + classification logic.
- `scripts/audits/extract-wiring.mjs` — reads the live `ALL_DATA_FILES`
  array straight out of `results-client.tsx`'s source text.
- `scripts/audits/duplicate-scan.mjs` — raw cross-file scan, wired or not.
- `scripts/audits/duplicate-scan-live.mjs` — same scan restricted to the
  live, post-`excludeIndicatorIds` row set (what a user actually sees).
- `scripts/audits/check-duplicate-data.mjs` — the enforcing gate; see
  Part 3 below. Run manually with `npm run check-duplicates`.

Identity key used: `(metricKey(indicator_id), geo_type, geography, year,
race, measure)`. `metricKey()` mirrors `lib/canonical/indicator-id.ts`.
Geography and race are normalized across the schema variants actually
found in these files (`geo_code_long`/`geography_id`/`geo_id`/`GEO_NAME`/
`geography_name` for geo; `raceth_label`/`race_group`/`raceth` for race;
`geo_type`/`geography_level` for geo type) — the naive key `metricKey()`
alone (or results-client.tsx's own fetch-level dedup key) does NOT do
this, which is exactly how several of the bugs below went uncaught: two
files describing the same fact under different field-name schemes never
collide in the app's own dedup.

## Part 1+2: findings and fixes, by classification

### A. TRUE DUPLICATES — fixed in this audit

All of these were confirmed by direct row comparison (not just a key
match) before fixing: either every value agreed exactly, or (where noted)
the only disagreement was a trivial unit/label difference, not a real
data conflict. Fixed via `components/results-client.tsx`'s existing
`excludeIndicatorIds` pattern, or by removing a wiring entry outright when
a whole file turned out 100% redundant.

| # | What | Fix |
|---|------|-----|
| 1 | `geo_indicators_criminal_justice.json` is byte-for-byte identical (82/82 rows, 12/12 ids) to `geo_indicators_criminal_justice_allrace.json`, which `app/analyze/justice/page.tsx` already treats as canonical | Removed the file's `ALL_DATA_FILES` entry entirely |
| 2 | `pipeline_staging/nea_wages_missing_rows.json`'s entire content (3,516 rows, `acs_mhi_allrace_zcta`) is a 100% exact duplicate of `geo_indicators_zcta_income_allrace.json` | Removed the file's entry |
| 3 | `geo_indicators_staging_health.json`'s entire content (376 rows) exactly matches rows already in `geo_indicators_health.json` | Removed the file's entry |
| 4 | `pipeline_staging/forkA_health.json` likewise 100% duplicates `geo_indicators_health.json` (confirmed once race-label spelling is normalized: `white`/`asian`/`aian`/`hispanic` here = `White`/`Asian American`/`Native American`/`Latino` there — same 5 real groups) | Removed the file's entry |
| 5 | `pipeline_staging/forkB_economic.json` == `geo_indicators_staging_economic.json` (282/282 rows, 18/18 ids, identical) | Removed the file's entry |
| 6 | `pipeline_staging/forkC_housing.json` == `geo_indicators_staging_housing.json` (95/95, 10/10) | Removed the file's entry |
| 7 | `pipeline_staging/forkD_edu_crim.json` == `geo_indicators_staging_edu_crim.json` (76/76, 10/10) | Removed the file's entry |
| 8 | `pipeline_staging/forkE_demographics.json` == `geo_indicators_staging_demographics.json` (128/128, 6/6) | Removed the file's entry |
| 9 | `pipeline_staging/canonical_city_rows.json`'s 3 ids (`nea.labor_force_participation_rate`, `nea.employment_population_ratio`, `nea.joblessness_rate`; 15 rows each) duplicate `employment_lfpr_rows.json`/`employment_ep_ratio_rows.json`/`employment_joblessness_rows.json` (41 rows each — broader coverage) at exactly 100x off (a `0.8478` vs `84.78` fraction-vs-percent mislabeling, not a real disagreement — ratio is exactly 100 for every one of the 45 overlapping rows) | Removed the file's entry |
| 10 | `geo_indicators_economics__full_coverage.json`'s `nea_economics_poverty` (4,608 rows) and `nea_economics_school_poverty` (3,456 rows) are exact duplicates of `geo_indicators_economics__poverty_allrace.json`'s copies | Added both ids to the file's existing `excludeIndicatorIds` (joining the already-excluded `nea_economics_neighborhood_poverty`) |
| 11 | Same file's `nea_economics_income_growth`/`nea_economics_income_inequality`/`nea_economics_racial_equity_in_income` (160/72/45 rows) exactly duplicate `geo_indicators_economics__income_allrace.json` | Added to the same exclusion set |
| 12 | `geo_indicators_workforce.json` contains 4 fully-duplicated indicators: `nea_wages_median_20221021` (2,628 rows, == `geo_indicators_economics__wages_median.json`), `nea_wages_15hr_20221122` (2,628, == `wages_15_hr_min.json`), `nea_employment_20220725` (4,064, == `employment.json`), `nea_occupation_segregation_20220718` (1,984, == `occupational_segregation.json`) | Added all 4 ids to the file's existing `excludeIndicatorIds` (joining `testing`); kept `nea_working_poor_20221207`, its one real unique indicator |
| 13 | `geo_indicators_education_r1_allrace.json`'s 23 bare-id indicators (`iss_suspension`, `oos_suspension_1`, …, `sat_act`) exactly duplicate `geo_indicators_education_allrace_v2.json`'s same ids, which has equal-or-slightly-broader coverage (e.g. `iss_suspension`: 332 rows in v2 vs 326 here) | Added all 23 to a new `excludeIndicatorIds`; kept its 3 unique `education.oss_suspension`/`education.expulsion`/`education.specialed_oss_suspension` |
| 14 | `geo_indicators_justice_canonical.json`'s `justice.arrest_given_stop`/`arrests`/`jail`/`search_rate` (18 rows) exactly duplicate `geo_indicators_criminal_justice_allrace.json`'s same ids, and were rendering under the wrong domain (`social_justice` here vs `criminal_justice`, the domain `app/analyze/justice/page.tsx`'s own import treats as canonical) | Added the 4 ids to a new `excludeIndicatorIds`; kept `justice.juvenile_placement_rate`, its one unique indicator |
| 15 | `geo_indicators_staging_edu_crim.json`'s 8 `criminal_justice.*` ids (64 of its 76 rows) exactly duplicate `geo_indicators_criminal_justice_allrace.json`, same wrong-domain issue as #14 | Added the 8 ids to a new `excludeIndicatorIds`; kept its 2 real `education.*` ids |

Net effect: `ALL_DATA_FILES` went from 103 entries to 94 (9 fully removed);
5 existing/new `excludeIndicatorIds` sets were extended or added, removing
roughly **23,000 duplicate-rendered rows** from the live site (rough count
from the live scan's before/after cluster totals, not an exact row tally).

### B. FALSE POSITIVES — confirmed, nothing changed

- **`poverty_rate` (social_justice domain) vs `acs5_2022.poverty_rate`
  (economics domain)** — the example given in this audit's own brief.
  Confirmed by an earlier session as two genuinely distinct ACS estimates
  (consistent ~1.5pt gap); not touched by this scan either, since the two
  ids don't share a `metricKey()` collision once domain-specific dotted
  prefixes are accounted for.
- `pipeline_staging/canonical_city_rows.json` vs the `employment_*_rows`
  files initially classified as a value *conflict* by this scan's naive
  "same id, do the numbers match" heuristic (ratio ~100x) — re-classified
  to a true duplicate (see A.9) once the unit mismatch was checked by
  hand. Kept here as a worked example of why Part 1's classifier output is
  a *starting point*, not a verdict (per the task brief) — this one would
  have been wrongly left alone, or wrongly "fixed" by averaging two
  numbers 100x apart, without checking the actual units.

### C. CONFLICTS — flagged, NOT fixed (need a source check this audit can't do from the JSON alone)

| Files | What disagrees | Why not fixed |
|---|---|---|
| `geo_indicators_economics__full_coverage.json` vs `geo_indicators_economics__poverty_allrace.json` | 622 of 6,072 overlapping `nea_economics_poverty` cells disagree by 10-100% (e.g. 1990 Asian American `pPOV_150_18TO24_ipums`: 0.3145 vs 0.4597) | Confined entirely to small-sample IPUMS race categories (Asian American / Pacific Islander / Mixed-Other) — looks like two different sample-weight recalculations of the same microdata extract, not a pipeline bug either file introduced. Removing `full_coverage.json`'s copy (fix #10 above) stops the double-render, but does not resolve which number is right for these 622 cells — that's still `poverty_allrace.json`'s own internal problem to root-cause against the actual IPUMS extract. |
| `geo_indicators_economics__wages_median.json` / `wages_15_hr_min.json` / `employment.json` / `occupational_segregation.json` | Within each file, many `(geo/year/race/measure)` cells have 8-50 *conflicting* values with no distinguishing field — e.g. one `wages_median.json` cell has values 15.0, 26.0, 23.0, 11.0, 14.0, 9.0, 17.0, 28.0 all under the identical key | This is the exact same bug already documented on `geo_indicators_economics__business_revenue.json` (a dropped NAICS-sector dimension from the source Census extract) — now confirmed to also affect these 3 files. A pipeline-level fix (recovering the dropped dimension at the source) is needed; file-exclusion can't fix a within-file problem. Flagged for pipeline-audit. |
| `geo_indicators_health_r1_allrace.json` internal `health.diabetes`/`health.obesity` (year 2024 only) | Same file's own 2023-vintage rows (both `health.diabetes` and its duplicate-by-another-name `diabetes_prevalence`) agree with `geo_indicators_health.json` (~10.6-16.2%); its 2024-vintage `health.diabetes` row for the same state/race instead reads **87.52%** — not plausible as a diabetes prevalence rate, and not a clean unit-flip of any other value present (not the complement, not a 100x/10x scale issue) | Looks like a genuine pipeline error in this file's 2024 BRFSS re-export specifically, isolated to `health.diabetes`/`health.obesity`. Needs a source check (was 87.52 meant for a different cell/indicator entirely?), which is outside what this audit can determine from the JSON. Flagged for pipeline-audit. |
| `geo_indicators_health.json` vs `geo_indicators_health_r1_allrace.json` (also `health_chronic_allrace.json`) | Several BRFSS indicators (`fair_poor_health`, `no_personal_doctor`, `poor_mental_health`, `current_smoking`) at 2024/state/Nebraska level drift 2-85% between `health.json`'s export round and the `r1_allrace`/`chronic_allrace` export round, for the *same* race/year/geography | Two independent BRFSS export passes for the same survey year that don't agree — could be preliminary vs. revised BRFSS releases, a different weighting methodology, or a genuine error in one pass. Needs the actual BRFSS source checked, not a guess from this audit. |
| `geo_indicators_health_chronic_allrace.json` vs `geo_indicators_health_r1_allrace.json` | 163 rows across `diabetes_prevalence`/`obesity_prevalence`/`uninsured_rate` (and ~294 more once every `health.X`-vs-`X` id-spelling pair is counted) match exactly | **Partial** overlap only — both files also carry thousands of *non*-overlapping rows under these same ids (e.g. `uninsured_rate`: 235 rows in chronic_allrace vs only 47 shared with r1_allrace). The existing `excludeIndicatorIds` mechanism operates at the whole-id level and can't safely resolve this without discarding real unique rows from whichever file loses. Needs a row-level reconciliation tool, not a file-level exclusion — see Part 3's recommendation. Not fixed here. |
| `geo_indicators_health_chronic_allrace.json` vs `geo_indicators_health_insurance_allrace.json` | `uninsured_rate`/`health.uninsured_rate`: 99-row overlap, but `health_insurance_allrace.json` has 6,299 total rows for this one id | Same partial-overlap problem as above. Not fixed. |
| `geo_indicators_demographics_part1.json` vs `geo_indicators_demographics_part2.json` | 112 rows of `nea_demographics_enrollment_2025` (specific school/grade/race/gender cells) are exact duplicates sitting at the part1/part2 file-split boundary | Same partial-overlap problem: part1 has 10,948 rows and part2 has 53,172 rows under this one id, the vast majority *not* overlapping (different schools). Not fixed. |

All seven rows above are the `check-duplicate-data.mjs` gate's
`KNOWN_CONFLICTS` baseline (Part 3) — documented there with the same
reasoning, so a brand-new duplicate doesn't get silently absorbed into
these entries' headroom.

### Not reproduced / already fixed before this audit started

- `DEM001`-`DEM005` bare-code duplication, `geo_indicators_other.json`'s
  stale re-serve of 8 already-domained indicators, and the Working-Poor-
  style indicator-id collisions mentioned in this audit's own brief were
  all already fixed in `results-client.tsx` by earlier sessions (dated
  comments from 2026-12-17/18 throughout the file) by the time this scan
  ran. Re-verified they stay fixed (none reappeared in the post-fix scan).

## Part 3: the prevention protocol

**Reality check on `langsmith-observability`**: this codebase makes zero
LLM API calls anywhere (confirmed independently by earlier Grant
Builder/CNA audits, and nothing in `lib/`, `app/`, or the pipeline scripts
touches Anthropic/OpenAI/any model API) — LangSmith is an LLM
observability/tracing tool and has no application here. Not used.

**Reality check on the actual pipeline**, per pipeline-audit's reply
(session `83854f`, asked via `SendMessage` while this audit was running):
- `export_portal_data_v2.py` — the script `package.json`'s `export-data`
  points to — **does not exist in this checkout at all**; `../pipeline/`
  here contains only a docs markdown file, no code. The real pipeline
  tree lives elsewhere, outside this checkout.
- No existing cross-file uniqueness check of any kind (`dm2_preflight.py`,
  `dm2_profile.py`, a Makefile, `.github/workflows`) exists anywhere in
  this checkout. `public/data/*.json` really is the first and only point
  where every domain's export sits side by side with nothing checking
  between generation and serving.
- Confirmed directly (pipeline-audit ran the build twice): Cloudflare's
  real deploy sets `CF_PAGES`, so **production builds never re-run the
  data pipeline at all** — they build from whatever JSON is already
  committed. The pipeline runs offline/locally, wherever that other
  `pipeline/` tree actually lives, and its output gets committed
  directly with zero gate in between.
- Per-file conventions are NOT consistent even for literal duplicates of
  the same indicator (pipeline-audit hit this directly fixing dropped-
  dimension bugs this session): different geo-code digit-padding (16 vs
  17 vs 5 digits for the same geography across files), different race-
  code schemes, different value types (string-with-decimal vs raw
  number) for nominally-identical data. This independently confirms why
  `dup-lib.mjs`'s identity key normalizes geo/race/type across schemas
  instead of assuming one schema — a naive key assuming shared
  conventions, even across two files with the IDENTICAL indicator_id,
  would still miss or wrongly split real duplicates.
- `scripts/fix_pipeline_bugs.py` is real, existing partial tooling (a
  `KEYWORD_TO_DOMAIN` dict and several one-off `export_X()` fixers for
  legislation bills / `canonical_extended`) — not a uniqueness checker,
  but worth knowing about if extending this protocol.

Given `npm run check-duplicates` is wired in unconditionally (it runs
inside the `build` script's chain regardless of whether the `CF_PAGES`
branch skips `export-data`), it still runs on every real Cloudflare
deploy build even though the pipeline itself doesn't — this is the one
automatic enforcement point this repo actually has. Since there is no
other hook to attach to and no CI, pipeline-audit's suggested fallback
for catching a duplicate *earlier* (before it's even committed) is a
pre-commit git hook, or simply running `npm run check-duplicates` by hand
right after editing `public/data/*.json` or `ALL_DATA_FILES` — which is
effectively what pipeline-audit has been doing manually all session by
re-reconciling value-multisets before writing each fix. Not implemented
as an actual git hook here (plain git hooks aren't version-controlled by
default, so it wouldn't reach other contributors without a tool like
husky — a bigger dependency change than this task asked for); documented
here as the natural next step if duplicates keep slipping in before the
build-time gate catches them.

**Given that reality, the protocol is a static-JSON-level gate, not a
database constraint or a streaming dedup job:**

1. **`scripts/audits/check-duplicate-data.mjs`** — the enforcing script.
   It rebuilds the exact same identity-key clustering this audit used,
   restricted to the live, post-`excludeIndicatorIds` row set (mirroring
   `results-client.tsx`'s own render-time filtering), and fails
   (`process.exit(1)`) if it finds a cross-file cluster that isn't in its
   documented `KNOWN_CONFLICTS` list (the 7 rows in Part 2C above, each
   with a cluster-count ceiling so the check also fails if an *already
   accepted* conflict quietly grows bigger rather than staying put).
2. **Wired into `npm run build`** (`package.json`): runs after
   `export-data` (when that step runs) and before `next build`, so it
   fires on both a local dev export AND every Cloudflare Pages build —
   the only two places this app's build currently runs, since there's no
   CI to add a separate gate to.
3. **Also runnable standalone**: `npm run check-duplicates`, for a session
   to run right after editing `ALL_DATA_FILES` or adding a new
   `public/data/*.json` file, before committing — the same moment every
   duplicate in Part 2A was actually introduced (a new file added to
   `ALL_DATA_FILES` without checking whether its content already existed
   under a different id elsewhere).
4. **What a failure means, concretely** (also documented at the top of
   the script itself): run `duplicate-scan-live.mjs --json out.json`,
   find the new cluster, and do ONE of:
   - **True duplicate** → add an `excludeIndicatorIds` entry on the
     non-canonical file's `ALL_DATA_FILES` entry, exactly like the 15
     fixes in Part 2A.
   - **False positive** (two real, different measurements that collide
     on the naive key) → no code change; add it to `KNOWN_CONFLICTS` with
     a one-line reason, same as the `poverty_rate` example.
   - **Conflict** (same claimed fact, disagreeing values, root cause
     needs the actual source) → add it to `KNOWN_CONFLICTS` with both
     values/sources noted, same as the 7 rows in Part 2C, and hand it to
     whoever owns that data source — never resolved by guessing in this
     script.
5. **Where this does NOT reach**: a file that duplicates another file's
   data but is never added to `ALL_DATA_FILES` in the first place (dead
   weight on disk, no live bug) isn't caught by this gate, since the gate
   only scans the *wired* dataset. `scripts/audits/duplicate-scan.mjs`
   (the unrestricted scan, also committed) is the tool for a periodic,
   non-blocking "any dead duplicate files lying around" sweep — run by
   hand, not part of the build, since an unwired duplicate isn't a
   shipping bug, just repo clutter.
6. **The real structural gap this audit found, for future work**: the
   `excludeIndicatorIds` mechanism (and this gate) work at the whole-
   indicator-id level. Three of the seven flagged conflicts (health_
   chronic_allrace/health_r1_allrace, health_chronic_allrace/health_
   insurance_allrace, demographics_part1/part2) are *partial* overlaps —
   the same id has both duplicate AND unique rows across two files — and
   neither the existing fix pattern nor this gate can resolve those
   without a row-level (not id-level) reconciliation tool that would keep
   each file's unique rows while dropping only the exact duplicate cells.
   That tool doesn't exist yet; it's the next real piece of this
   protocol, not something to force through `excludeIndicatorIds`.

## Verification before committing

- `npx tsc --noEmit` — clean.
- `npx jest` — 7 suites / 19 tests, all pass.
- `CF_PAGES=1 npx next build` — succeeds, 31/31 static pages generated
  (pre-existing warnings only: a `maplibre-gl` import warning and 3
  unrelated `react-hooks/exhaustive-deps` warnings in files this audit
  didn't touch).
- `npm run check-duplicates` — passes against the fixed wiring; confirmed
  it would have failed with ~12,358 unexplained clusters against the
  original pre-fix wiring (smoke-tested against the git-HEAD version of
  `results-client.tsx` before committing), so it's a real regression
  test, not a no-op.

## Round 2 — statistical re-investigation of the flagged conflicts (same day)

Asked to apply expert statistical methods to resolve the Part 2C conflicts
rather than leave all seven as permanently flagged. Re-investigated each
with the same root-cause rigor as Part 1/2, rather than accepting the
first plausible explanation. Two real corrections came out of this pass —
one a regression this audit itself had just introduced, one a
misdiagnosis inherited from before this audit started.

### Regression found and fixed: full_coverage.json's poverty/neighborhood-poverty exclusion

The Part 2A fix that excluded `nea_economics_poverty`, `nea_economics_
school_poverty`, and (from an earlier session) `nea_economics_
neighborhood_poverty` from `geo_indicators_economics__full_coverage.json`
in favor of the dedicated files was **too blunt**. Row *counts* matched
exactly (4,608 = 4,608 for `nea_economics_poverty`), which read as "equal
coverage" — but a full key-set comparison (not just counts) found only
3,384 of those 4,608 keys actually overlap between the two files.
`geo_indicators_economics__full_coverage.json` carries two entire race
categories — **"Native American"** and **"People of color"** — that
`geo_indicators_economics__poverty_allrace.json` has at *no* geography,
for *any* year, for either poverty indicator (confirmed via its full race
vocabulary: All/White/Black/Latino/Asian American/Pacific Islander/
Mixed-other/Other — no Native American, no People of color, anywhere).
The earlier blanket exclusion had silently deleted that data from the
live site. Same gap, same two races, on the pre-existing (not this
audit's) `nea_economics_neighborhood_poverty` → `geo_indicators_social_
justice.json` exclusion, where `social_justice.json` covers Native
American (as "American Indian or Alaska Native", confirmed byte-for-byte
equal to this file's own Native American rows) but not People of color.

**Fix**: added a row-level `excludeRow` predicate (a new sibling to
`excludeIndicatorIds` on `FileEntry`, mirroring the existing `domainFn`
pattern) that excludes `full_coverage.json`'s rows for these 2 indicators
only for the 7 race categories `poverty_allrace.json`/`social_justice.
json` already serve, keeping Native American and People of color wired
from here — restoring 918 + 768 + 32 = 1,718 rows that the earlier
exclusion had removed. `scripts/audits/row-level-excludes.mjs` is a
hand-maintained JS mirror of this predicate (extract-wiring.mjs reads
`results-client.tsx`'s source text, not executed TypeScript, so an
arbitrary row-level function can't be auto-extracted the way a `Set` can)
— both `duplicate-scan-live.mjs` and `check-duplicate-data.mjs` now also
detect and hard-fail if a file gets a real `excludeRow` with no matching
mirror entry, so this class of silent drift can't recur unnoticed.

The *value* disagreement this file's copy had with `poverty_allrace.
json`'s own copy (the 622 Asian American/Pacific Islander/Mixed-Other
cells, 10-100% apart) is now moot for rendering — only `poverty_allrace.
json`'s number ever shows for those 7 shared races — but that doesn't
make `poverty_allrace.json`'s own number verified correct; it's now a
single-source accuracy question outside what duplicate-file comparison
can resolve, same as any one indicator's accuracy would be.

### Misdiagnosis corrected: the "dropped NAICS/dimension" theory was wrong for 4 of 5 files

Re-investigated the Part 2C claim that `geo_indicators_economics__
wages_median.json`, `wages_15_hr_min.json`, `employment.json`, and
`occupational_segregation.json` all shared `business_revenue.json`'s
documented "dropped NAICS-sector dimension" bug (many rows per
geo/year/race/measure cell, no distinguishing field). Checking every
field actually present in each file (not just the ones this audit's
scanner had been reading) found real, fully-populated extra-dimension
fields on 4 of the 5:

| File | Extra field(s) found | Result |
|---|---|---|
| `wages_median.json` | `pov_escat01` (3 values), `agecat01` (3 values) | 2,628/2,628 rows now land on a unique key — **0** collisions |
| `wages_15_hr_min.json` | same 2 fields | 2,628/2,628 unique — **0** collisions |
| `employment.json` | `pov_escat01`, `agecat01`, **and** `emp_meas01` (4 values) | 4,365/4,365 unique — **0** collisions |
| `business_revenue.json` | `industry` (19 values — the real NAICS-2017 2-digit sector codes: `00,11,21,22,23,31,42,44,48,51,52,53,54,56,61,62,71,72,81`), `firm_type01` (3 values), `racethd` (a finer race code than `raceth_label`) | 16,686/16,686 unique — **0** collisions |
| `occupational_segregation.json` | **none found** — only the 10 base fields, no extra dimension anywhere in the file | still 108 keys with up to 23 colliding rows each — **confirmed genuine data loss**, this one claim was right |

`business_revenue.json`'s own code comment ("NAICS2017 ... the pipeline
left it out") is simply factually wrong — the field is there, fully
populated, confirmed to be the standard NAICS-2017 sectors. Corrected
every comment in `components/results-client.tsx` that repeated this
claim, and taught `scripts/audits/dup-lib.mjs`'s identity key about all 6
extra fields (`EXTRA_DIMENSION_FIELDS`) so this audit's own scanner stops
mis-flagging them too.

**This does not mean these 4 files are now "fixed" indicators**, though:
none of them has an aggregate "all ages / all poverty statuses / all
industries" row to use as a single headline number (`agecat01` only has
codes 3/4/5, never a 0/all code; `industry`'s `00` is itself still split
by `firm_type01`/`racethd`), and there's no population/firm-count field
to compute a real weighted total from. `results-client.tsx`'s render
path still reads none of these fields, so a user viewing e.g. "Median
Wages" today sees one arbitrary `pov_escat01`×`agecat01` combination out
of 9 real, equally-valid ones — not a duplicate-data problem (this
audit's scope), but a real under-surfaced-dimension problem for whoever
owns Economics-domain rendering: needs either a pipeline-supplied
aggregate row or a UI that facets by age/poverty-status/industry.
Flagging prominently rather than guessing at a default slice to show.

### Diagnosis sharpened: the health.diabetes/health_r1_allrace anomaly is systematic, not a one-off

Re-examined `geo_indicators_health_r1_allrace.json`'s full year-by-year
time series for `health.diabetes` (White, Nebraska): 2023=10.6%,
2022=10.6%, 2021=9.2%, 2019=0.8%, 2018=1.1%, 2016=0.8%, 2015=0.8%,
2014=8.9% (plausible-looking) interleaved with 2024=87.52%, 2020=88%,
2017=87.8%, 2025=85.54% (implausible as a diabetes rate, but suspiciously
consistent *with each other* across 4 different years). `health.poor_
mental_health` shows the same bimodal shape (2019=62.6, 2021=60.8,
2022=57.9, 2023=59 vs 2020=26.5, 2024=29.42, 2025=28.86). This is too
clean and too repeatable across multiple years to be random sampling
noise or a single typo — it looks like the pipeline mapped the wrong
BRFSS source variable/question code onto these indicator_ids for
specific survey years, consistently. Upgraded the finding (and `check-
duplicate-data.mjs`'s `KNOWN_CONFLICTS` documentation) from a vague
"likely a pipeline error" to this specific, testable hypothesis — still
flagged for pipeline-audit, not fixed here, since confirming or refuting
it needs the actual BRFSS variable-code mapping per survey year, which
isn't recoverable from the JSON alone.

### Re-verified as safe: every other Part 2A fix

Before trusting any more "row counts matched" conclusions after finding
the regression above, re-checked every other Part 2A exclusion by full
key-set (not count) comparison, normalizing geography the same way
`lib/canonical/geography.ts`'s `resolveGeo()`/`normalizeGeoId()` actually
does at render time (`.slice(-5)` for county-level codes, etc. — a raw
string comparison without this falsely flagged `geo_indicators_
education_r1_allrace.json`'s county rows as "almost entirely non-
overlapping" with `education_allrace_v2.json`'s, when properly decoded
they agree to within a handful of rows, all favoring the file this audit
already kept as canonical). Confirmed clean for: `income_growth`/
`income_inequality`/`racial_equity_in_income` (0 gap), `education_r1_
allrace`'s 23 ids (2-8 row residual gap, favoring the kept file), `justice_
canonical`'s 4 ids (exact race-set match), `staging_edu_crim`'s 8
`criminal_justice.*` ids (exact match), and all 9 whole-file removals
(exact row-count and content matches already verified in Part 2A). No
further regressions found.

### Verification (round 2)

- `npx tsc --noEmit` — clean.
- `npx jest` — 7 suites / 19 tests, all pass.
- `CF_PAGES=1 npx next build` — succeeds, 31/31 static pages.
- `npm run check-duplicates` — passes (591 clusters, all within the
  updated `KNOWN_CONFLICTS` baselines); confirmed the gate's new
  `excludeRow`-drift check fires correctly (tested by temporarily
  removing the `row-level-excludes.mjs` entry and confirming a hard
  failure, then restoring it).

## Round 3 — answering a source-review session's grouping-key question (2026-12-19)

Asked whether `indicator_id` is a safe grouping key for a Results-page
redesign (collapsing year into a per-indicator trend chart). Two new
tools, both committed:

- `scripts/audits/label-collision-scan.mjs` — finds indicator_ids that
  are completely different strings (no shared `metricKey()` prefix) but
  carry the same human-readable label. `duplicate-scan-live.mjs`'s
  identity key structurally can't catch this class, since it only
  compares ids that already look related.
- `scripts/audits/scale-jump-scan.mjs` — for each (id, geo, race,
  measure) time series, flags a >20x (or <1/20x) year-over-year jump, a
  signature of two units/scales or two uncaptured dimensions sharing one
  series.

**Found and fixed 2 more true duplicates** this turned up (same pattern
as Part 2, same fix):
- `nea_working_poor_20221207` (`geo_indicators_workforce.json`) ==
  `nea_economics_working_poor` (`geo_indicators_economics__full_
  coverage.json`) — 1,629/1,629 rows byte-for-byte identical, both
  labeled "Working Poor," ids sharing no substring. Excluded from
  `full_coverage.json`.
- `geo_indicators_education_crdc_allrace.json` (175 rows, 25 dotted
  `education.*` ids, always exactly 7 state-level rows per id) is a
  100% duplicate of `geo_indicators_education_allrace_v2.json`'s own
  state-level subset of the same 25 bare ids (24/25 ids match exactly;
  the 25th, `school_arrest`, matches 6 of 7 rows — the 7th, NHPI, is a
  raw `"[object Object]"` in the CRDC file, a serialization bug on that
  side, not real data to preserve). Removed the file's wiring entry
  entirely. **Also taught `dup-lib.mjs`'s `raceKey()` the app's real
  `RACE_ALIASES` table** (not just lowercasing) while investigating this
  — the scanner missed the match at first because the two files spell
  the same race "Hispanic" vs "Latino," which the real render path
  already treats as identical.

**Found, not fixed — flagged for the redesign and for whoever owns
education-domain rendering**: `geo_indicators_education_allrace_v2.json`
mislabels its own race codes for every one of these 25 CRDC-sourced
indicators — confirmed its `raceth` code `04` is labeled "Other" and
`07` is labeled "People of color," where the actual CRDC codebook (and
`education_crdc_allrace.json`'s own correct labels, before removal) has
`04`=Asian and `07`=Multiracial. Removing the CRDC file's correct copy
does not fix this; v2.json's own labels stay wrong. Directly relevant to
a race-pivoted Disparity table: pivoting these ids by race would attach
the wrong race name to a correct number.

**Answering the three questions directly** (full reasoning and more
examples relayed to the requesting session):
1. `indicator_id` is NOT fully safe alone — confirmed one more label-
   drift case beyond the ones already fixed (the 2 above), via a
   systematic scan, not just the one example given. 43 labels across
   the wired dataset map to 2+ distinct ids; most are legitimate (a
   `nea_*` id duplicated across a catch-all and a dedicated file, a
   `WF00N`/`SS00N` code alongside a semantic id for the same ACS
   concept at a different geography) rather than new bugs, but the two
   above were real and are now fixed.
2. Yes — grouping by `indicator_id` alone, ignoring year, exposes the
   SAME "extra uncaptured dimension" problem already found and
   documented for `wages_median.json`/`wages_15_hr_min.json`/
   `employment.json` (Round 2 above), and at least one new instance:
   `geo_indicators_housing.json`'s `nea_housing_burden_20230113` carries
   `rentown01` (renter/owner) and `houseburd01` (burden-severity tier)
   fields that aren't in any key this audit builds either — multiple
   real, differently-scaled values share one (id, geo, year, race) cell
   today, picked arbitrarily by row order. A trend chart built by
   grouping on `indicator_id` alone would silently zigzag between these
   sub-population slices per year, not show a real trend. Also:
   `geo_indicators_education_kidscount.json`'s `kidscount_103` has a
   literal constant placeholder row (`value: 100`, every year) sharing
   every field with its real population-count row, no distinguishing
   field at all — a same-file, no-extra-dimension conflict distinct
   from the "real but uncaptured dimension" pattern.
3. Beyond the 2 fixed above and the v2.json race-mislabeling: this
   audit's scope was cross-file duplicates, not single-file dimension
   loss, so the `kidscount_*`/`rentown01`/`houseburd01`-style issues were
   never in scope to fix, only to flag. `scale-jump-scan.mjs --json
   out.json` lists every affected `indicator_id` (64 found, led by the
   already-known economics cases) for anyone who wants the full list
   before deciding a grouping key.

### Verification (round 3)

- `npx tsc --noEmit` — clean.
- `npx jest` — 7 suites / 19 tests, all pass.
- `CF_PAGES=1 npx next build` — succeeds.
- `npm run check-duplicates` — passes (591 clusters, within baselines).

## Round 4 — Census-verified fix + one more false "conflict" (2026-12-19)

The source-review session relayed a `nea_economics_business_ownership` /
`nea_business_ownership_20230111` "3 conflicting values per cell" finding
from a data-quality-audit session, and asked that any remaining
uncertainty (here and elsewhere) be checked against the real Census/
data.gov source via the `CENSUS_API_KEY`/`DATA_GOV_API_KEY` in
`.env.local`, rather than guessed from the JSON alone.

### Business ownership: another false "conflict" — same root cause as Round 2's wages/business_revenue files

No external lookup needed for this one — internal evidence fully
resolved it. `geo_indicators_other.json`'s `nea_business_ownership_
20230111` carries a `firm_type01` field (values `0`/`1`/`2`) that
`geo_indicators_economics__full_coverage.json`'s `nea_economics_
business_ownership` copy lacks. Confirmed `firm_type01: '0'` (13.7189)
== `'1'` (0.5793, employer firms) + `'2'` (13.1395, nonemployer firms)
to 4 decimal places for the 2012/US/Black cell, and that pattern holds:
a full multiset comparison across all 313 distinct (year, race, geo)
cells found every one has the identical 3-value set in both files — 0
disagreements, 0 coverage gaps. Same "real dimension the app/scanner
never reads" pattern as Round 2's wages_median/wages_15_hr_min/
employment/business_revenue findings, not a data-accuracy conflict.
Excluded the full_coverage.json copy (now `nea_economics_business_
ownership` added to its `excludeIndicatorIds`); `geo_indicators_other.
json`'s copy, with the real dimension, stays canonical. The "is this
indicator even Nebraska-scoped" concern in the routed note is also
resolved by inspection: it has real rows at US, Nebraska, Omaha metro,
3 counties, and 2 cities — the `GEO_NAME:"United States"` row is a
national benchmark alongside the Nebraska-specific ones, the same
pattern most indicators in this app use, not a mistagging.

### Poverty by race: Census-verified — poverty_allrace.json is wrong for Asian American, full_coverage.json is right

This one DID need the external check, and changed a Round 2 decision.
Round 2 kept `geo_indicators_economics__poverty_allrace.json` as the
sole source for `nea_economics_poverty`'s 7 shared races (over
`full_coverage.json`), noting the two disagreed on 622 cells for small
Asian American/Pacific Islander/Mixed-Other samples without a way to
tell which was right. Queried `api.census.gov`'s ACS 5-Year detailed
table `B17001D` (poverty status, Asian alone) for Nebraska directly:

| Year | Census (B17001D, computed) | full_coverage.json | poverty_allrace.json |
|---|---|---|---|
| 2022 | 4,914 / 47,750 = **10.29%** | 10.19% | 21.21% (~2.1x too high) |
| 2010 | 3,426 / 28,806 = **11.89%** | 11.74% | 36.54% (~3.1x too high) |
| 2000 | *(no ACS table pre-2005; not checked)* | 8.35% | 28.78% (~3.4x, same ratio pattern) |

`full_coverage.json`'s Asian American values match the real ACS source
closely at both years checked; `poverty_allrace.json`'s are consistently
~2-3x too high. Checked White and Black at the same cells as a control —
both files agree with each other exactly (and, by the 2022/2010 Census
numbers' general plausibility, with reality) — so this is specific to
Asian American, not a general problem with either file. Pacific Islander
and Mixed-Other were NOT reclassified: Mixed-Other's two files are close
(14.53% vs 14.91%, a plausible small-sample gap, not a 2-3x error), and
Pacific Islander's population is tiny enough (n=1,265 statewide per
`B17001E`) that normal margin of error could explain the ~7-point gap
seen there without a Census check being conclusive either way.

**Fix**: `full_coverage.json`'s `excludeRow` for `nea_economics_poverty`
now also keeps Asian American (previously only Native American/People of
color); `poverty_allrace.json` gets a new `excludeRow` dropping its own
Asian American rows for this one id. Every other race, and `nea_
economics_school_poverty` (no comparable Census table exists for its
school-poverty-tier measures, so not touched — no verification was
possible, and this audit does not guess), are unaffected.

This is also a direct answer to "when unsure, check the real source": the
622-cell disagreement from Round 2 was NOT resolvable from the JSON
alone, and guessing (or averaging the two, or picking the file that "felt"
more dedicated) would have been wrong in a specific, checkable way — the
actual answer required exactly the external lookup the source-review
session suggested.

### Verification (round 4)

- `npx tsc --noEmit` — clean.
- `npx jest` — 7 suites / 19 tests, all pass.
- `CF_PAGES=1 npx next build` — succeeds.
- `npm run check-duplicates` — passes (591 clusters, within baselines).
- Directly verified the live (post-exclusion) row set shows `full_
  coverage.json`'s Asian American value (0.1019) for 2022/Nebraska and
  nothing from `poverty_allrace.json` for that cell; and that `full_
  coverage.json` now contributes 0 live rows for `nea_economics_
  business_ownership` while `geo_indicators_other.json` still has all
  939.

## Round 5 — full scale-jump triage: 6 more dedups, 4 canonical-slice picks (2026-12-19)

Asked to triage all 61 `scale-jump-scan.mjs` hits and, per request, fix
every one that's the already-known real-but-unread-dimension pattern
(not just diagnose it). Built `scripts/audits/triage-scale-jumps.mjs`
(committed): for each flagged id, finds every field beyond the 10 base
ones and checks whether including them in the key eliminates every
same-cell collision in the live data. Full output and reasoning per id
below; `housing_burden`/`housing_precarity`/all 10 `kidscount_*` ids were
already routed to pipeline-audit by the source-review session and are
not re-litigated here.

### 6 more cross-file duplicates found and fixed (same pattern as Working Poor/Business Ownership)

The triage surfaced a systemic version of the Working Poor bug: several
`geo_indicators_economics__full_coverage.json` ids are flattened
duplicates of a `geo_indicators_other.json` id with a *similar but not
identical* label (not caught by the earlier literal label-collision scan)
and, where the other.json copy has one, a real extra dimension this
file's copy lacks entirely. Each confirmed by a full multiset comparison
(every distinct (year, race, geo, measure) cell, 0 disagreements, 0
coverage gaps either direction) before fixing:

| full_coverage.json id (label) | geo_indicators_other.json id (label) | cells checked |
|---|---|---|
| `nea_economics_unemployment` ("Unemployment") | `nea_unemployment_20230110` ("Unemployment Rate") | 362 |
| `nea_economics_workforce` ("Workforce") | `nea_workforce_20220729` ("Workforce Age Distribution") | 112 |
| `nea_economics_disconnected_youth` ("Disconnected Youth") | `nea_disconnected_youth_20230120` ("Disconnected Youth Rate") | 308 |
| `nea_economics_job_and_gdp_growth` | `nea_job_and_gdp_growth_20230104` | 48 |
| `nea_economics_job_and_wage_growth` | `nea_job_and_wage_growth_20230316` | 36 |
| `nea_economics_future_ready_jobs` | `nea_future_ready_jobs_20230814` | 54 |

With these 6 (plus the already-fixed `working_poor`/`business_ownership`
and the `poverty`/`school_poverty`/`neighborhood_poverty` partial
exceptions), `full_coverage.json`'s original 14 ids are now **fully**
accounted for — every one is either a confirmed duplicate of a canonical
file, or (poverty's 3 ids) partially kept for races the canonical file
lacks. All 6 excluded via `full_coverage.json`'s `excludeIndicatorIds`.

### 4 canonical-slice picks (the "pick one slice" half of the request)

For 4 ids on `geo_indicators_other.json` that carry a real `pov_escat01`
(poverty-status band: 0/1/2) or `firm_type01` (firm type: 0/1/2)
dimension, confirmed code `0` means "all" (not one band) two ways before
picking it as the live value — not just because it looked first in the
file:
1. Its rate sits between the `1` and `2` rates as a plausible
   population-weighted blend every time, and for `nea_unemployment_
   20230110` the overall value (7.55% for Black/2022) also matches real
   BLS unemployment for that group/year.
2. Where a paired count measure exists, `0`'s count equals `1`'s + `2`'s
   exactly: `nea_car_access_20230113` 2022/Black: 2,554,206 ==
   1,830,986 + 723,220; `nea_business_ownership_20230111` 2012/US/Black:
   13.7189 == 0.5793 + 13.1395 (4 decimal places).

| id | dimension(s) pinned to "all" |
|---|---|
| `nea_business_ownership_20230111` | `firm_type01` = `0` |
| `nea_unemployment_20230110` | `pov_escat01` = `0` AND `ed_acs03` = `0` |
| `nea_disconnected_youth_20230120` | `pov_escat01` = `0` |
| `nea_car_access_20230113` | `pov_escat01` = `0` |

`nea_disconnected_youth_20230120`'s counts don't sum quite as exactly
(within ~13%, not exact) — noted in the code comment as the one id here
with residual uncertainty, picked because its rate is still plausible
and strictly better than the pre-fix arbitrary pick, not claimed as
fully proven like the other three.

Implemented as a new `excludeRow` on `geo_indicators_other.json`'s
`ALL_DATA_FILES` entry (its first). `RawRow`'s type gained `pov_escat01`/
`ed_acs03`/`firm_type01` as optional fields so the predicate type-checks.
Mirrored in `row-level-excludes.mjs` as usual.

### NOT fixed — no "all" slice exists in the data at all

Re-confirmed, not re-decided: `nea_wages_median_20221021`/`nea_wages_
15hr_20221122` (`agecat01` only has codes 3/4/5, never 0/all) and
`nea_employment_20220725` (`emp_meas01` only has 1-4, no 0, and unlike
`firm_type01` its categories don't cleanly sum to any one of themselves)
stay as Round 2 left them: deduped, not forced into a guessed slice.
`nea_workforce_20220729`/`nea_economics_workforce` has the same
`agecat01`-has-no-0 problem — deduped (above) but not slice-picked.

### Confirmed genuine pipeline/ETL defects (not a dedup/wiring issue) — new findings, flagged only

- **`nea_occupation_segregation_20220718`** (`geo_indicators_economics__
  occupational_segregation.json`) — already known from Round 2: up to 23
  values per cell, zero extra fields anywhere in the file. True data
  loss (an occupation/SOC-code breakdown never captured).
- **`nea_urban_heating_20250925` / `nea_toxic_flood_risk`**
  (`geo_indicators_environmental_health.json`, already excluded from
  `geo_indicators_other.json`'s wiring, so not live-duplicated — this is
  about the file that DOES render) — real multi-category fields
  (`UHI_Band`: 4 heat-island intensity bands; `ur20`: urban/rural/area
  code; `at_flood_risk`: 0/1/2) but none has an "all" code — `at_flood_
  risk`'s `0` specifically means "not at risk," so picking it would show
  the wrong population's value, not a total. No safe slice to pick.
- **`nea_economics_quarterly_earnings_qwi`** (`geo_city_data.json`) —
  exactly 2 rows per cell, identical on every field including source,
  differing only in value by a non-round ~10.2x (55,369.8 vs 5,411.75 for
  Bellevue/White/2024) — a genuine unexplained conflict, not a dimension
  issue (no extra field exists to split them).
- **`nea_demographics_disability_sped_2425`** (`geo_indicators_
  demographics_part1.json`) — a geocoding bug, not a dimension-collapse
  one: every school-district row shares the literal placeholder
  `geo_code_long: "0001"` regardless of which real district it is (e.g.
  "04 County, NE" and "06 County, NE" both show `"0001"`), so ~2,900
  cells collide purely because the district identity field was never
  populated. Needs the real district FIPS/NCES codes restored at the
  source.
- **`nea_test`** (`geo_indicators_other.json`) — contradicts the file's
  own prior-session comment ("104 genuine NE statewide rows ... no
  duplicate anywhere else"); it now has 738 rows and a genuine internal
  conflict (two values, e.g. 0.733 vs 0.0248, under the identical key,
  no distinguishing field). The "no duplicate" claim was checked against
  other files, not against itself — still true cross-file, false
  internally.
- **`nea_school_discipline_20250206`** ("Policing in Schools"),
  **`nea_chronic_absenteeism_20250806`**, **`nea_educational_attainment_
  20230217`** (all `geo_indicators_education.json`) — 14-37 values per
  cell, zero extra fields in the file. Clearly a dropped detailed-
  category breakdown each (discipline-incident type; absence-day
  bucket; education-attainment level), but with no field anywhere to
  recover which value is which.
- **`nea_broadband_access`** (`geo_indicators_civic.json`) — only 12
  rows total, but 2 values per cell (99.56 vs 0.04) with the same
  `measure: "internet_any"` and no distinguishing field — too small a
  file to be confident this is the same class of bug as the others above
  rather than a one-off data-entry error, but either way not fixable
  from the JSON alone.

All of the above are genuine ETL-level defects (not duplicate-files
problems) and are being left for pipeline-audit, consistent with how
`housing_burden`/`housing_precarity`/the `kidscount_*` family were
already routed.

### Verification (round 5)

- `npx tsc --noEmit` — clean (after adding `pov_escat01`/`ed_acs03`/
  `firm_type01` to `RawRow`'s type).
- `npx jest` — 7 suites / 19 tests, all pass.
- `npx next lint` — same pre-existing warnings only (2 unrelated files),
  nothing new.
- `CF_PAGES=1 npx next build` — succeeds.
- `npm run check-duplicates` — passes (591 clusters, within baselines).
- Directly verified the live (post-exclusion) row set: all 4 canonical-
  slice ids now show exactly 1 row per (year, race, geo, measure) cell
  (confirmed by rebuilding each one's cell-count map from the live rows
  and checking the max is 1, not >1); all 6 newly-excluded ids now
  contribute 0 live rows from `full_coverage.json`.

## Round 6 — cross-indicator data contamination in Social Services (2026-12-19)

Routed from source-review live-testing their new measure-variant
grouping: `geo_indicators_social_services_allrace.json`'s `SS002`
("Child Poverty Rate by Race") had rows under two measures, `"SS002"`
(the normal self-named placeholder every other row in this file uses)
and an unexplained `"phipov_acsglyt"`. Asked to root-cause whether the
two measures are the same value stored twice, or genuinely different
measures needing a real label.

**Neither — it's cross-indicator data contamination**, confirmed by
exact value match against the real source, not guessed. Checking the
whole file (not just SS002) for the same multi-measure shape found 4 of
its 5 wired ids affected, 25 rows total, all confined to Asian American/
Pacific Islander (small-sample races) at a handful of geos, each row
keeping the ORIGINAL measure code from whatever indicator it actually
leaked from -- the tell that exposed it:

| Contaminated id (its real label) | Leaked rows | Leaked measure | Confirmed source (exact value match) |
|---|---|---|---|
| `SS001` "Poverty Rate by Race" | 4 | `pPOV_100_ipums` | `geo_indicators_economics__full_coverage.json`'s `nea_economics_poverty`, Asian American |
| `SS002` "Child Poverty Rate by Race" | 8 | `phipov_acsglyt` | `geo_indicators_other.json`'s `nea_neighborhood_poverty_20230105` ("Neighborhood Poverty" -- a genuinely different concept: % of children in a high-poverty *neighborhood*, not the child poverty rate itself) |
| `SS003` "SNAP Participation Rate by Race" | 4 | `pPOV_100_ipums` | Same 4 rows as `SS001`, byte-for-byte |
| `SS005` "Housing Instability (Renter Share) by Race" | 5 | `race_p_hrnt` | `geo_indicators_housing.json`'s `nea_housing_precarity_20250606` ("Housing precarity" -- already flagged to pipeline-audit as its own unexplained issue) |
| `SS006` "Disability Rate by Race" | 4 | `pPOV_100_ipums` | Same 4 rows as `SS001`/`SS003` again |

The same 4 poverty-rate rows (1980 Nebraska 0.1743, 1980 Douglas 0.129,
2000 Lancaster 0.0828, 2022 Sarpy 0.0356) leaked into THREE unrelated
indicators (`SS001`, `SS003`, `SS006`) verbatim -- a SNAP-participation
or disability indicator showing a poverty-rate number under its own
label and domain tag is not a mislabeling question needing a real name
for an unfamiliar code, it's simply wrong data for that indicator.

**Not touched**: `SS006` also has 99 rows with no `measure` field at all
(a different schema entirely -- `geography_level`/`geography_id`/
`denominator` instead of `geo_type`/`GEO_NAME`/`geo_code_long`) --
confirmed these are real ACS 2019-2023 disability-rate-by-county data
(plausible 0-4% values, real denominators, zero overlap with `SS006`'s
own `"SS006"`-measure rows), just a schema variant, not contamination.
Left wired.

**Fix**: new `excludeRow` on `geo_indicators_social_services_allrace.
json`'s wiring entry, keyed by indicator_id -> its one contaminated
measure code, dropping exactly those 25 rows. Mirrored in `row-level-
excludes.mjs`.

### Verification (round 6)

- `npx tsc --noEmit` — clean.
- `npx jest` — 7 suites / 19 tests, all pass.
- `npx next lint` — same pre-existing warnings only, nothing new.
- `CF_PAGES=1 npx next build` — succeeds.
- `npm run check-duplicates` — passes (591 clusters, within baselines).
- Directly verified the live (post-exclusion) row set: all 5 ids now
  show only their own real measure (`SS006` also keeps its legitimate
  undefined-measure schema variant); 32,142 live rows where there were
  32,167 (exactly the 25 contaminated rows gone).
