# Wave runner v2 and the sources manifest (R2 / ADR-002 + ADR-004)

Additive and opt-in. `run-wave.mjs`, `build-geo-shards.mjs`, `lib/data-registry.ts`, `components/*`, `lib/geo-shard.ts` and
`package.json` are unchanged; nothing another session runs today behaves differently.

| File | Purpose |
|---|---|
| `lib/manifest.mjs` | schema, validator, reader/writer, and the parsers that read TODAY's `lib/data-registry.ts` and the `ALL_DATA_FILES` block of `components/results-client.tsx` |
| `gen-registry.mjs` | seed a manifest from today's files; generate the registry text and the `ALL_DATA_FILES` block FROM a manifest; `--check` compares with the current files |
| `run-wave-v2.mjs` | transactional wave runner (lock, lint, validate, build, verify, publish, **register last**, index, dups, rollback, lineage) |
| `__tests__/manifest-roundtrip.test.ts` | the round-trip proof on the real files plus the runner scenarios on a tiny fixture project |

## 1. The manifest (`public/data/manifest/sources.json`, not created in the tree yet)

One entry per source file, carrying exactly what the two hand-wired places carry today and nothing else:

```json
{ "file": "geo_indicators_housing_acs5_zcta_2023_p2.json", "wiring": "registry", "domain": "housing", "shard": true,
  "geoLevels": ["zcta"], "provenance": {"source": "...", "vintage": "", "manifest": "scripts/data-pull/manifests/..."},
  "addedInWave": "wave7-hde-corrected-final", "sha256": null, "bytes": null, "rows": null }
```

* `wiring: "registry"` entries are the lines of `ADDITIONAL_DATA_FILES`; `wiring: "legacy"` entries are the 81 hand-wired
  `ALL_DATA_FILES` entries (`domain`, `geoType`, and flags saying whether the entry has a `domainFn`, an `excludeRow` or `excludeIndicatorIds`).
* `addedInWave` is derived from the `// <date> wave "<name>"` comment that precedes a registry group (null for the older groups).
* `sha256` and `bytes` are null at seed and are filled by the wave runner from the builder's index (`sourceHashes`) and `stat`. `rows` stays null:
  the builder reports row totals, not per-source rows (a later change in `build-geo-shards-incremental.mjs` could add them).
* `layout` holds everything needed for a BYTE-IDENTICAL regeneration that is not a fact about a source: header and footer text, comment and
  blank lines, the order of entries, the CRLF/LF of every line (the live registry mixes both: 267 CRLF lines at the time of the proof), and the
  verbatim text of each legacy entry (`domainFn`/`excludeRow` are code and cannot live in JSON).
* The legacy half of the manifest is a MIRROR of `results-client.tsx` (owned by results-ux). Every v2 run re-parses it from the file; the manifest never wins.
* The registry half is the source of truth. A hand edit of `lib/data-registry.ts` (or a run of the old `run-wave.mjs`) after the manifest exists is
  detected by the `load` stage (generated text differs from the file) and refused with exit 10; `--reseed` rebuilds the manifest from the current registry, keeping known `sha256/bytes/rows/addedInWave`.

## 2. Seed, generate, check (no side effects on the tree)

```powershell
# parse today's files into a manifest in scratch (read-only on lib/ and components/)
node scripts/data-pull/wiring/gen-registry.mjs --seed --out-dir $env:TEMP\nea-manifest [--with-stats]
# generate the registry text + the ALL_DATA_FILES block from it (still scratch)
node scripts/data-pull/wiring/gen-registry.mjs --manifest $env:TEMP\nea-manifest\sources.json --out-dir $env:TEMP\nea-gen
# prove they equal the live files byte for byte (exit 0 identical, 1 different)
node scripts/data-pull/wiring/gen-registry.mjs --check --manifest $env:TEMP\nea-manifest\sources.json
```

`gen-registry.mjs` refuses any `--out-dir` that would put its output on `lib/data-registry.ts` or `components/results-client.tsx`
(the guard is tested on a copy of the tool tree). `--with-stats` adds `bytes` from `stat` and `sha256` from the LIVE `geo_shards/index.json`
(read-only; a hash as of the last shard build, recorded in `seededFrom.hashesFrom`). `--eol lf|crlf` forces one terminator style; the default `preserve` keeps each original line's terminator.

## 3. The runner

```powershell
# default = DRY RUN, plan only: nothing under lib/, public/ or reports/ is written; output in %TEMP%\nea-wave-v2\<runId>
node scripts/data-pull/wiring/run-wave-v2.mjs --name my-wave --add '^geo_indicators_housing_acs5_zcta_2025' --manifest scripts/data-pull/manifests/housing_demographics_education.json
node scripts/data-pull/wiring/run-wave-v2.mjs --name my-wave --intake incoming/housing-20261220.json --build        # also builds the shards into the scratch dir (no publish)
# the real thing (refuses with exit 40 while another pid holds scripts/data-pull/.wave.lock)
node scripts/data-pull/wiring/run-wave-v2.mjs --name my-wave --intake incoming/housing-20261220.json --cutover
node scripts/data-pull/wiring/run-wave-v2.mjs --restore <run dir>     # put a crashed cutover back from its journal
```

Intake file: `{ "files": [ { "file": "geo_indicators_x.json", "manifest": "scripts/data-pull/manifests/x.json" } ] }`. A candidate without a
provenance manifest is rejected at intake (the old runner silently fell through to `justice.json`, R9).

### Stages (one JSONL record each, same shape as `run-wave.mjs`: `{ts, wave, step, status, ms, detail}` plus `run_id, runner:"v2", mode, exit`)

| Stage | What it does | Mutates live state? |
|---|---|---|
| `lock` | `open(.., 'wx')` on `scripts/data-pull/.wave.lock` (same file and `{pid, wave, since}` JSON the old runner uses, so the two exclude each other); heartbeat every 30 s; dry-run uses a scratch lock and only REPORTS a held real lock | lock file |
| `load` | read the manifest (seed in memory if absent), mirror the legacy block, refuse a registry that differs from the manifest | no |
| `select` | intake file or `--add` regex minus what is already wired; a listed file missing from `public/data` is exit 20 | no |
| `lint`, `validate` | `preregister-check` + `lint-new-file` per file, then strict `validate --file` (batch, then one by one to isolate offenders) | no |
| `stage` | candidate manifest, candidate registry text and `ALL_DATA_FILES` block into `<out-dir>/candidate/` | no |
| `preflight` | tail check of every shard source (truncation) + a stat snapshot; fresh mtime => exit 20 (still being written), old => exit 10 | no |
| `build` | R1 builder with `--registry <candidate> --out <scratch or public/data/geo_shards.next> --wave-pid <pid>`, **no `--publish`** | scratch folder |
| `verify` | stat snapshot unchanged; builder index runId, source set == candidate manifest, every shard file present, rows add up (`rowsIn = sharded + skipped`); `--verify-hash` re-hashes sources | no |
| `publish` | cutover only: builder `--publish --wave-pid` (re-verifies, then two renames) | live `geo_shards` |
| `register` | **last**: writes the manifest and the generated registry (atomic temp+rename), fills `sha256/bytes`, `lastWave` | manifest, registry |
| `index` | cutover only: `build-results-file-index.mjs` (reads the registry written above) | `results_file_geo_index.json` |
| `dups` | cutover or `--with-dups`: `check-duplicate-data.mjs` with an 8 GB heap | no |
| `lineage` | ONE record per run: exit code and class, per-stage `{step,status,ms,exit}`, `input_manifest_sha256`, `output_manifest_sha256`, `git_sha` (null outside git), node version, builder `codecHash`, added/rejected files, `rolledBack` | wave-log |

Nothing is registered or swapped before `verify` passes. Rollback (cutover only) restores the manifest, registry and results index from
`<run dir>/pre/` (only files whose content differs), republishes the PRE-wave shard set through the builder's piece cache (incremental, seconds to
about a minute, not a rebuild) and removes `public/data/geo_shards.next`. A failing `dups` gate does NOT roll back by default (verify already passed, and a
heap crash is not a data verdict); `--rollback-on-dups` undoes the wave on a data finding.

### Exit codes (ADR-004)

0 ok | 10 data rejected (intake, contract, verify, drift; also "wave completed but some candidates were rejected" = status `PARTIAL`, `--on-reject abort` stops instead) |
20 stale or changed inputs, retry | 30 tool crash or resource limit (incl. unknown tool exit codes and OOM) | 40 lock held by another live pid.

### Lock semantics

Creation is `open(path, 'wx')`: two runners started in the same millisecond cannot both win (tested with two concurrent processes). An existing lock is stale when its
pid is dead, or when it carries a heartbeat older than `--stale-ms` (default 10 min; recycled-pid guard). A stale lock is first renamed away (atomic, one racer wins), then re-created with `wx`.
A lock without a heartbeat (the old runner's) held by a live pid is respected indefinitely.

## 4. Cutover steps (NOT done; each is a decision for the owner of that file)

1. Quiesce: no `.wave.lock`, no other session writing `public/data`; make sure no legacy `run-wave.mjs` runs while the manifest is the source of truth (it edits the registry in place and the v2 `load` stage will refuse the drift).
2. `gen-registry.mjs --seed` into `public/data/manifest/sources.json` (the folder is under `public/`; the file is about 310 KB and would be deployed; exclude it in the Pages prune or move it if that matters) and `--check` it.
3. Swap the generated registry in: replace the header text in the manifest `layout.registry.header` with a "generated, do not edit" notice (one edit, then re-run `--check` against the new header), write the generated `data-registry.ts` over `lib/data-registry.ts`.
4. Point the regex-parsing scripts at the manifest, one at a time, each with its own test: `scripts/audits/extract-wiring.mjs` (and through it `check-duplicate-data.mjs`, `duplicate-scan-live.mjs`), `scripts/build-results-file-index.mjs`, `scripts/data-pull/verify-coverage.mjs`, `scripts/data-quality/apply-fixes.mjs` (reads registry urls by regex), `scripts/data-pull/wiring/build-geo-shards.mjs` (`shardSources()`, which `verify-shards.mjs` and `prune-pages-sources.mjs` import), `gen-registry-entries.mjs`, `run-wave.mjs`, `scripts/data-pull/lib/results-path.mjs` (slices `results-client.tsx` by marker strings; ADR-002 step 4 moves that into a `lib/` module owned by results-ux), and `__tests__/data-registry.test.ts`.
5. Retire `run-wave.mjs` once v2 has run a real wave (keep it one release as the rollback).
6. Owner of `package.json` (data-integrity): add `--max-old-space-size=8000` to the `check-duplicates` script (R6; the Pages build runs it). NOT done here.
7. Optional: have `build-geo-shards-incremental.mjs` report per-source rows so the manifest's `rows` can be filled.

## 5. Not covered / known limits

* `legacy` entries are mirrored, not generated from facts: a change to a `domainFn` is still a hand edit of `results-client.tsx`.
* `--cutover` has only been run against a fixture project with fake tools. It has never run against the real tree.
* EOL `preserve` maps original line positions; lines a wave appends are LF, so a registry that was CRLF at the end stays CRLF only for the lines that were there.
* Registry entries must be single-line literals in the canonical key order (the parser refuses anything else and says which line); keys other than `url, domain, geoType, shard, geoLevels, provenance` need a schema change first.
