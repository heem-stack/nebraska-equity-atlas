# EPA facility, site and enforcement datasets for Nebraska (staging only)

Owner: helper of session `topic-environment`. Writes only `public/data/geo_indicators_environment_epa_tri_*.json` and `..._epa_sites_*.json`; metadata goes to the scratch `meta` folder (`indicators_pull_epa_tri.json`, `indicators_pull_epa_sites.json`) for `build_metadata.py`. Nothing is committed or integrated here.

## Sources (all open, no key; U.S. EPA data is public domain, cite EPA)
| Source | Endpoint | Used for |
|---|---|---|
| TRI Basic Data Files | `https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/<year>_NE/csv` (1987-2025) | facilities and releases by year (primary) |
| Envirofacts REST | `https://data.epa.gov/efservice/TRI_FACILITY / TRI_REPORTING_FORM / TRI_RELEASE_QTY / TRI_TRANSFER_QTY / TRI_CHEM_INFO` | independent TRI check |
| ECHO facility search | `https://echodata.epa.gov/echo/echo_rest_services.get_facilities` + `get_download` (`p_st=NE`, `qcolumns=...`) | RCRA, RMP, NPDES, CAA, SEMS, compliance and enforcement (47,683 facilities) |
| ECHO CWA service | `.../cwa_rest_services.get_facilities` + `get_download` / `get_qid` | NPDES permits, CAFO component |
| Cleanups in My Community | `https://services.arcgis.com/cJ9YHowT8TU7DUyn/ArcGIS/rest/services/Cleanups_in_my_Community_Sites/FeatureServer/0` | Superfund NPL / non-NPL, Brownfields, RCRA corrective action |
| FRS Interests, NPL status | same ArcGIS org: `FRS_INTERESTS_*`, `Superfund_National_Priorities_List_(NPL)_Sites_with_Status_Information` | independent site checks |
| Census TIGER 2020 | `tl_2020_31_tract.zip`, `tl_2020_31_place.zip` (parsed only, in scratch) | point in polygon |
| Census geocoder | `geocoding.geo.census.gov/geocoder/geographies/coordinates` | independent geography check |
| ACS 5-year B01003 | Census API (key read in-process) | per-100,000 denominators |

ECHO answers HTTP 429 when called faster than about one request per second for hundreds of calls (`epa_echo.get` paces at 1/s). Envirofacts large joins answer HTTP 500/429 now and then; the verifier retries and lists any cell it could not read.

## Run order
```
python -I scripts/data-pull/environment/pull_epa_sites.py      # ECHO + CWA + CIMC -> epa_sites_<level>.json (needs scratch/tiger/*.zip, see below)
python -I scripts/data-pull/environment/pull_epa_tri.py        # TRI -> epa_tri_<level>[_y0_y1].json
python -I scripts/data-pull/environment/verify_epa_tri.py      # REST re-computation of seeded county-year cells
python -I scripts/data-pull/environment/verify_epa_geo.py      # Census geocoder check of >= 300 points
python -I scripts/data-pull/environment/verify_epa_sites.py    # ECHO county aggregates, FRS Interests, NPL table, CAFO via get_qid
python -I scripts/data-pull/environment/verify_epa_sites_alt.py
python -I -m unittest discover -s scripts/data-pull/environment -p "test_epa_*.py"
```
TIGER zips go in `C:\Users\meeha\gate-scratch\stat-verify\topic-environment\tiger\` (downloaded from `https://www2.census.gov/geo/tiger/TIGER2020/{TRACT,PLACE}/`). Raw responses are cached in `.../cache` (key-free); the ECHO roster snapshot is `.../raw/echo_ne_roster_<date>.csv` (delete it to take a new snapshot; also delete the cached CIMC response for a new CIMC snapshot). Re-running after `stat-datawriter` merged the staged metadata is allowed (`epa_out.check_new_ids` accepts registry entries flagged staged).

## Rules that are easy to get wrong
* **TRI**: a facility-year exists when at least one Form R or Form A was filed; Form A has no quantities. Forms are de-duplicated on the document control number only (311 same-chemical same-year pairs are separate forms; 12 have identical quantities and are kept as EPA publishes them). Dioxins are reported in grams: converted to pounds. `land` = on-site total - air - water (underground injection + all land disposal; negative rounding noise of 0.001 lb is set to 0). `total` = on-site + off-site releases (EPA `TOTAL RELEASES`); off-site releases include the released share of POTW transfers and exclude recycling, energy recovery and treatment. `carcinogen` = total releases of chemicals the TRI flags as carcinogens (a chemical flag, not a risk).
* **Geography**: tract and place only from precise points (collection method not a state/county/ZIP/place-name centroid and accuracy <= 100 m). TRI facilities use the FRS point when the FRS record is precise (it differs from TRI's own point by more than 1 km for ~66 facilities). Imprecise points: county from the county name the record publishes (exact match after dropping case, spaces and the word County) or its FIPS field, ZCTA from the ZIP. ZCTA = facility ZIP, never a boundary test. Nothing is assigned from a city name.
* **Zeros**: county rows are a complete grid (a county with no facility is a real 0). Tract / ZCTA / place rows exist for every unit in the point-in-time inventories; for TRI (39 years) only for units where a TRI facility was ever located (no row = no TRI facility there).
* **Rates**: per 100,000 residents = count / ACS B01003 x 100,000; value is null (suppressed, reason carried) when the denominator is under 100. `denominator_moe` is carried where the Census API publishes one (the API returns the jam value -555555555 for some county, place and ZCTA estimates: those rows have no MOE). TRI rates use the ACS 5-year ending in the reporting year (2009-2024; 2025 uses 2024); no tract rates.
