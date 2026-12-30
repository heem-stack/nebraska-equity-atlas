# source-verify: re-check what the site serves against the ORIGIN

`data:validate`, `check-duplicates`, `verify-shards`, `shard-budget` and `page-coverage` prove the served files are internally consistent. They do not
re-derive a served value from the system it came from. This stage does, for every series whose origin is obtainable through an API, and it MEASURES how
much of the site that covers: `verified cells / total served cells`, per series, per source system, per domain and overall. Never a claim.

Read-only. It never writes `public/data`, never applies a fix, never edits `fixes.json`. A mismatch produces a report row and a suggested fix rule only.

## Run
```powershell
npm run data:verify-source:check                              # gate: cache-only (no network, no key), compares with baseline.json, exit 1 on regression
npm run data:verify-source:check -- --strict                  # also fails on any mismatch without an owner + reason in known-mismatches.json
npm run data:verify-source -- --tier=A --report               # online refresh (state + county), read-through cache, writes reports/
npm run data:verify-source -- --tier=B --report               # place + ZIP (ZCTA) + tract (heavy: run under the machine lock, see with-lock.sh)
npm run data:verify-source -- --report --write-baseline       # after a REVIEWED full run: store it as the new baseline
node scripts/audits/source-verify/build-manifest.mjs          # regenerate manifest/source-manifest.json (needs python for the HSI specs)
node scripts/audits/source-verify/inventory-served.mjs        # the served-cell inventory alone (also cached automatically per shard-tree signature)
```
Flags: `--offline` (cache only), `--levels=state,county,place,zcta,tract`, `--years=2010,2024`, `--series=id,id`, `--backend=acs,censusds` (default: all 31 backends of `lib/backend-registry.mjs`), `--out=<dir>`.
Heavy parts (tract / ZIP extraction, the inventory rescan) should hold the machine lock: `bash scripts/audits/source-verify/with-lock.sh "<step>" node ...`.

## Status of every cell
| status | meaning | counts as verified |
| --- | --- | --- |
| MATCH | served equals a value the origin publishes directly, exactly or within half a unit of the served precision | yes |
| TRANSFORM_EXPLAINED | served equals a documented transform of published cells: share = 100 x num / den, ratio, sum of lines, all-race = sum of race tables, unit x1000, % change | yes |
| MISMATCH | unexplained difference, sentinel served as a number, a value with no origin estimate, or an origin value dropped without a suppression flag | no (fails the gate when new) |
| SUPPRESSED_BY_POLICY | origin has a value, the served cell is intentionally hidden (null + suppression flag / reason: low_n, high_moe, ...). Counted apart; `rule_not_reproduced_on_origin` is listed | no |
| NULL_CONFIRMED | served null and origin has no value either | no |
| UNVERIFIABLE | no origin rule reaches the cell; the reason is one of `lib/compare.mjs` UNVERIFIABLE_REASONS | no |

Rounding tolerance: half a unit of the last decimal, where the decimals are the larger of the registry's declared `decimals` and the decimals the value is written with.
MOE/SE is compared too where served (`moeChecked` / `moeOff`), separately from the cell status (derived margins follow the ACS Handbook rules in `lib/arith.mjs`).

## Accuracy and reliability thresholds (97% each)
Every series must be at least 97% accurate and at least 97% reliable; `--check` fails otherwise unless the series has a reviewed entry in `exceptions.json`.
* **Accuracy** = verified cells (MATCH + TRANSFORM_EXPLAINED) / cells that could be compared with the origin (verified + MISMATCH). Always reported with two companions: `accuracy_strict` = verified / (compared + UNVERIFIABLE) (every unverifiable cell counted as not verified) and `verified_share` = verified / all served cells. A series with nothing comparable has no accuracy (null), it is never counted as passing silently.
* **Reliability** = published cells (a number, not suppressed) that are not unreliable / all published cells. Unreliable, in priority order: CV above 0.40 (the site already withholds it at display: `guard_hidden`), flagged Unreliable by the source (`chr_unreliable_flag`, `unreliable`), `classifyReliability` status unreliable (CV band, events under 20, zero estimates), declared precision missing on the row, or a small-count / small-denominator quality flag (`reliability-scan.mjs` SMALL_COUNT_TOKENS). Companions: `reliability_displayed` (guard-hidden cells left out: what a visitor sees) and `reliability_strict` (cells with no reported reliability also count as not reliable). The classifier is the site's own `lib/reliability.ts` (bundled with esbuild at run time, read-only); `reliability-scan.mjs` is the pass that applies it to every published cell and records the cause per series.
* **Remedies** on every NEEDS UPDATE row: (a) fixable by updating = precision missing on the row (pull it from the origin; note that ACS controlled estimates publish no margin at all, which is a registry re-declaration, not a pull); (b) not fixable by updating = small populations or counts (flag, suppress, or a pooled multi-year estimate from the origin, never an invented number); (c) an accuracy mismatch = a data fix at the generator. Each row carries a proposed owner (a suggestion).
* **Exceptions**: `exceptions.json` entries need `series` or `series_prefix`, `metric` (accuracy, reliability, both), `reason` (10+ characters), `owner`, `date` (YYYY-MM-DD); optional `expires` (an expired entry fails the gate) and `floor` (the metric must not fall below it). Applied exceptions are printed on every run and written to `needs-update.json`; stale ones (series now above the threshold) are warned. `reports/exceptions-proposed.json` is a generated, inactive proposal to review.
* Outputs: `quality-series.csv` (every series), `needs-update.csv|json`, `quality-summary.json`, `exceptions-proposed.json`; `node summarize.mjs <dir> --needs-update` renders the full NEEDS UPDATE table. `--no-reliability` skips the reliability pass.

## Design
1. **Source manifest** (`manifest/source-manifest.json`, generated, committed): one entry per registry series with the origin API, tables, race mode, numerator /
   denominator lines, vintage rule, transform and generator. ACS entries are GENERATED from the pull generators' own declarations (`_shared-hde/catalog.mjs`,
   `health_social_infra/specs.py`, the civic and economics specs, `demographics/specs/acs_specs.mjs` through `lib/adapters.mjs`, `census-verify/config/*.json`).
   `manifest/hand-origins.json` holds the few HAND-WRITTEN specs (Census non-ACS datasets), each with a note citing the pull script. `manifest/origin-rules.json`
   classifies everything else by registry source string (API-obtainable but no backend yet = `backend_pending`; bulk file / no API / blocked / derived = the honest reason).
2. **Tier A** (state + county, every served vintage) and **tier B** (place, ZCTA, tract) are both EXHAUSTIVE for ACS: one `group()` call per table, vintage and level covers every
   geography. No sampling is used anywhere in this release. If a future backend cannot be exhaustive it must label its cells `sampled` with the sample size and coverage percent.
3. **Cache** `C:\Users\meeha\gate-scratch\source-cache\verify\<source>\<vintage>\<sha256 of the credential-free request>.json` (fetched_at, vintage, http status, body). Earlier
   harness caches (census-api, stat-census, demographics) are read through and hard-linked in. Credentials are read in-process BY NAME, appended to the outgoing request only,
   and never reach a key, record, file name, log or report (`lib/redact.mjs`). 403 / Access Denied is recorded as blocked and never retried with another User-Agent.
4. **Gate**: `--check` compares with `baseline.json` (per-series verified and mismatch counts). It fails on a new or growing mismatch, any verified-coverage regression, a
   growing unclassified row count, or a double-counted cell. Offline reproduces the online result from the cache; a cache miss becomes UNVERIFIABLE `cache_miss_offline` (a coverage regression).
5. **Accounting**: every served row is in exactly one bucket (`report.overall.accounting_gap` must be 0): verified, mismatch, suppressed, null-confirmed or unverifiable with a reason.

## Breadcrumb contract (recipe per series, provenance per pull)
Every served series needs a recipe (how it is obtained and re-derived) or a declared exemption (`no_api`, `bulk_file_only`, `modeled_derived`, `source_not_published`); pull scripts leave one provenance line per origin response (`scripts/data-pull/_shared/provenance.mjs`, Python twin `provenance.py`). `npm run data:verify-source:recipes` and `data:verify-source:check` fail on a NEW series without either; the known gaps in `recipe-baseline.json` may only shrink (`-- --tighten`). Field table, template, checklist and the raw-response retention proposal: `CONTRACT.md`.

## ACS recipe adapters (`lib/recipes/`)
Each adapter READS a pull generator's own declaration and emits census-verify specs, so the manifest is generated, never typed twice: `disability.mjs` (`disability/acs_specs.py`), `workforce.mjs` (`workforce_jobs/acs/specs.py`, label-path selectors with an exact line count), `hi.mjs` (`medicaid/pull_acs_hi.py` and `pull_acs_ext.py`), `births.mjs` (`vital_births/pull_acs_births.py`), `education.mjs` (`education/census/acs/catalog.mjs`), `econdev.mjs` (`econ_dev/place/06_build_acs_broadband_gaps.py`), `civic.mjs` (`justice/05_census_acs_civic.py`). Generators whose selectors are Python functions (health insurance, births) run through `py_worker.py`: the generator's own predicates are evaluated against each vintage's labels and the lines they pick are stored per vintage (`linesByYear`) in the manifest, so `--check` needs no Python. Engine support in `lib/backends/acs.mjs`: `{ path, n }` selectors, `denFrom` (denominator read from another table), `linesByYear`, vintage-windowed specs of one series, `minDen`. An id already declared by an older source (census-verify config, hde catalog, demographics specs) keeps the older spec for the same table and vintage window.

## Add a series or a source
* New ACS series: add a spec to `census-verify/config/<topic>.json` (table-driven, no code) or declare it in the generator; rerun `build-manifest.mjs`, then `--tier=A --report`.
* New non-ACS Census dataset: add a family to `lib/backends/censusds.mjs` and entries to `manifest/hand-origins.json`.
* New source (BEA, BLS, CDC, ...): add `lib/backends/<name>.mjs` exporting `verifyLevelYear`, a rule or hand entry that sets `origin.backend`, a branch in `run.mjs`. Reuse `cachedGet`.

## Wave 2A API backends (`lib/backends/{cdc,cms,fbi,business-ext}.mjs`, dispatcher `wave2a.mjs`)
CDC Socrata (PLACES and 500 Cities, Heart Disease Atlas, EPHT modeled air, MIOV), CMS data-api (Medicare enrollment and geographic variation, marketplace, Medicaid opioid prescribing), FBI Crime Data Explorer (state arrests by race and offense) and the Economic Census / BDS by firm age, size and sector (`business-ext.mjs`, reached through `--backend=business`). `--backend=cdc,cms,fbi` selects them; they are not in the default list. One shared extract (`lib/served-ex.mjs`, scratch `extract-ex/2a-all`, built once under the heavy lock), one generic runner (`runFamilies` in `cdc-core.mjs`): per family a request plan, an origin index built from the live rows with the generator's own rules, and a served-row lookup. SODA and data.cms.gov are keyless (CMS: one request per 15 s, its documented crawl delay); the api.data.gov key is sent as the `X-Api-Key` header only. HTTP 403 and 429 stop the host for the run and are never retried (429 is not cached). `wave2a-detail.json` (next to the report) lists, per family, the origin cells with no served row, the origin cells withheld by the origin, and the origin intervals the site does not serve. Report: `fix-reports/wave2a-cdc-cms-fbi.md`.

## Files
`run.mjs` CLI · `lib/compare.mjs` pure comparison and statuses · `lib/quality.mjs` accuracy / reliability metrics, thresholds, exceptions (pure) · `reliability-scan.mjs` reliability pass · `lib/arith.mjs` ACS arithmetic · `lib/cache.mjs` cache and HTTP · `lib/redact.mjs` credentials ·
`lib/recorder.mjs` tallies · `lib/report.mjs` roll-ups and CSV · `lib/baseline.mjs` gate logic · `lib/manifest.mjs`, `lib/adapters.mjs` manifest builders ·
`lib/served.mjs` served inventory and extract · `lib/backends/*.mjs` · `manifest/*` · `baseline.json` · `known-mismatches.json` · `reports/` (generated, git-ignored).
Tests: `__tests__/source-verify-compare.test.ts` (fixtures only, loopback server for the cache test).
