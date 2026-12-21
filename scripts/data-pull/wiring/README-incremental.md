# Incremental geo shard builder (ADR-001 / R1)

`build-geo-shards-incremental.mjs` builds `geo_shards` incrementally and publishes them atomically. It is **additive**:
`build-geo-shards.mjs` (the legacy builder) is unchanged and remains the reference; nothing calls the new tool yet.
Same codec (`lib/geo-shard.ts`, unchanged), same shard format and URLs, no client change.

## What it does

1. Hashes each source with the legacy rule (BOM stripped, CRLF normalised, SHA-256), so `index.json` `sourceHashes` stay interchangeable.
2. Keeps one **piece** per source in the cache (`scripts/data-pull/.cache/pieces`, git-ignored):
   key = `sha256(sourceHash | codecId | fileName)`, where `codecId` covers the SHA-256 of `lib/geo-shard.ts` and the piece format.
   A piece holds that source's rows already encoded per geography, plus row / value-sum / suppressed counts taken from the SOURCE rows.
   Pieces are split into 16 hash buckets, so merging a level never holds more than 1/16 of it in memory.
   `<key>.meta.json` is written last; every write is temp file + rename. A truncated, missing or altered piece is rebuilt, never trusted.
3. Merges the pieces of a level in sorted source order (first-appearance dictionaries) into shards **byte-identical** to the legacy output.
   A level is re-assembled only when the content of what its pieces contribute changed; a shard whose bytes did not change is not rewritten.
4. Writes `index.json` last: `{ generatedAt, sources, sourceHashes, levels: { level: { id: { rows, sum, supp } } }, codecHash, runId }`.
   The manifest that tracks what each level was built from lives in the cache (`manifests/<runId>.json`), never in the output folder.
5. `--publish` re-verifies the whole output (every shard re-hashed and decoded, no stray files), re-checks that no source changed since it
   was read and that no other wave holds the lock, then swaps directories: live -> `geo_shards.prev`, next -> live, remove prev.

Guards kept from the legacy builder: shard id collision, rows in = rows out (counted from SOURCE rows at piece-build time and compared with
decoded merged shards at assembly), skipped-row accounting (rows with no usable geography), `rowsOf` for array / `rows` / `data` /
`records` / `indicators`, `source_file: '/data/<file>'`, place name = the last row's `geography_name`.

## Commands

```powershell
# build into public/data/geo_shards.next (never the live folder); seeds it by hard link from the live folder when it does not exist yet
node scripts/data-pull/wiring/build-geo-shards-incremental.mjs

# build + verify + swap in (what the wave runner should call)
node --max-old-space-size=8000 scripts/data-pull/wiring/build-geo-shards-incremental.mjs --publish --wave-pid <runner pid>

# what would be built (reads and hashes sources, writes nothing)
node scripts/data-pull/wiring/build-geo-shards-incremental.mjs --dry-run
```

Options: `--data-dir`, `--out`, `--cache`, `--files <regex>` (as the legacy builder), `--registry`, `--codec`, `--seed-from`/`--no-seed`,
`--live`, `--lock`, `--wave-pid`, `--publish`, `--dry-run`, `--trust-stat`, `--verify-cache`, `--gc`, `--allow-live-out`.
The header of the script lists each one.

## Exit codes (the wave runner contract)

| Code | Meaning | Typical cause |
|---|---|---|
| 0 | ok | built (and published, with `--publish`) |
| 10 | data rejected | invalid JSON in a source, shard id collision, in != out, publish verification failed |
| 20 | stale / changed inputs | a registered source is missing, a source changed while or after it was read, a wave lock is held by someone else |
| 30 | tool crash / usage error | bad option, `--out` is the live folder, unexpected exception |

The last stdout line starting with `RESULT ` is a JSON summary (also on failure): `ok`, `exit`, `error`, `runId`, `piecesBuilt`,
`piecesReused`, `piecesRebuiltCorrupt`, `dirtyLevels`, `shardsWritten`, `shardsUnchanged`, `shardsReused`, `rowsIn`, `rowsSharded`,
`rowsSkipped`, `shardCount`, `published`, `timingsMs`, `peakRssMB`.

## Safety rules

- The default `--out` is `<data-dir>/geo_shards.next`. Passing the live folder is refused (exit 30) unless `--allow-live-out`.
- Seeding makes hard links into the live folder's files. The tool never writes in place to a file in `--out`: it writes a temp file and renames it
  over the target, which replaces the link and leaves the live file untouched.
- `--publish` is refused (exit 20) while `scripts/data-pull/.wave.lock` names a live pid, unless `--wave-pid` is that pid (the runner that owns
  the lock). A lock whose pid is dead is stale and does not block.
- While a build into `--out` is in progress `index.json` is removed from it and written last, so a half-built folder cannot be mistaken for a
  finished one; the next run rebuilds what is needed.
- **A `public/data/geo_shards.next` folder must not exist when the site is deployed** (it is under `public/` and would ship). Publish it or delete it.
- Do not run it while another process writes to the same `--cache` (one build at a time).

## Cache

Safe to delete at any time (costs one cold build). `--gc` removes pieces that no retained manifest refers to. `--trust-stat` skips reading a
source whose size and mtime match the stored values (about 1.5 s instead of about 4 s for 40 files); the default always hashes content.
`--verify-cache` re-hashes every piece file (detects corruption that keeps the size).

## Tests

`npx jest __tests__/geo-shard-incremental.test.ts` (about 20 s; builds the real legacy builder in a temp tree as the byte-identity oracle).
