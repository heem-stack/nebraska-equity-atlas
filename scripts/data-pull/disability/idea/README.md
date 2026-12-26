# IDEA Section 618 (Part B and Part C) - Nebraska, state level

Staged by the topic-disability-dd session. Nothing here is committed or integrated; `stat-datawriter` registers, shards and gates.

## Source
U.S. Department of Education, Office of Special Education Programs (OSEP), **IDEA Section 618 Data Products - State Level Data Files**, published on the Department's Open Data Platform (`data.ed.gov`) and listed in the catalog.data.gov search JSON (no key, no login).

* Discovery: `https://catalog.data.gov/search?q=IDEA+Section+618&per_page=100` (JSON; pages via `after`). Each dataset lists `downloadURL`s of the form `https://data.ed.gov/dataset/<id>/resource/<id>/download/<file>.csv`.
* Licence / terms: every state-level dataset in the catalog carries `license = http://www.opendefinition.org/licenses/cc-zero` (CC0 1.0, public-domain dedication). No registration, data-use agreement or API key. `robots.txt` on data.ed.gov is an S3 AccessDenied stub (no rules); ed.gov / sites.ed.gov / www2.ed.gov answer automated clients with a 403/WAF page - those hosts are not used. Denominators: Census Bureau Population Estimates (public domain), `www2.census.gov` static files.
* Files used (cached raw in `scripts/data-pull/.cache/disability/raw/idea_<file>`, key-free copies in `C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd\idea\`):
  * Part B child count: `bchildcount2005..2011.csv` (category x age x race; 5-category race through 2009-10) and `bchildcountandedenvironments2012..2024-25.csv` (SEA file: environment x category x age x race; 2012-2024 fall counts).
  * Part C: `cchildcount2005..2011.csv`, `csettings2009..2011.csv`, `cchildcountandsettings2012..2024-25.csv`.
  * Part B exiting `bexiting2005-06..2023-24`, discipline `bdiscipline2006-07..2023-24`; Part C exiting `cexiting2010-11..2023-24`.
  * Cached but not staged (no race dimension or no usable site geography): personnel, assessment, dispute resolution (B and C), maintenance-of-effort/CEIS (district), and the local-level (LEA) child-count / environment / exiting files. See the ledger.
  * Denominators: Census PEP `SC-EST2020-ALLDATA6.csv` (2010-2019) and `sc-est2024-alldata6.csv` (2020-2024): Nebraska, single year of age, Hispanic origin x race (July 1 estimates).
* Vintage: files extracted by OSEP between 2010 and 2025 (the 2024-25 child count extraction date is 2025-07-30). Fall 2005 through fall 2024 child counts.

## Race basis (`race_basis = nonhispanic_all`)
IDEA 618 race/ethnicity categories are mutually exclusive: **Hispanic/Latino of any race**, plus the non-Hispanic groups American Indian or Alaska Native, Asian, Black or African American, Native Hawaiian or Other Pacific Islander, White and Two or more races. This is checked in the data: in every year 2010-2024 the seven race counts sum exactly to the all-race total (350 band x category cells tested, 0 failures; verify_result.json). Slugs: hispanic, aian, asian, black, nhpi, white, multiracial; `all` = the published all-race total (never a sum computed here).
Through school year 2009-10 the source used five categories (Asian and Pacific Islander as ONE group, no Two or more races): `aian`, `black`, `hispanic`, `white` are staged for those years, Asian/Pacific Islander is not (no slug), `multiracial` was not collected. The 2008-09/2009-10 files carry an empty 7-category block for Nebraska; the 5-category block is used there.

## Transform (build_idea.py, extract_idea.py, pep_pop.py)
* `year` = end year of the school year (file year Y -> school year Y-(Y+1) -> `year = Y+1`); `period` carries the school-year text. The CSVs do not state the count date; OSEP's convention is a date in the fall (Oct-Dec) of the first calendar year; `period` says "count taken in fall Y".
* Part B child count (ages 3-21) = early childhood band (ages 3-5; from 2020-21 only 5-year-olds not in kindergarten) + school-age band (ages 6-21; from 2020-21 age 5 in kindergarten through 21). The two bands partition ages 3-21 in every year, so the sum is the 3-21 count; if either band cell is suppressed the sum is not computed (row suppressed).
* `category_share.*` = category count / all-disabilities count of the same race group (same year), x 100; numerator and denominator carried.
* `served_rate.*` = count / PEP resident population of the same group (ages 3-21; Part C ages 0-2; July 1 of the fall-count year) x 100. Not computed before 2010 (no exact single-year-of-age by Hispanic origin and race estimate). Count and population come from different collections: the rate is an approximate prevalence (OSEP's own published Part C population denominators differ from these PEP sums by -0.5% to +1.3% (vintage differences), see verify_result.json `part_c_population`).
* Environment shares = environment count / band total (all disabilities by race; by disability category for the all-race group only, because the source publishes race x environment only for all disabilities).
* Exiting: share of students exiting special education (denominator = published "Total exiting special education", 2008-09+) and OSEP leaver basis (denominator "Total exiting school", 2005-06+) for graduation and dropout. Not the federal adjusted-cohort graduation rate.
* Discipline: children suspended/expelled (out of school / in school, > 10 days / <= 10 days) by race; rate = count / same-year Part B child count (ages 3-21) x 100.
* Part C exiting: count of children exiting Part C who were eligible for Part B ("Part B eligible" in 2010-11, "Part B eligible, exiting Part C" after).

## Suppression and withheld cells
Source flags: `x` small cell, `*` data quality, `-` not available. Each becomes a row with `value: null`, `suppressed: true`, `suppression_reason`, `source_flag`; a derived row is suppressed when its numerator or denominator is. Zeros published by the source are real zeros (value 0). Rows also carry `quality_flag` = `denominator_below_100` and/or `numerator_below_20` when the (published) counts are small, so the reliability layer can classify them (rule 8c).
Withheld by this pipeline (reasons in the rows and ledger): Part C 2012-13 White and Two-or-more (source column labels interchanged), Part B discipline 2006-07 (all cells 0), Part B 2016-17 early childhood (flagged `*`, so the 3-21 totals are suppressed).

## Not published by IDEA 618 (evidence in the ledger)
County, place, ZIP and tract geography (state totals only); race detail by single year of age; race x category x environment cross-tab; Asian and Native Hawaiian/Pacific Islander separately before 2010-11; any 2024-25 exiting/discipline/personnel/assessment file (not yet in the catalog).

## Files written
`public/data/geo_indicators_disability_idea_{partb_count,partb_env,partc,partb_exit,partb_discipline,partc_exit}.json`; manifests `scripts/data-pull/manifests/disability_idea.json`, `disability_idea_indicator_metadata.json`; ledger partial `scripts/data-pull/.cache/disability/ledger/idea.csv`; fixture `__tests__/fixtures/disability-idea-sample.json`.

## Re-run
```
python -I scripts/data-pull/disability/idea/fetch_idea.py        # catalog JSON + CSVs (cached; <= 4 requests/s)
python -I scripts/data-pull/disability/idea/build_idea.py        # extract + derive + write staged files and manifests
python -I scripts/data-pull/disability/idea/build_idea_ledger.py # ledger partial
python -I scripts/data-pull/disability/idea/build_fixture.py     # jest fixture
python -I scripts/data-pull/disability/idea/fetch_static.py && python -I scripts/data-pull/disability/idea/static_ne_cache.py   # verification inputs (slow, once)
python -I scripts/data-pull/disability/idea/verify_idea.py       # independent verification -> verify_result.json
node scripts/data-pull/disability/idea/intake_checks.mjs         # derived-value / range / duplicate checks
node scripts/data-pull/wiring/lint-new-file.mjs geo_indicators_disability_idea_<name>.json
node scripts/data-quality/validate.mjs --file public/data/geo_indicators_disability_idea_<name>.json
```
`META_MISSING` from the validator is expected until stat-datawriter registers the ids.
