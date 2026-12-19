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
