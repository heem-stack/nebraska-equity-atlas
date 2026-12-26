# providers_ems: licensed providers, facilities, shortage areas and EMS (supply and access measures)

Owner: session `topic-providers-ems`. Output (staged only, written by `build_all.py` and nothing else): `public/data/geo_indicators_providers_ems_*.json` (9 files),
`scripts/data-pull/manifests/providers_ems.json`, `providers_ems_indicator_metadata.json`. `stat-datawriter` integrates (registry, shards, catalog).

**What these are.** No open source publishes the race of a provider. Every series here is a SUPPLY or ACCESS measure of where providers practise, never a
race-specific rate. The only rows with a race other than `all` are DERIVED exposure measures (share of each group's residents who live in a wholly designated
shortage-area county; population-weighted straight-line distance to the nearest hospital / primary-care site / ambulance organisation and share beyond 10 and 30
miles), built from ACS 5-year race populations; their definitions say DERIVED.

## Sources (all open, no key except the Census key used in-process for ACS denominators and CBP)
| Script | Source | Notes |
|---|---|---|
| `extract_nppes.py` | CMS NPPES monthly dissemination file V2 (download.cms.gov/nppes), December 2026 | Nebraska practice-location rows only; no individual names kept |
| `pull_hrsa.py` | HRSA Data Warehouse downloads (data.hrsa.gov/DataDownload/DD_Files): HPSA PC/DH/MH, MUA/P, health center sites | national CSV, Nebraska rows kept |
| `pull_cms.py` | data.cms.gov data-api (open): Provider of Services (hospitals, beds, CAH), RHC / SNF / HHA / hospice / FQHC enrollments, Dialysis, OTP, LTC characteristics, Medicare public provider enrollment | the `provider-data` host returns 403 to automated clients and is not used |
| `pull_samhsa.py` | findtreatment.gov export API (robots.txt allows) | national directory, 36-page cap handled by an origin in Nebraska (asserted) |
| `pull_state.py` | Nebraska DHHS: Trauma Designated Hospitals PDF (updated 2025-01-10), EMS Licensing web page (2026-08-14) | licence look-up and licence lists are NOT scraped |
| `pull_cbp.py` | Census County Business Patterns API (2010-2023 county, 2018-2023 ZIP) | key in process only |
| `pull_pop.py` | ACS 5-year 2020-2024 B01003 and B01001B-I totals | denominators for rates and the derived race measures |
| `geocode.py` / `locate.py` / `geo_assign.py` | Census Geocoder batch (geographies endpoint, Census2020 vintage) + TIGER cartographic boundaries 2023 (500k) + CenPop2020 centers | county and tract from the geocoder; place and ZCTA by polygon / ZIP |

## Run order
`python pull_pop.py; python extract_nppes.py; python pull_hrsa.py; python pull_cms.py; python pull_samhsa.py; python pull_state.py; python pull_cbp.py; python geocode.py; python locate.py; python build_all.py; python build_ledger.py; python verify_npi.py; python verify_all.py; python -I test_providers_ems.py`
Raw downloads and caches live in `C:\Users\meeha\gate-scratch\stat-verify\topic-providers-ems\` (never in the repo). NPPES zip is about 1.1 GB; the CSV is streamed, not extracted.

## Rules applied
* Counts are exact administrative counts of NPI registrants by PRIMARY taxonomy and PRACTICE LOCATION; the registry includes retired and part-time clinicians (overstates active supply) and omits unregistered ones.
* Rates = count / ACS total population x 100,000; sub-county rates only where the area has at least 1,000 residents. Numerator, denominator and denominator MOE are carried; the reliability classifier must treat them as complete counts over a population estimate (see finding topic-providers-ems-1).
* Derived race shares use the ACS aggregated-MOE and proportion-MOE formulas (Handbook ch. 8); group populations under 100 are suppressed with a reason.
* AHRF AMA/ADA/AHA fields and CHR provider ratios are copyright-restricted and are NOT staged.
* No key, token or individual name is written anywhere in the repo.
