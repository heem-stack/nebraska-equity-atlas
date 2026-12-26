# apidata-verify (stat-apidata)

Independent re-verification of every non-ACS statistic served by the site against the source APIs (api.data.gov-fronted FBI Crime Data Explorer and College Scorecard, Census non-ACS products, CDC/Socrata, CFPB HMDA, BLS, LegiScan/Congress.gov, USAspending, and each source's published tables).

## Run

```powershell
node scripts/audits/apidata-verify/run.cjs fbi_state fbi_county fbi_county2 fbi_fold inventory   # FBI family
node scripts/audits/apidata-verify/run.cjs <module> ...                                          # any module in sources/
node scripts/audits/apidata-verify/run.cjs --merge                                               # merge parts into the ledger
npx jest __tests__/apidata-verify-classify.test.ts                                               # classification logic (no network)
```

Keys: `DATA_GOV_API_KEY`, `CENSUS_API_KEY`, `LEGISCAN_API_KEY` are read in-process from `.env.local` by `lib/http.cjs`; they are never printed, written to the cache, or put in file names. Cache: `C:\Users\meeha\gate-scratch\stat-verify\stat-apidata\` (raw key-free responses; set `APIDATA_CACHE_DIR` to change; delete the folder to force a fresh pull). Max 4 requests/second, retry with backoff on 429/5xx.

## Layout

- `lib/http.cjs` cached key-safe GET with redaction; `lib/served.cjs` reads the SERVED values from `public/data/geo_shards`; `lib/classify.cjs` pure comparison + root-cause classification; `lib/ledger.cjs` accumulates mismatches/tallies and writes CSV.
- `sources/*.cjs` one module per source family (`async run({ledger, http, served, classify, log})`).
- Outputs (fix-reports): `stat-apidata-mismatches.csv` (ledger), `stat-apidata-summary.json` (tallies, root-cause summary, unverified list), `stat-apidata-parts/` (per-module CSV/JSON, inventories, findings notes).

## Method

1. Pull fresh from the API with the exact parameters the pipeline used (read the pipeline script).
2. Apply the transform the site claims (rate = count / population x 100,000, share x 100, ...). Denominators are re-pulled independently (Census PEP, ACS).
3. Compare to the served shard value (rounded as served). Counts must match exactly; rates within half a display unit.
4. Classify disagreements (`lib/classify.cjs`): scale, duplicated/partial sums, year offset, race mapping, Hispanic handling, geography mapping, wrong denominator, sentinel leakage, stale cache; module-supplied root-cause overrides when the cause is established by evidence.
5. Intentional suppressions (served null with a suppression reason) are not counted as mismatches.
