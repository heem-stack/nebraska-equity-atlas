# Nebraska Equity Atlas — Data Standard

Machine-checkable half: `scripts/data-quality/standard.mjs`. Gate: `npm run data:validate`. Every rule below is enforced by the validator unless marked *(doc only)*. Change a rule in both places.

## 1. Principles
1. **One fact, one row, one unit.** A natural key (below) appears once per file; one `(indicator_id, measure)` has exactly one unit and scale everywhere it appears (all files).
2. **Metadata is data.** Display units, decimals, direction, comparability and labels come from `public/data/indicator_registry.json`, never from guessing at a column name. Unknown id ⇒ validation error.
3. **Missing is not zero.** Unavailable = `null` or `suppressed: true`; never `0`, `-9`, `"*"` text in a numeric field.
4. **No guessing.** When a defect has no recoverable truth the rows are excluded and the reason recorded in `scripts/data-quality/fixes.json` + `CHANGELOG.md`. Replacements require an authoritative source (Census API, CDC, FBI CDE) cited in the rule's `evidence`.
5. **Reversible.** Data edits go through `apply-fixes.mjs` (originals saved, SHA-locked, `--revert`).

## 2. Row schema (all `public/data/**` row files)
A file is a JSON array of objects (a `{records|...}` wrapper is tolerated). Fields may use any one spelling per group:

| concept | accepted field names | rule |
|---|---|---|
| indicator | `indicator_id` (required), `indicator`/`indicator_label`/`label` (human label) | id charset `[A-Za-z0-9_.]`, registered in the registry |
| measure | `measure` | sub-metric within an indicator; part of the key |
| geography | `geo_type`/`geography_level` + `geo_code_long`/`geography_id`/`geo_id` | §4 |
| race | `raceth_label`/`race_label`/`race_group`/`race_code`/`raceth` | §3 |
| year | `year`/`vintage_year` | integer `YYYY` (1970-2100; ≥ current year only for projections) **or** a period tag `YYYY-YYYY`/`FYYYYY-YY` (parsed as its first year). Free text such as `2020 base`, `undefined`, `null` is invalid |
| value | `value` | JSON **number** or `null`. Numeric strings are tolerated (warn `STRING_NUMBERS`); non-numeric text is an error (`VALUE_TYPE`) |
| suppression | `suppressed` (bool), `suppression_reason` | `true` rows are never displayed or averaged |
| precision | `numerator`, `denominator`, `margin_of_error`/`moe` *(optional)* | enable §6 suppression |
| provenance | `source`/`source_file`, `vintage`, `table` *(doc only: new files must carry source+table+vintage+pulled_at in `scripts/data-pull/manifests/<domain>.json`)* | |
| extra dimensions | any other field (`sex`, `industry`, `grade_code`, `agecat01`, …) | **part of the natural key** |

**Natural key** = `indicator_id | measure | geo level:id | year | canonical race | all extra dimension fields`. Duplicate keys with different values are errors (`DUP_KEY_CONFLICT`); identical duplicates warn.

## 3. Race labels
Canonical groups (slug → label): `all` All · `white` White · `black` Black · `hispanic` Hispanic/Latino · `asian` Asian · `aian` AIAN · `nhpi` NHPI · `multiracial` Multiracial · `other` Other. `people_of_color` is a tolerated **aggregate**, never one of the nine.
* Mapping table: `scripts/data-quality/race-map.json`, generated from the three live app tables (`lib/data.ts` `RACE_LABEL_TO_GROUP`, `lib/canonical/race.ts`, `components/results-client.tsx`) by `build-race-map.mjs`; a jest test fails if they drift.
* **Race basis is a property of the SOURCE, recorded per indicator** (`race_basis` code + `race_basis_note` in the registry; classifier `scripts/data-quality/race-basis.mjs`, validator class `RACE_BASIS`). The nine canonical slugs are only labels; what each slug MEANS depends on the source table. When a file carries both an inclusive ("White alone") and a non-Hispanic variant for one key, the non-Hispanic row is kept.
  * `acs_iteration` (ACS B/C race-iteration tables, ACS subject tables by race): **White = White alone, not Hispanic or Latino** (iteration H); **Hispanic = any race** (iteration I); **Black, AIAN, Asian, NHPI, Other, Multiracial = race ALONE, ANY ethnicity** (iterations B-G) and therefore overlap Hispanic. Evidence: Census API concept labels for B25003A-I (`reports/race-basis-evidence.json`).
  * `nonhispanic_all`: every single-race group is non-Hispanic and Hispanic is any race (decennial PL/DHC, CDC BRFSS/WONDER/NCHS, County Health Rankings, KIDS COUNT, CRDC, EEO-1, IPEDS, BJS, PolicyLink/IPUMS, Stanford Open Policing).
  * `alone_any_origin`: race alone INCLUDING Hispanic persons; Hispanic is a separate, overlapping series (FBI/NIBRS arrests, HMDA applicants, LODES).
  * `mixed` (PEP, QWI, ABS, CPS: see the note), `not_applicable` (race `all` only, e.g. PLACES, EAC), `unverified` (source table not yet established: the owner must state it; the validator warns and pages say "basis being confirmed").
* **Rules that follow:** (1) never add two groups of an `acs_iteration` or `alone_any_origin` id: they overlap Hispanic (`all` is the total); (2) a disparity ratio against White non-Hispanic is valid, but where the comparison group has a different basis the page carries the caveat (captions: `lib/indicator-registry.ts` `RACE_BASIS_CAPTION`); (3) no page, label, glossary or FAQ text may say that all race groups are non-Hispanic: only "White (non-Hispanic)" as the reference, or the id's own caption; (4) a true non-Hispanic series is added only where a source publishes it without a large pull (ACS B03002 non-Hispanic race, DHC, PUMS state level), as a NEW id, never by relabelling.
* Unmapped label ⇒ `RACE_UNMAPPED`; no race info ⇒ `RACE_MISSING`. "Unknown / not reported / not recorded" is **not a race**: it is deliberately unmapped in `lib/data.ts` / `lib/canonical/race.ts` (validator pseudo-group `unreported`), never folded into Other; rows are kept and counted in `all`.
* Sex-split labels (`White - Female`) are not race labels: carry sex as a separate `sex` field or drop the split.

## 4. Geography
Level (`geo_type`): `us`, `state`, `cbsa`, `county`, `place`, `zcta`, `tract`, (`school`/`district` for school files). Raw codes `1/2/3/4/7` and legacy 17-char IPUMS composites are accepted on input and normalised by `normalizeGeoId` (single implementation mirrored in `scripts/data-quality/lib.mjs`, `lib/canonical/geography.ts`).
| level | id format | resolves against |
|---|---|---|
| state | `31` | constant |
| county | 5-digit FIPS `31xxx` | `geo_crosswalk.json` |
| place | 7-digit Census Place FIPS (`3128000`); legacy `city_<slug>` and `City:<Name>` tolerated | crosswalk place table (slug scheme) |
| zcta | 5-digit `68001–69367` | `geo_crosswalk.json` (gaps reported, not errors) |
| tract | 11-digit FIPS | crosswalk |
Unresolvable id ⇒ `ORPHAN_GEO`.

## 5. Units, scale, registry
Allowed units (`UNITS` in `standard.mjs`): `percent_0_100` (stored 0–100) · `proportion` (stored 0–1, legacy IPUMS `p*_ipums`) · `usd` · `rate_per_100k` · `rate` (`per` text, e.g. "per 1,000") · `count` (integer) · `percent_change` (signed, unbounded) · `index` · `zscore` · `quintile` · `percentile` · `ratio` · `years`.
**Convention:** shares/percentages are stored 0–100. `proportion` is allowed only where an indicator is 0–1 *throughout every file* and is declared so. Never mix inside one `(indicator_id, measure)`.
Registry entry (`indicator_registry.json`, built by `build-registry.mjs`, hand decisions in `registry-overrides.json`, `"reviewed": true` entries are never regenerated):
`label, domain, unit, decimals, kind(share|rate|count|amount|index|score|ratio|duration), direction(higher_better|lower_better|neutral), comparableAcrossRaces, definition, source, vintage, files[]`, optional `per`, `signed`, `hidden`, `minDenominator`, and `measures{measure: partial override}`. Open decisions live in `review[]`.
**Gap eligibility (measureType).** Every registry id carries `measureType` ∈ rate · share · median · mean · per_capita · total · count · index · ratio · composition · gap · descriptive and `comparableAcrossRaces`. `total` (dollar/firm totals, payroll, receipts), `count`, `index`, `ratio`, `composition` (a group's share of a total), `gap` and `descriptive` (population description with no worse end, e.g. housing stock, age or commute mix; providers declare direction `neutral`) are **never** ranked, never in the REI, never a rate ratio: `comparableAcrossRaces:false`. Dollar ids may be comparable only as median/mean/per-capita. `baseline`: `source_total` | `none` (no all-race row in the data: the display must not average group rates). Enforced for ALL ids by `data:validate` (class `GAP_ELIGIBILITY`, also on count-sized integer data under a comparable unit) and by jest.
Validator checks: value inside the unit's range (`UNIT_MISMATCH`), no mixed scales across years/files (`SCALE_MIX`), entry complete (`META_MISSING/INCOMPLETE`).

## 6. Statistics rules
* **Suppression.** Rate/share rows with `denominator < 100` (`STATS.MIN_DENOMINATOR`) or CV > 0.40 when an MOE ships are suppressed. Where no denominator ships, an exact 0 or 100 on a race-specific rate in a place/ZCTA/tract/school/district (or any race-specific county row) is treated as a small-cell artifact and flagged `suppressed:true` (`apply-fixes` rule F58) — values are kept, never displayed.
* **Zero percent with a wide MOE (F97, `ZERO_PCT_HIGH_MOE`).** A percent-type estimate (`percent_0_100`, or `proportion` with the MOE x 100) of exactly 0 whose published MOE exceeds `ZERO_PCT_MAX_MOE_PTS` = **9 percentage points** is suppressed with reason `high_moe`: CV is undefined at 0, and the ACS zero-count MOE (~9 people in 2017, ~10 in 2022, up to 15; measured from the Census API) over the `MIN_DENOMINATOR` universe of 100 is 9-15 points, so such a cell rests on a universe below 100. The value is kept, the row gets `suppressed: true` (fix rule F97, reversible). Zeros with MOE <= 9 points stay published (a real zero in a universe of 100-900 is information). Not applied to counts, rates per 100k, non-zero estimates or rows without an MOE. The constant lives in ONE place, `lib/data-standard-constants.json`, imported by `scripts/data-quality/standard.mjs` (`STATS.ZERO_PCT_MAX_MOE_PTS`, helper `zeroPctHighMoe`) and by the app. Validator class `ZERO_PCT_HIGH_MOE` is an error, so new files must arrive suppressed. A zero reference never yields a ratio (see Zero & missing below).
* **Disparity** (Rate Ratio, Rate Difference, PAR%) only between *comparable* measures (`comparableAcrossRaces: true`: percent/proportion/usd/rate/years). Never on counts, indices, z-scores, or two different measures. RR = rate_group / rate_reference; RD = rate_group − rate_reference (in the indicator's unit); PAR% = (RR − 1)/RR × 100 for RR > 1 (Levin, reference-group form). Direction-adjust with `direction` before ranking "worse".
* **Confidence interval** for RR: `exp(ln RR ± 1.96·SE)`, `SE = sqrt(1/a − 1/n₁ + 1/c − 1/n₂)` from counts when `numerator/denominator` ship; otherwise report no CI (do not assume SE).
* **Never average across incompatible measures** (different units, scales, or definitions); never average percentages without weights; state averages are stored values, not means of group values.
* **Zero & missing** are distinct: `0` is a real observed zero (allowed), `null/suppressed` is unknown. An RR with a zero reference is undefined (∞ sentinel at the edge), not 0.
* **Rounding** happens only at display, per `decimals` in the registry. Stored values keep source precision (≤ 6 decimals). Central tendency/spread in audits use median/MAD/IQR, not mean/SD.

## 7. Indicator ids
`snake_case` or dotted `namespace.metric`; a trailing `_YYYYMMDD` stamp is a pull date, not part of the metric. One question/definition per id (a file that mixes questions must split ids — see fix F30–F32). Aliases (same measure under two ids) are duplicates: keep one id, exclude the alias (`check-duplicates` gate).

## 8. Intake protocol for new files
1. Sender drops `public/data/<name>.json` + manifest entry in `scripts/data-pull/manifests/<domain>.json` and messages the data-integrity lead.
2. `node scripts/data-quality/validate.mjs --file public/data/<name>.json` (strict: zero errors allowed).
3. Violations are returned with exact rows; the sender fixes and resubmits. Registry entries for new `indicator_id`s are added (label, unit, direction, source) — `npm run data:registry` drafts them, a human closes `review[]`.
4. Only then is the file registered (`lib/data-registry.ts`, `ADDITIONAL_DATA_FILES`), `npm run data:validate` run, and the file listed in `data_manifest.json`.

## 9. Ownership and supersession
Producers own their files (`scripts/data-pull`, registered via `lib/data-registry.ts`, served as shards): the fix engine does not rewrite them by default, it only validates (`validate.mjs --file`); the one explicit exception is a rule that sets `includeRegistered: true` (F97, zero percent with MOE > 9 points, flag-only, reversible; applied 2026-12-21 with the coordinator's decision and wiring's go). `apply-fixes.mjs` rules with `file:'*'` apply to LEGACY files hard-wired in `components/results-client.tsx` only. When a new id supersedes an old one for the same measure, the old rows are removed (or excluded in wiring) after `check-supersession.mjs` proves agreement and that every old-only cell is an explicit suppressed row in the new id; two ids for one measure double-count in gaps and the REI.

## 10. Gates and commands
`npm run data:profile` (reports/profile.json + .md) · `data:registry` · `data:fix` (apply `fixes.json`; `--dry`, `--revert`) · `data:manifest` · `data:verify-census` · `data:validate` (also runs `check-duplicates`, the results-file-index freshness check and `verify-shards --quick`; fails when an error class exceeds `baseline.json`, which only ratchets down; `--strict` ignores the baseline). `bash scripts/data-quality/refresh.sh` runs the whole cycle. Jest: `__tests__/data-quality.test.ts`.

## 11. Reader-facing labels and number formats (single source)
**One writer, one source.** `scripts/data-quality/labels.mjs` (+ hand decisions in `label-overrides.json`) is run by `build-registry.mjs` on EVERY entry, last, so `label` in `public/data/indicator_registry.json` is always: sentence case (proper nouns/acronyms kept: Black, Hispanic, SNAP, ACS, EEO-1...), no ACS table codes (`B25003`), no snake_case/`per100k`/`200pct`, no vintage tag (the year column carries it), no "by race" suffix and no trailing "(%)" (the unit carries it). The provider's wording survives in `labelRaw` only when cleaning changed it.
Every entry also carries `unitLabel` (percent | percent change | dollars | count | rate per 100,000 | rate <per text> | ratio | index | years | z-score | quintile | percentile) and `decimals`.
**Consumption (all pages, downloads, SEO, exports must use these; none may keep its own title table):**
* `public/data/indicator_registry.json` (full) via `lib/indicator-registry.ts`: `registry.label(id, measure?)`, `registry.unitLabel(id, measure?)`, `registry.format(id, measure, value)`; unregistered ids get `humanizeIndicatorId()`, never the raw id.
* `public/data/indicator_labels.json` (compact `{id: {l: label, u: unitLabel, x: unit, d: decimals, m: measureType, c: comparable, p: per}}`, ~160 KB) for pages that do not load the full registry (downloads, sitemap, SEO, CSV headers).
**Number formats by unit** (`FORMAT_BY_UNIT` in `standard.mjs`; thousands separators always on; values are stored raw, rounding happens only at display): percent 1 decimal + `%` (0-2 allowed); dollars 0 decimals + `$`; count 0 decimals; rate per 100,000 1 decimal + `per 100k`; rate `<per text>`; ratio 2 decimals + `x`; index 1 decimal (0-3); z-score 2 + ` \u03c3`; quintile `Q#`; percentile `#th percentile`; years 1 decimal + `yrs`.
**Validator (strict, `npm run data:validate`):** `LABEL_RAW`, `LABEL_CASE`, `LABEL_UNIT` (label names a scale the unit lacks: "%" on a count, "per 100,000" on a percent), `UNITLABEL_MISSING`, `FORMAT_DECIMALS` fail the gate; `LABEL_DUP` (same label under 2+ ids) warns. Value range per unit (percent 0-100, no negative counts/rates, years 0-130) is the existing `UNIT_RANGE` error. Jest: `__tests__/data-quality.test.ts` (labels + formatter).

## 12. Independent coverage and accuracy evidence
**Coverage against the SOURCE denominator (not our files).** `scripts/data-quality/build-coverage-matrix.mjs` asks the Census API which Nebraska geographies (state, county, place, ZCTA, tract) publish a non-null, non-zero universe estimate for every race iteration (B25003A-I etc.) and year of each ACS table behind a registry id (`registry.source_table`, the id, or the provider definition), and counts which of those cells our served data carries. Every missing cell is classified: **policy small-n** (universe below the standard's 100: suppressed by section 6), **not published** (null/0 universe: excluded from the denominator) or **OPEN GAP** (source publishes it, we do not carry it; handed to the owning domain session). Outputs: `reports/coverage-matrix.json` (committed snapshot) and `COVERAGE_MATRIX.csv`. A gap is closed only by wiring the cells or by evidence that the source does not publish them; never by "pending".
**Gate class `COVERAGE_COMPLETE` (error, strict).** `validate.mjs` re-counts served non-null, non-suppressed cells per (id, level, race, year) while it profiles and fails when (a) served drops below the snapshot by even one cell (strict; no tolerance: a legitimate removal must be recorded in `coverage-allow.json` under `explained` as `{ "<race>|<year>": <cells> }` with the evidence that the old cells were wrong, duplicated or superseded), or (b) open gaps exceed the acknowledged allowance in `coverage-allow.json` (`{ "<id>|<level>": { maxOpen, owner, status, reason } }`). The allowance can only shrink: fixing a gap lowers `maxOpen` on the next matrix run; nobody raises it by hand.
**Suppression reasons** carried on suppressed rows (value null, `suppressed` true, `suppression_reason`): `small_denominator` / `low_n` (universe below 100), `zero_population`, `not_published` / `api_no_estimate` (source publishes nothing), `top_coded` / `bottom_coded` (median at the source's top/bottom code, e.g. home value 2,000,001, rent 99/1001/2001/3501), `race_not_tabulated`. A cell served as such an explicit row counts as accounted for in the coverage matrix (`explicitSuppressed`), never as OPEN; the matrix scope for ZCTA starts at 2015 (user scope).
**Accuracy sampling.** `scripts/data-quality/sample-check.mjs --n=100` (seeded, reproducible) samples served cells per domain and checks them against the live source: ACS universe (row denominator vs `<TABLE><race letter>_001E`: equal, or a sub-universe that never exceeds it) plus numerator/denominator arithmetic and bounds; FBI CDE arrest counts vs `/arrest/state/NE/all?type=totals`. Value-level ACS checks (poverty, unemployment, income by race) are in `verify-census.mjs`. Results: `reports/sample-check.json`. API keys come from `.env.local` and are never printed or stored.
**Duplicate ids.** `supersession-pair.mjs <oldId> <newId>` compares any two ids cell by cell (place rows keyed by Census place FIPS). An old id is retired only when the new one matches the live Census API (or the old-only cells are below the 100 floor / unpublished), as for `health_insurance.pct_uninsured_zcta` (F95) and `health.uninsured_rate` (F96).

**Place-code aliases (coverage matrix).** A Census place can change its FIPS code between ACS vintages. `build-coverage-matrix.mjs` keeps one table, `PLACE_FIPS_ALIAS`, applied to BOTH the expected side (API geography ids) and the served side (`place_fips` on rows), so a cell is matched whichever code a file carries. Current entry: Inland CDP, NE: `3124055` (ACS 2010 API code) is the same place as `3124005` (ACS 2015-2024, identical NAME; verified against api.census.gov 2010/2015/2020/2024 on 2026-12-20). Registered data files are not patched for this; the app resolves it through the geo crosswalk key (`city_inland`, 2010-2024 present in the shard). Add an alias only with the same API evidence.
**Staged files do not count.** The matrix counts a cell as served only when its file is registered with the app (`extractWiring()`); staged-but-unwired files are listed in the run log and ignored.
**`sample-suppressed.mjs`.** Independent check of explicit suppressed rows: recomputes each id's own universe and numerator from the Census variable labels and compares denominator, numerator and reason (`low_n` => 1-99, `zero_population` => 0) on a seeded sample; report in `reports/sample-suppressed.json`.

**Canonical domains, sources, twins (registry metadata).** One domain list lives in `scripts/data-quality/domain-rules.mjs`: `justice` is `criminal_justice`; ids whose file tag is `other`/`zcta`/`geographic` get a subject domain from id/label rules (an unmatched id keeps `other` and is visible in the registry); a hand decision in `registry-overrides.json` (`domain`) wins. The UI must read the domain from the registry, not from a file tag. `source` is required for every served id (`SOURCE_MISSING`, warn until the backfill is complete, then error): `source-rules.mjs` derives it only when the id, its files or its row-level `source` tokens name a known publisher/series; nothing is guessed, ids it cannot place are reported to their owners. Ids that carry the same numbers are found by `value-twins.mjs` (`VALUE_TWIN`, warn, runs inside `validate.mjs`); a twin whose cells are all in another id (checked with `supersession-pair.mjs`) gets `supersededBy: <id>` in `registry-overrides.json` (registry first; consumers skip superseded ids; the file is removed later by its owner). Label convention: no `(%)` and no `, ACS 1-year profile` (the unit label and a `(ACS 1-year)` source tag carry that).

## 13. Statistical-sanity gate (`scripts/data-quality/sanity.mjs`)

Fed row by row from `analyze.mjs`, judged by `validate.mjs`; fixtures for every check are in `__tests__/data-sanity.test.ts`. Strict means zero violations of the `error` classes.

| Class | Fails when |
|---|---|
| `SENTINEL_VALUE` | any value, MOE, numerator or denominator is a Census sentinel (-666666666, -555555555, -333333333, -222222222, -999999999 ...) or <= -1e8, as a number or a numeric string |
| `VALUE_RANGE` | a value is outside its unit's range (percent 0-100, proportion 0-1, rate per N 0-N, years 0-130, no negatives unless `signed`; a signed share has only a floor) or an MOE is negative / not finite |
| `NUM_EXCEEDS_DEN` | a share's numerator is larger than its denominator |
| `DERIVED_MISMATCH` | value != scale x numerator / denominator beyond rounding (age-adjusted and `derivation` rows exempt) |
| `VINTAGE_MISMATCH` | a 'YYYY-YYYY' period label's end year is not the row's year |
| `SUBGROUP_EXCEEDS_ALL` | a race-subgroup count is larger than the all-race count of the same geography / year / measure (count and total ids only) |
| `PARTITION_SUM` | registry `compositionOf: population` shares of mutually exclusive groups do not sum to ~100 (nonhispanic_all) or break the two definitional bounds (acs_iteration / alone_any_origin: Hispanic overlaps, so overlapping groups are never summed) |
| `ADDITIVITY` | a statewide count differs from the sum of its 93 counties beyond max(2%, 2 x quadrature MOE, 5) (an incomplete county set may only be <= the state) |
| `WEIGHTED_AGGREGATE` | a statewide rate differs from the denominator-weighted aggregate of all 93 counties |
| `YEAR_GAP` | an annual series (>= 3 years, median step 1) has a missing interior year that `sanity-allow.json` does not explain |
| `COUNT_NOT_INTEGER` | a registry `count` id whose served values are mostly fractions (a rate, score or average mis-typed as a headcount) |
| `OUTLIER_REVIEW` (warn) | robust modified-z (>= 8) and Tukey 3 x IQR outliers per (indicator, measure, level, year, race): listed in `reports/sanity-review.json`, never deleted automatically |

`sanity-allow.json` holds the only exceptions, each with its source-level reason and evidence; a reason starting `UNVERIFIED` is surfaced in the review file and does not claim the source explains the gap. Traceability: every served indicator id must be in the registry (`META_MISSING`) with a `source` (`SOURCE_MISSING`), and shards are re-derived from their sources (`verify-shards`).
