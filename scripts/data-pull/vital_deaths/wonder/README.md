# CDC WONDER (mortality) manual-export ingest -- topic-vital-deaths

**Why manual.** The CDC WONDER API answers *national* queries only (requests grouped or limited by state, county, urbanization or region are refused), and the WONDER terms of use
(accepted on the query page: no attempt to identify individuals, counts under 10 are suppressed, rates on fewer than 20 deaths are flagged Unreliable) apply to the web tool.
Automating the web form is not permitted, so state and county mortality by race, sex, age group and cause must be exported by a person from the web tool. This folder holds the
ingest script that turns such an export into staged rows; nothing here queries WONDER.

## What to export (each export is one .txt; WONDER 'Export' button on the results page, tab-delimited, keep 'Show Totals' off, 'Show Suppressed Values' and 'Show Zero Values' on)
Database: **Underlying Cause of Death, 2018-present, Single Race** and, for earlier years, **Underlying Cause of Death, 1999-2020** (database D76). Use the database list on wonder.cdc.gov/mortSQL.html.
Location: Nebraska (state FIPS 31). Group By is listed per file; Measures: Deaths, Population, Crude Rate, Age-adjusted Rate (with 95% CI and standard error). Age-adjusted rates use the
2000 U.S. standard population (WONDER default).

| file name suggestion | Group By (in order) | Cause filter | Gives |
|---|---|---|---|
| ucd_state_race_icd113.txt | State, Single Race 6 (or Race), Hispanic Origin, Year, ICD-10 113 Cause List | all 113 cause groups | leading causes of death by race, state, 2018-2024 |
| ucd_county_race_allcause.txt | County, Single Race 6, Hispanic Origin, Year (or pooled 2018-2024) | all causes | deaths and rates by county and race (pooled years where single years suppress) |
| ucd_state_sex_age_icd113.txt | State, Sex, Ten-Year Age Groups, ICD-10 113 Cause List | all | sex and age-group detail |
| ucd_county_allcause_pooled.txt | County, Year | all causes | county age-adjusted death rates, all races |
| ucd_state_race_drug_alcohol_induced.txt | State, Single Race 6, Hispanic Origin, Year, then 'Drug/Alcohol Induced Causes' (built-in WONDER group-by; NCHS definitions of alcohol-induced and drug-induced death) | all | alcohol-induced and drug-induced (overdose) deaths by race; deaths of despair = alcohol-induced + drug-induced + suicide (suicide from the ICD-10 113 file or 'Injury Intent and Mechanism') |
| ucd_state_race_injury_intent.txt | State, Single Race 6, Hispanic Origin, Year, 'Injury Intent and Mechanism' | all | firearm, motor vehicle, suicide, homicide deaths by race |
| ypll.txt | State/County, Race | all causes, 'Years of Potential Life Lost' is not a WONDER measure: use WISQARS (https://wisqars.cdc.gov) instead | not ingested here |

## Ingest
```
python -I scripts/data-pull/vital_deaths/wonder/ingest_wonder_export.py --export <file.txt> --level state|county --prefix <id prefix, e.g. ucd_icd113> --years-label 2018-2024 [--measure-label "..."]
```
The script reads the header row, treats lines up to the first blank line / 'Dataset:' footer as data, maps Race/Hispanic Origin to the site race groups (non-Hispanic single race + Hispanic any race;
'Asian or Pacific Islander' and unmapped groups are reported, not loaded), converts 'Suppressed' to a null row (reason low_n), keeps 'Unreliable' rates with quality_flag 'unreliable'
(deaths < 20), never writes 0 for a suppressed cell, and writes `public/data/geo_indicators_health_vital_deaths_wonder_<prefix>.json` plus metadata/manifest entries.
`python -I scripts/data-pull/vital_deaths/wonder/test_ingest.py` checks the parser on the fixtures (format reproduced from the WONDER documentation: no live data).

Status 2026-12-23: the exports above have NOT been run (they need a person at the WONDER web tool). Every measure that depends on them is listed 'needs manual export' in the coverage ledger.
