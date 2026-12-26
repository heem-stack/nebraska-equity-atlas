# Cancer topic pull (session topic-cancer)

Output (all staged, none registered yet: stat-datawriter integrates): `public/data/geo_indicators_cancer_uscs_{incidence,mortality,stage}.json`
(published cells), `..._{incidence,mortality,stage}_suppressed.json` (source-suppressed rate cells, value null + reason),
`geo_indicators_cancer_places_{county,place,tract,zcta}_2018_2021.json`; metadata `manifests/cancer_indicator_metadata.json`,
`cancer_stage_indicator_metadata.json`, `cancer_places_indicator_metadata.json`; provenance `manifests/cancer*.json`.

| Script | What | Source / endpoint | Vintage | Re-run |
|---|---|---|---|---|
| `fetch_uscs.py` | caches every USCS payload (key-free, gzip, outside the repo: `C:\Users\meeha\gate-scratch\stat-verify\topic-cancer\cache`) | `https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/<payload>` | Dec 2026 release: incidence to 2023, deaths to 2024 | `python -I scripts/data-pull/cancer/fetch_uscs.py` |
| `build_uscs.py` | incidence + mortality by 26 sites, race, sex; state annual 1999-2023/2024; state + 93 counties, latest year and 5-year pool (2019-2023 incidence, 2020-2024 deaths); breast subtypes (state, pooled) | `Explore_{Inci,Mort}_By_GeoID_28_CancerSiteID_<s>`, `TrendsMapData_{Inci,Mort}_byCancerSiteID_<s>` | as above | `python -I scripts/data-pull/cancer/build_uscs.py` |
| `build_stage.py` | stage at diagnosis (state): percent localized / regional / distant / unstaged, derived late-stage share (regional + distant of staged) | `Stage_byState_Data_byCancerSiteID_<s>` | 2019-2023 (INFERRED, see below) | `python -I scripts/data-pull/cancer/build_stage.py` |
| `pull_places_cancer.py` | PLACES 2020-2023 releases: cervical screening, mammography, cancer prevalence (excl. skin), FOBT/sigmoid/colonoscopy 50-75, county/place/tract/ZCTA, data years 2018-2021 | data.cdc.gov Socrata (no key) | 2018-2021 | `python -I scripts/data-pull/cancer/pull_places_cancer.py` |
| `ingest_scp_export.py` | reads a CSV a person exported by hand from State Cancer Profiles (the site is NOT fetched: robots.txt disallows /incidencerates/ and /deathrates/) | manual export | n/a | see its docstring |
| `verify_uscs.py`, `verify_stage.py`, `verify_places.py` | independent re-pulls (different code path) and consistency checks | live APIs | - | `python -I scripts/data-pull/cancer/verify_*.py` |
| `build_ledger.py` | coverage ledgers (fix-reports) | staged files | - | `python -I scripts/data-pull/cancer/build_ledger.py` |
| `test_cancer_pull.py` | fixture unit tests (no network) | - | - | `python -I scripts/data-pull/cancer/test_cancer_pull.py` |

## Transform and units
Rates are age-adjusted to the 2000 US standard population per 100,000 persons with 95% confidence limits (`ci_low`, `ci_high`), event counts (`numerator`)
and population (`denominator`) carried on every row. Counts are separate `*_count_5yr` ids. Sex: ids `_male` / `_female` for non-sex-specific sites; sex-specific
sites (female breast, cervix, uterine corpus, ovary; prostate, testis) carry only their sex under the base id. Pooled 5-year series are separate ids (`*_5yr`) per
the reliability standard; single-year ids carry the state annual trend and the latest year for counties.

## Suppression
USCS payload code 540 = published; 541 = suppressed (<16 cases; rate, limits, count are -1); 542 = rate present but count withheld (-3). Every code above 540 is
suppressed here, exactly as the CDC tool does: value null, `suppression_reason` (`low_n` / `count_withheld_small_n`), `suppression_flag` keeps the source code.
No cell is ever 0, imputed, or pooled across years/areas. Suppressed rows of counts are not staged (implied by the suppressed rate cell).

## Race basis
Single-race groups are non-Hispanic; Hispanic is any race (`race_basis: nonhispanic_all`). Incidence "Asian" is Asian and Pacific Islander COMBINED (`race_note` on
each row); mortality publishes Asian and Native Hawaiian/Pacific Islander separately. Groups are never summed.

## Stage-at-diagnosis period (source-confirmed 2019-2023)
The stage payload carries no year, but the CDC Data Visualizations tool titles the chart "Stage Distribution (%) of New Cancer Cases, 2019-2023"
(gis.cdc.gov/Cancer/USCS, Explore > Stage at Diagnosis, read 2026-12-24 in Chrome; the technical notes index gives diagnoses 1999-2023 for this release).
Rows carry `year: 2019-2023` and `year_basis: source_chart_title`. The earlier count reconciliation (female breast 99.2, prostate 99.0, lung 96.3,
colorectal 97.7 percent of the 2019-2023 incidence counts; shifted windows fail) agrees with it.

## Terms
USCS is a CDC publication of NPCR + SEER registry data (US Government work). The USCS "Data Visualizations" tool loads these exact JSON payloads in the
browser; gis.cdc.gov/robots.txt allows all agents; no login or key. The endpoint is undocumented (not a published API contract): it can change without
notice, hence the cached raw payloads and the verify scripts. Cite as: CDC U.S. Cancer Statistics Data Visualizations (NPCR and SEER registries), using the release label shown on gis.cdc.gov/Cancer/USCS (the label was not captured in the payload). The CDC USCS terms page and WONDER API page were not retrievable (403).
PLACES: public data.cdc.gov datasets. Rate limit used: at most 4 requests per second, retry with backoff.
