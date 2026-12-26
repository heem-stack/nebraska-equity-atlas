# BEA Regional Economic Accounts (topic-econ-dev-bea)

Staging only (CONTRACT.md in the parent folder). Nothing here edits the registry, fixes, shards, components or lib files, and nothing is committed.

## Source
* U.S. Bureau of Economic Analysis, Regional Economic Accounts, open bulk files `https://apps.bea.gov/regional/zip/<TABLE>.zip` (page `https://apps.bea.gov/regional/downloadzip.htm`).
* The BEA API (`https://apps.bea.gov/api/`) needs a `UserID` key. The project holds none and does NOT register for one; no key is read, sent or written anywhere in this folder. The comparison with the BEA API is recorded as "API unavailable (key not held)".
* Terms: BEA data are U.S. Government statistics; BEA asks for citation ("U.S. Bureau of Economic Analysis"). `https://apps.bea.gov/robots.txt` is a blanket `Disallow: /` (allow-list does not include `/regional/zip/`). The files are BEA's own published bulk downloads, fetched by direct link, one GET per file, at least 1 s apart, with an identifying User-Agent, and cached. See the report's finding about this.

## Run order (all with `python -I`, downloaded zips are untrusted data and are only read, never executed)
1. `00_download.py` (and `00_download.py --second` for the independent second download into `raw2/`). Cache: `scripts/data-pull/.cache/econ_dev/bea/raw*/<TABLE>/<TABLE>.zip`.
2. `10_build.py` reads the zips, writes `public/data/geo_indicators_econdev_bea_*.json`, `scripts/data-pull/manifests/econ_dev_bea.json`, `econ_dev_bea_indicator_metadata.json`, the coverage ledgers.
3. `20_verify.py` (pandas, second download, own unit factors, FRED re-publication) writes `fix-reports/econ-dev-bea-verification.json`.
4. `40_stats.py` row counts and shard-budget arithmetic.
Config: `specs.py` (which table/line becomes which id, duplicate lines, tiers, directions), `bea_lib.py` (parser, unit table, footnote codes), `signed_ids.json` (ids that can be negative and carry the `_net` token).

## What the numbers mean
* Units: BEA publishes thousands or millions of dollars; staged values are DOLLARS (x1,000 / x1,000,000). Per-capita series are published in dollars. Real series (chained or constant 2017 dollars) are separate ids with "chained 2017 dollars" or "constant 2017 dollars" in the label; nominal series say "current dollars". Never mixed, never inflation-adjusted by us.
* Footnote codes stay verbatim in `source_flag`: `(D)` withheld to avoid disclosure, `(NA)` not available, `(NM)` not meaningful, `(L)` / `(T)` below the reporting threshold. The cell is null + `suppressed: true` + `suppression_reason` (`withheld_disclosure`, `not_available`, `not_meaningful`, `less_than_threshold`), never 0.
* Race: BEA publishes no race detail. Every row has `race_group: all`.
* No margin of error is published: the series are estimates from administrative records, so the project's reliability standard classes them `unknown` (no MOE) although the source is not a sample survey.
* Tiers: `core` ids may live in the state shard (headline series); `detail` ids have county rows and a separate state_detail file that must NOT be loaded into the state shard until the domain split exists (see the report's budget table).
* Ids that can be negative (net income, adjustment for residence, proprietors' income in a small industry) end in `_net` so the sanity gate's signed-value rule applies; `signed: true` is also in the metadata.

## BEA API (added 2026-12-25)
`api_lib.py` (client; key read in-process from BEA_API_KEY, never printed, cached or put in a URL log; the UserID BEA echoes in responses is stripped), `api_pull.py` (968 cached calls), `api_verify.py` (cell-by-cell comparison with the staged files), `api_build.py` (new files `geo_indicators_econdev_bea_api_*`, manifests `econ_dev_bea_api*.json`). The API shows withheld cells as 0: map 0 to null where the bulk file has a footnote code. The API has no metro income, GDP or jobs tables and no CAEMP25N, CAINC35 or CAINC45.
