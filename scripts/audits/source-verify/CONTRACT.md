# The breadcrumb contract

Every value the site serves must be traceable to the system it came from, and the trail has to be left **when the data is pulled**, not reconstructed afterwards.
The contract has three parts: a **recipe** per series (how to obtain and re-derive it), a **provenance record** per origin response (what was actually fetched,
when), and a **gate** (no new series without a recipe or a declared exemption). It reuses the source manifest the verifier already builds
(`manifest/source-manifest.json`, `lib/manifest.mjs`); nothing was replaced. Shards, `public/data` and the 400 KB gz shard budget are not touched.

Code: `scripts/data-pull/_shared/recipe-core.mjs` (pure contract), `recipe-contract.json` (enumerations shared by Node and Python), `provenance.mjs` / `provenance.py`
(pull-time helper), `scripts/audits/source-verify/lib/recipe.mjs` (manifest to recipe, ratchet), `recipe-gate.mjs` (CLI). Tests: `__tests__/source-verify-recipes.test.ts`,
`__tests__/source-verify-provenance.test.ts`.

## 1. The recipe record (one per served series)

A recipe is a JSON record. For every ACS series it is **generated** from the pull generator's own declaration (never typed twice); `npm run data:verify-source:recipes -- --recipes=<id>`
prints it. The `recipe_id` is `rcp_` + the first 16 hex of the sha256 of the canonical JSON of the body, so any change to the request, selection, transform or rounding changes the id
and a pull record carrying an older id is detectably stale.

| field | meaning | required |
| --- | --- | --- |
| `contract_version` | `1` | yes |
| `series_id` | the served indicator id | yes |
| `source.system` | origin system, e.g. `census-acs`, `census-dec`, `cdc-socrata` | yes |
| `source.api` | API host and path pattern, e.g. `api.census.gov/data/<vintage>/acs/acs5` | yes |
| `source.dataset` | dataset or survey within the API | no |
| `request.template` | the request with placeholders (`{vintage}`, `{table}`, `{geography}`), **never with a key**; a template carrying `key=`, `api_key=`, `registrationkey=` or `UserID=` is invalid | yes |
| `request.credential_param` | the NAME of the credential parameter (never a value); the value is read in-process from the environment or `.env.local` | no |
| `vintage.rule` | how the served year maps to the origin vintage (for ACS: served year = vintage = end year of the estimate window) | yes |
| `geography.levels` | subset of `state`, `county`, `place`, `zcta`, `tract` the origin answers | yes |
| `selection` | the table and the lines or fields selected: per spec `table`, `survey`, `mode` (`iter` race tables A..I or `all`), `num` / `den` / `den_minus` / `vars` / `var` (line numbers, or label regexes resolved per vintage), `years`, `levels`, `all_table` | yes |
| `transform.id` | machine key: `published_value`, `sum_of_lines`, `share_pct`, `ratio`, `per_1000`, `pct_change`, `scale_x1000`, `all_race_sum`, `other` | yes |
| `transform.formula` | the arithmetic in words, e.g. `100 * sum(num lines) / (sum(den lines) - sum(denMinus lines))` | yes |
| `rounding.decimals` | decimals the served value is written with; `rounding.tolerance` says how a match is judged (half a unit of the larger of the registry decimals and the written decimals) | yes |
| `precision.basis` | how the margin is derived: `acs_handbook_ch8_moe`, `published_margin_or_none`, `derived`; `precision.fields` names the served fields (`moe`, `se`, `ci_low`, `ci_high`, `cv`) | yes |
| `generator` | repo path(s) of the pull script or spec file that declares it | yes |

### Exemptions (series that cannot be re-derived)

A series without a recipe carries an **exemption** with a reason from a closed list, and a note of 10 or more characters:

| reason | when |
| --- | --- |
| `no_api` | no open machine interface exists (IPUMS microdata, agency web pages, rosters) |
| `bulk_file_only` | the origin publishes bulk files only (CRDC, LODES, IPEDS, EPA bulk, ...); excluded by the API-only rule |
| `modeled_derived` | computed by the project from other series or by a model; the inputs are the verifiable origin |
| `source_not_published` | the origin does not publish the table or answers "no data" for the vintage |

Exemptions come from two places: the documented origin rules (`manifest/origin-rules.json`: reasons `no_api`, `bulk_file_not_api`, `modeled_derived`,
`origin_not_published` map to the enum above) and reviewed explicit entries in `manifest/exemptions.json` (`series` or `series_prefix`, `reason`, `note`, `owner`, `date`).
`backend_pending` (API-obtainable, no verifier backend yet), `no_machine_spec` (ACS, generator does not declare lines) and `legacy_no_lineage` are **gaps**, not exemptions.

## 2. The provenance record (one per origin response, written at pull time)

A pull script calls the helper once per response. One line is appended to `scripts/data-pull/provenance/<source system>/<vintage>.jsonl`
(override: `NEA_PROVENANCE_DIR`). It is outside `public/data` and outside the shards, so no shard schema or size changes.

```json
{"record_version":1,"contract_version":1,"recipe_ids":["rcp_..."],"series_ids":["acs5_b01003_population_total"],"source_system":"census-acs",
 "request":"https://api.census.gov/data/2023/acs/acs5?get=NAME,B01003_001E,B01003_001M&for=state:31","request_key":"<sha256 of the key-free request>",
 "vintage":"2023","fetched_at":"2026-12-28T03:26:33.883Z","http_status":200,"response_sha256":"<sha256 of the raw body>","response_bytes":87,"row_count":1,
 "script":"scripts/data-pull/x/pull.mjs","run_id":"<run start time>"}
```

* The key is stripped from the URL before anything is hashed or written; the helper refuses to write a record whose request still carries a credential.
* A line is skipped when the same request already has the same response fingerprint on file, so re-pulling unchanged data does not grow the file; a changed response adds a line.
* `request_key` is the same sha256 the verifier cache uses, so a record points straight at the cached response, and `response_sha256` proves the archived copy is the one that was pulled.
* Adoption is three lines (Node; the Python twin has the same names in snake_case: `define_recipe`, `Provenance(...).record(...)`):

```js
import { defineRecipe } from '../_shared/recipe-core.mjs';          // or deriveRecipe(manifest entry) so the recipe is the verifier's own
import { createProvenance } from '../_shared/provenance.mjs';
const recipe = defineRecipe({ series_id, source, request, vintage, geography, selection, transform, rounding, precision, generator });   // throws if incomplete
const prov = createProvenance({ recipes: [recipe], script: 'scripts/data-pull/<topic>/pull.mjs' });
// ... for every response:
prov.record({ url: urlWithKey, vintage, status: res.status, body: text, rows: nRows });
```

Worked example (offline by default, `--live` for a real request): `node scripts/data-pull/_shared/example-pull.mjs --dir=<folder>`.
Existing pull scripts are not rewritten; each adopts the helper when it is next touched.

### Raw-response retention (proposal, nothing has been moved)

The verifier's origin cache lives in scratch (`C:\Users\meeha\gate-scratch\source-cache\verify`, about 3.4 GB, not backed up, deletable by cleanup). Proposal:

1. **Durable archive root**, content-addressed and gzipped: `<archive>/<source>/<vintage>/<request_key>.json.gz` (the helper writes it when `NEA_RAW_ARCHIVE_DIR` is set). JSON responses compress roughly 8 to 10 times, so 3.4 GB is on the order of 0.4 GB.
2. **Location**: a backed-up folder outside scratch and outside the repo (for example `C:\Users\meeha\nea-origin-archive`), mirrored to an object-store bucket (an R2 bucket under the project's Cloudflare account) so a lost disk does not lose the origin snapshots.
3. **Integrity**: the committed provenance index carries `response_sha256`; verification is `sha256(gunzip(file)) == response_sha256`. Keys never appear in a path, name or body.
4. **Retention**: keep every response whose fingerprint differs from the previous pull of the same request (history of changes), and the latest response per request; drop byte-identical repeats.
5. **Migration (not done)**: copy the verifier cache once through the archive writer, then point `SOURCE_VERIFY_CACHE` at the archive.

## 3. New-pipeline template and checklist

Before a new series is wired into the site:

- [ ] **Origin**: system, API, table or dataset, geography levels, vintages, and whether it needs a key (name only). If there is no open API, choose the exemption reason now and write the note.
- [ ] **Recipe** declared next to the generator in machine-readable form (table-driven spec: lines or label regexes, numerator, denominator, transform id, decimals, precision basis). Prefer a spec the verifier can read (`scripts/audits/census-verify/config/*.json` for ACS, or a `lib/backends/<name>.mjs` entry) over prose.
- [ ] **Pull script** calls `createProvenance(...).record(...)` for every response (Node) or `Provenance(...).record(...)` (Python).
- [ ] **Rounding and precision**: the registry `decimals` equals what the generator writes; `moe` / `se` / CV carried on the row when the origin publishes them.
- [ ] **Planted-error test**: change one value in a fixture on purpose and show the check flags it.
- [ ] **Manifest**: `node scripts/audits/source-verify/build-manifest.mjs`, then `npm run data:verify-source -- --series=<id> --report`; every cell reaches MATCH, TRANSFORM_EXPLAINED, SUPPRESSED_BY_POLICY or NULL_CONFIRMED, or the series is listed with a reason.
- [ ] **Gate**: `npm run data:verify-source:recipes` passes (a new served series without a recipe or exemption fails it); `npm run data:verify-source:check` passes.
- [ ] **Commit** the provenance lines with the data, the recipe declaration with the generator.

### Adding a verifier backend (BEA, QWI, CDC, ...): how its series get a recipe

`deriveRecipe` generates the recipe of every `acs` and `censusds` series. A backend added later puts the recipe into its manifest entry, at the place where its builder sets `origin.backend`:

```js
e.origin = { backend: 'bea', system: 'bea-regional', api: 'apps.bea.gov/api/data', bea: { /* its own spec */ },
  recipe: {                                                   // everything except series_id (added) and recipe_id (computed)
    source: { system: 'bea-regional', api: 'apps.bea.gov/api/data', dataset: 'CAINC1' },
    request: { template: 'https://apps.bea.gov/api/data?method=GetData&datasetname=Regional&TableName={table}&LineCode={line}&GeoFips={geo}&Year={vintage}', credential_param: 'UserID' },
    vintage: { rule: 'served year = reference year of the observation' },
    geography: { levels: ['state', 'county'] },
    selection: { tables: ['CAINC1'], lines: [3] },
    transform: { id: 'published_value', formula: 'published estimate' },
    rounding: { decimals: 0 }, precision: { basis: 'published_margin_or_none', fields: [] },
    generator: ['scripts/data-pull/economics/bea_regional.py'] } };
```

An entry with a backend but without a valid `recipe` is a gap (`recipe_incomplete`, the error lists the missing fields) until it has one. `npm run data:verify-source:recipes -- --recipes=<id>` prints the validated record.

## 4. The gate (`npm run data:verify-source:check`; `data:validate` is unchanged)

`checkRecipeRatchet` classifies every served series as `recipe`, `exempt` or `gap`. The currently recipe-less series are baselined in `recipe-baseline.json` as **known gaps**:

* a served series that has neither a recipe nor an exemption and is **not** in the baseline fails the check ("new series without a recipe");
* the gap count may only go down: more gaps than `max_gaps` fails;
* a baselined series whose recipe is invalid (a recipe that fails `validateRecipe`) fails;
* `manifest/exemptions.json` entries must carry a valid reason, a note, an owner and a date;
* closed gaps produce a warning; `npm run data:verify-source:recipes -- --tighten` lowers the baseline and **never adds** a gap (it refuses when a new one exists).

Quick run without the 7-minute verification: `npm run data:verify-source:recipes` (reads the cached served inventory; `-- --served-from=<ids.json>` for a fixed list).

## Integration of the other backends and of recovered origins

- **Default backends.** `run.mjs` runs every backend of `lib/backend-registry.mjs` unless `--backend=` narrows it: the seven of Wave 1 (`acs,censusds,urban,bea,qwi,decennial,business`) and the 24 of Wave 2 (2A `cdc,cms,fbi`; 2C `bls,fcc,sahie,pep,hud,hmda,uscs,naep,usaspending,j2j,cps`; 2B `lodes,crdc,qcew,ipeds,epa,sba,edfacts,ccd,misc,research`); `data:verify-source:check`, the report and the baseline cover all 31. Each series has exactly one owner backend (`node scripts/audits/source-verify/overlap-scan.mjs` proves it statically; `claim-overlaps.json` of a `--report` run proves it on the cells). The recorder writes `mismatch-cells.jsonl` into the folder of its own run only. `compareCell` treats two numbers as exactly equal only within floating-point noise (absolute 1e-9, relative 1e-13); everything else must be explained by rounding to the served precision.
- **Recipes of every backend.** A series whose manifest entry carries `origin.recipe` (a complete recipe body without `series_id`) is a `recipe` in the ratchet, with or without `origin.backend`. Who writes it: ACS and censusds entries are derived in `lib/recipe.mjs` from the generator's declaration; BEA in `lib/bea-recipe.mjs` (from `manifest/bea-specs.json`); Urban in `lib/urban-recipe.mjs`; QWI, business (CBP, BDS, Nonemployer) and decennial in `lib/wave1c-recipe.mjs` (these keep reason `backend_pending` for the levels their backend does not reach, so a level outside a run is never counted as verified). A new backend adds its builder next to these and sets `origin.recipe` in `lib/manifest.mjs`; a series with a backend and no recipe is the non-failing gap `recipe_incomplete`.
- **Recovered origins** (`manifest/recovered-origins.json`, Wave 1D, read by `lib/recovered.mjs`). Legacy series (reason `legacy_no_lineage`) whose tier is `generator_found`, `family_documented` or `partial_evidence` are reported under the documented access class of their source (`bulk_file_not_api`, `no_api`, `no_machine_spec` or `backend_pending`, chosen from the recorded `api_or_file` text by `accessClass`); tier `unrecovered` and project-built tables stay `legacy_no_lineage`. Cell level: a scope decision `origin_not_published` is reported as `origin_not_published`, `out_of_scope` (bulk file only) as `bulk_file_not_api`; `add_rule` and `add_backend` stay `no_origin_rule_for_cell` because they are work still to do. Only the reason changes; no value is invented.
- **Sentinels per backend** (`lib/compare.mjs`, `BACKEND_SENTINEL_RULE`). A served number equal to a Census missing-data code is a `sentinel_served_as_value` mismatch in every backend. The Census backends also treat any value at or below -100,000,000 as a leaked code; BEA is listed as `exact` (codes only) because net adjustments of -$250 million are real values. `compareCell({ served, origin, backend })` selects the list; a backend not listed uses the Census rule.
- **Demographics all-race table.** `lib/adapters.mjs` passes the generator's `baseTable` as `allTable` (B12002 -> B12001, B07004 -> B07003), so the all-race row is checked against the table the generator used.
