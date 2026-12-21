# build-geo-shards-v2.mjs (R3: shard format v2, legacy files sharded, hashed URLs)

Additive. `build-geo-shards.mjs`, `build-geo-shards-incremental.mjs`, `lib/geo-shard.ts` and the v1 tree `public/data/geo_shards/` are not touched
and not read. Flag off (default) = the site behaves exactly as before.

## What it builds

`public/data/geo_shards_v2/` (its OWN folder: the R1 publish swaps and prunes `geo_shards/` wholesale and would delete v2 files kept inside it)

```
geo_shards_v2/
  s/<level>/<id>.<hash8>.json     content-hashed shard (hash8 = first 8 hex of SHA-256 of the file bytes), immutable
  map.<level>.json                { v:2, level, generation, shards: { id: hash8 } }   short TTL, written after the shards it names
  index.json                      generation, per-level counts, sources + hashes, currentFiles, retained   written LAST
```

* Format v2: `lib/geo-shard-v2.ts` (`decodeShardAny` reads v1 and v2). Adds `moe[]`, `rel[]`+`reld[]` (reliability), optional `num[]`/`den[]`.
* Sources: the 81 former legacy files (ALL_DATA_FILES in `components/results-client.tsx`, in that order) + the `shard: true` registry sources,
  merged into the SAME per-geography shards. Legacy rules (`excludeIndicatorIds`, `excludeRow`, `domainFn`) are evaluated at build time from
  the page's own text (`lib/legacy-rules.mjs`), the page's `resolveGeo` is used for geography; the shard stores what `mapRaw` reads.
* Pieces are cached per source in `scripts/data-pull/.cache/pieces-v2` (git-ignored), keyed by source hash + codec/rules hash, so an unchanged
  source costs a hash and a cache check.

## Run

```powershell
node --max-old-space-size=8000 scripts/data-pull/wiring/build-geo-shards-v2.mjs --measure-gzip
node scripts/data-pull/wiring/build-geo-shards-v2.mjs --verify-only          # check the published tree
node scripts/data-pull/wiring/build-geo-shards-v2.mjs --dry-run              # what would be built, writes nothing
```
Options: `--data-dir --out --cache --registry --results --shard-files <re> --legacy-files <re> --no-legacy --carry-numden --no-retain --lock --wave-pid`.
Exit codes as the R1 builder (0 ok, 10 data rejected, 20 stale inputs or wave lock held, 30 crash/usage). Last stdout line: `RESULT {...}`.

## Publish order and retention (a stale index must never name a missing file)

1. new `s/**` files, 2. `map.<level>.json`, 3. `index.json`, 4. cleanup. The previous generation's files that the new one no longer uses are
KEPT for one generation (`index.retained`), so a CDN edge that still serves the old map finds its shard. Files two generations old are deleted.
File count in the deploy: current shards + at most one generation of replaced shards (worst case 2x). `--no-retain` disables it.

## Turning it on

Build-time env var `NEXT_PUBLIC_SHARD_V2=1` (default unset = off). On: `results-client.tsx` fetches `map.<level>.json` and one hashed shard for
the geography and does not fetch legacy files whole. It falls back to today's path when v2 cannot serve (id not listed, fetch failed, unknown
version), and always for multi-geography city searches. Rollback = unset the variable; v1 shards and legacy files are untouched and still deployed.

## Headers

`public/_headers` has an appended rule for `/data/geo_shards_v2/s/*` (immutable, year). It sits after `/data/*` and uses `! Cache-Control`
(Pages applies rules in file order). Maps and index stay on the `/data/*` short TTL.

Tests: `npx jest __tests__/geo-shard-v2.test.ts` (codec round trip, v1 compatibility, builder on a fixture incl. legacy rules, retention, hashes).
