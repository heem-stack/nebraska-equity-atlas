# Nebraska Equity Atlas Phase 1 — Foundation & Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up a fully-public Next.js 14 / USWDS portal on Cloudflare Pages backed by DuckDB-WASM streaming iter.duckdb from R2, with pre-aggregated JSON exports and a geographic crosswalk ready for Phase 2 data display.

**Architecture:** Client-side DuckDB-WASM loads iter.duckdb from Cloudflare R2 via HTTP range requests, eliminating any backend query server; pre-aggregated JSONs (canonical_extended, canonical_extended_allrace, geo_summary) are served from the same R2 bucket for fast initial page loads. Next.js 14 App Router handles SSR for static pages and CSR for interactive data components; Cloudflare Pages hosts the site for free (~$1/month total infrastructure cost).

**Tech Stack:** Next.js 14 (App Router, TypeScript), @duckdb/duckdb-wasm ^1.29.0, @cloudflare/next-on-pages, USWDS design tokens (manual CSS variables), @fontsource/public-sans, Cloudflare Pages + R2, Python 3.11 + duckdb (export scripts), wrangler CLI

**Spec:**
- Artifact `3sCsXCoD2ZL8Vkq99EVnxz` — Nebraska Equity Atlas Implementation Plan
- Artifact `FQT9mHw1JDAx2Z7xfiMaQy` — Portal Design v4.0 (Sign-In screen dropped — fully public per user decision)

## Global Constraints

- Next.js version: `^14.0.0`; App Router only, no Pages Router
- TypeScript strict mode; no Tailwind CSS; no Shadcn/ui; no @uswds/compile
- USWDS primary blue: `#005EA2`; navy: `#162E51`; gold: `#FDB81E`; ink: `#1b1b1b`; border: `#dfe1e2`
- Font: Public Sans via `@fontsource/public-sans`
- DuckDB-WASM package: `@duckdb/duckdb-wasm@^1.29.0`; singleton via `lib/db.ts`; file must start with `'use client'`
- iter.duckdb source path: `C:\Users\meeha\Desktop\State of Black Nebraska\pipeline\output\iter.duckdb`
- R2 bucket name: `iter-db`; R2 key for database: `iter.duckdb`
- R2 public URL env var: `NEXT_PUBLIC_R2_URL` (e.g. `https://pub-<id>.r2.dev`)
- No authentication, no login, no session handling, no PII collection anywhere in the codebase
- Race groups in iter.duckdb: `BLACK`, `WHITE`, `HISPANIC`, `ASIAN`, `NATIVE`, `MULTI`, `ALL`
- Geography types: `zcta` (592), `tract` (553), `city`, `county`, `cbsa`
- Cloudflare adapter: `@cloudflare/next-on-pages`; `compatibility_date = "2024-09-23"`
- Project directory: `C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas\`

## Review Focus

1. **DuckDB-WASM first query before initialization completes** — a query issued before `instantiate()` and the DB file attachment resolve returns a runtime error; `getDb()` must await both; pinned in Task 2 test `test_db_is_client_only`.
2. **R2 CORS blocking browser fetch** — if the R2 bucket lacks CORS headers for the Pages origin, all DuckDB-WASM fetches fail silently with no meaningful error; pinned in Task 7 Step 3 (curl CORS header verification).
3. **DuckDB-WASM imported in a Server Component** — importing `lib/db.ts` in any server component causes a build error; file must begin with `'use client'`; pinned in Task 2 test `test_db_is_client_only`.
4. **Crosswalk JSON missing ZCTAs** — a crosswalk with fewer than 592 entries silently drops geographies from Phase 2 search; pinned in Task 5 test `test_crosswalk_zcta_count`.
5. **Export script column alias mismatch** — if SQL aliases in `export_prebuilt_json.py` don't match `IndicatorRow` fields (`indicator_id`, `domain`, `geography_id`, `race_group`, `value`, `year`), Phase 2 data loads return empty arrays silently; pinned in Task 4 test `test_canonical_extended_schema`.

---

## File Map

```
nebraska-equity-atlas/
├── app/
│   ├── layout.tsx              — root layout, imports globals.css, <html lang="en">
│   ├── page.tsx                — home placeholder
│   └── globals.css             — CSS custom properties (USWDS tokens) + Public Sans import
├── lib/
│   ├── tokens.ts               — USWDS token constants (TS), re-exported for use in components
│   ├── db.ts                   — DuckDB-WASM singleton ('use client'), exports getDb()
│   ├── queries.ts              — 4 query functions ('use client'), imports getDb()
│   └── types.ts                — IndicatorRow, EquityGapRow type definitions
├── public/
│   └── data/
│       ├── canonical_extended.json         — race-stratified indicators (non-ALL)
│       ├── canonical_extended_allrace.json — total-population indicators (ALL)
│       ├── geo_summary.json               — geography metadata
│       └── geo_crosswalk.json             — 592 ZCTAs + 553 tracts + cities/counties/CBSAs
├── scripts/
│   ├── export_prebuilt_json.py — exports 3 JSON summaries from iter.duckdb
│   ├── test_export.py          — schema assertions for exported JSONs
│   ├── test_crosswalk.py       — ZCTA count assertion
│   └── upload_to_r2.sh         — wrangler r2 object put for all 5 files
├── __tests__/
│   ├── tokens.test.ts
│   ├── db.test.ts
│   └── queries.test.ts
├── docs/superpowers/plans/
│   └── 2026-12-04-phase1-foundation.md   (this file)
├── next.config.js              — @cloudflare/next-on-pages setupDevPlatform
├── wrangler.toml               — Pages config + R2 binding
└── .env.local.example          — NEXT_PUBLIC_R2_URL + 3 API key slots
```

---

### Task 1: Next.js 14 Scaffold + USWDS Tokens

**Files:**
- Create: `package.json`, `tsconfig.json`, `app/layout.tsx`, `app/page.tsx`, `app/globals.css`, `lib/tokens.ts`
- Test: `__tests__/tokens.test.ts`

**Interfaces:**
- Produces: `TOKENS` (default export from `lib/tokens.ts`) — `{ colors: { primary: string; navy: string; gold: string; ink: string; border: string }; fonts: { body: string } }` — consumed by any task writing inline styles or CSS variables.

- [ ] **Step 1: Write failing test for token values**

```ts
// __tests__/tokens.test.ts
import TOKENS from '../lib/tokens';
test('USWDS primary blue', () => expect(TOKENS.colors.primary).toBe('#005EA2'));
test('USWDS navy', () => expect(TOKENS.colors.navy).toBe('#162E51'));
test('USWDS gold', () => expect(TOKENS.colors.gold).toBe('#FDB81E'));
test('USWDS ink', () => expect(TOKENS.colors.ink).toBe('#1b1b1b'));
test('USWDS border', () => expect(TOKENS.colors.border).toBe('#dfe1e2'));
test('font family', () => expect(TOKENS.fonts.body).toBe("'Public Sans', sans-serif"));
```

- [ ] **Step 2: Run test to verify it fails**

```powershell
npx jest __tests__/tokens.test.ts
```
Expected: FAIL — "Cannot find module '../lib/tokens'"

- [ ] **Step 3: Scaffold Next.js 14 project**

From `C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas\`:
```powershell
npx create-next-app@14 . --typescript --no-tailwind --app --no-src-dir --no-import-alias
npm install @fontsource/public-sans @duckdb/duckdb-wasm@^1.29.0
npm install -D jest @types/jest ts-jest jest-environment-jsdom
git init && git add . && git commit -m "chore: initial Next.js 14 App Router scaffold"
```

- [ ] **Step 4: Write `lib/tokens.ts`**

Export default `TOKENS` with exact hex values from Global Constraints. `fonts.body` must equal `"'Public Sans', sans-serif"`.

- [ ] **Step 5: Write `app/globals.css`**

Define CSS custom properties: `--color-primary: #005EA2`, `--color-navy: #162E51`, `--color-gold: #FDB81E`, `--color-ink: #1b1b1b`, `--color-border: #dfe1e2`, `--font-body: 'Public Sans', sans-serif`. First line: `@import '@fontsource/public-sans';`. Apply `font-family: var(--font-body)` to `body`.

- [ ] **Step 6: Write `app/layout.tsx`**

Imports `./globals.css`. Returns `<html lang="en"><body>{children}</body></html>`. No auth wrappers, no context providers.

- [ ] **Step 7: Write `app/page.tsx`**

```tsx
export default function Home() {
  return <main className="usa-section"><h1 className="usa-prose">Nebraska Equity Atlas</h1></main>;
}
```

- [ ] **Step 8: Run tests**

```powershell
npx jest __tests__/tokens.test.ts
```
Expected: PASS (6 tests)

- [ ] **Step 9: Spot-check dev server**

```powershell
npm run dev
```
Expected: page at http://localhost:3000 shows "Nebraska Equity Atlas" in Public Sans.

- [ ] **Step 10: Commit**

```powershell
git add lib/tokens.ts app/ __tests__/tokens.test.ts
git commit -m "feat: USWDS design tokens and root layout"
```

---

### Task 2: DuckDB-WASM Singleton

**Files:**
- Create: `lib/db.ts`
- Test: `__tests__/db.test.ts`

**Interfaces:**
- Consumes: `NEXT_PUBLIC_R2_URL` env var
- Produces: `getDb(): Promise<AsyncDuckDBConnection>` — returns a live DuckDB-WASM connection; subsequent calls return the cached connection; consumed by Task 3.

- [ ] **Step 1: Write failing test**

```ts
// __tests__/db.test.ts
import { readFileSync } from 'fs';
test('test_db_is_client_only', () => {
  const src = readFileSync('lib/db.ts', 'utf8');
  expect(src.startsWith("'use client'")).toBe(true);
});
test('test_db_exports_getDb', () => {
  const src = readFileSync('lib/db.ts', 'utf8');
  expect(src).toContain('export async function getDb');
});
```

- [ ] **Step 2: Run test to verify it fails**

```powershell
npx jest __tests__/db.test.ts
```
Expected: FAIL — "Cannot find module '../lib/db'"

- [ ] **Step 3: Write `lib/db.ts`**

File begins with `'use client'`. Module-level `let _conn: AsyncDuckDBConnection | null = null`. `getDb()`: if `_conn` is set, return it. Otherwise: call `selectBundle(await duckdb.selectBundle(MANUAL_BUNDLES))`, `new duckdb.AsyncDuckDB(logger, worker)`, `await db.instantiate(bundle.mainModule, bundle.pthreadWorker)`, `await db.registerFileURL('iter.duckdb', process.env.NEXT_PUBLIC_R2_URL + '/iter.duckdb', duckdb.DuckDBDataProtocol.HTTP, false)`, `await db.open({ path: 'iter.duckdb' })`, `_conn = await db.connect()`. Use `MANUAL_BUNDLES` with paths from `@duckdb/duckdb-wasm/dist/`.

- [ ] **Step 4: Run tests**

```powershell
npx jest __tests__/db.test.ts
```
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```powershell
git add lib/db.ts __tests__/db.test.ts
git commit -m "feat: DuckDB-WASM singleton loading iter.duckdb from R2"
```

---

### Task 3: Query Layer

**Files:**
- Create: `lib/types.ts`
- Create: `lib/queries.ts`
- Test: `__tests__/queries.test.ts`

**Interfaces:**
- Consumes: `getDb()` from `lib/db.ts`
- Produces:
  - `type IndicatorRow = { indicator_id: string; domain: string; geography_id: string; race_group: string; value: number | null; year: number }`
  - `type EquityGapRow = { indicator_id: string; gap_score: number; white_value: number | null; black_value: number | null }`
  - `queryByGeography(geoId: string, geoType: 'zcta' | 'tract' | 'city'): Promise<IndicatorRow[]>`
  - `queryByRaceGroup(raceGroup: string): Promise<IndicatorRow[]>`
  - `queryByDomain(domain: string): Promise<IndicatorRow[]>`
  - `queryEquityGapScore(geoId: string): Promise<EquityGapRow[]>`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/queries.test.ts
import { readFileSync } from 'fs';
test('test_query_signatures_present', () => {
  const src = readFileSync('lib/queries.ts', 'utf8');
  expect(src).toContain('queryByGeography');
  expect(src).toContain('queryByRaceGroup');
  expect(src).toContain('queryByDomain');
  expect(src).toContain('queryEquityGapScore');
});
test('test_queries_is_client_only', () => {
  const src = readFileSync('lib/queries.ts', 'utf8');
  expect(src.startsWith("'use client'")).toBe(true);
});
test('test_indicator_row_fields', () => {
  const src = readFileSync('lib/types.ts', 'utf8');
  ['indicator_id', 'domain', 'geography_id', 'race_group', 'value', 'year',
   'IndicatorRow', 'EquityGapRow', 'gap_score', 'white_value', 'black_value'
  ].forEach(f => expect(src).toContain(f));
});
```

- [ ] **Step 2: Run tests to verify they fail**

```powershell
npx jest __tests__/queries.test.ts
```
Expected: FAIL

- [ ] **Step 3: Write `lib/types.ts`**

Export `IndicatorRow` and `EquityGapRow` with exact field names from the Interfaces block. `value` and `white_value` and `black_value` are `number | null`.

- [ ] **Step 4: Write `lib/queries.ts`**

File begins with `'use client'`. Each function: `const conn = await getDb()`, then `const result = await conn.query(sql)`. Map `result.toArray()` to the return type. SQL table target: `canonical_extended` for all indicator queries.
- `queryByGeography`: `WHERE geography_id = $1 AND geography_type = $2`
- `queryByRaceGroup`: `WHERE race_group = $1`
- `queryByDomain`: `WHERE domain = $1`
- `queryEquityGapScore`: self-join or pivot on `race_group` to compute `white_value - black_value` per `indicator_id` at `geography_id = $1`

> Note: verify the exact table name against iter.duckdb before writing SQL — run `.tables` in a quick DuckDB session on the local file; use whatever name the crosswalk and canonical tables are actually called.

- [ ] **Step 5: Run tests**

```powershell
npx jest __tests__/queries.test.ts
```
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```powershell
git add lib/types.ts lib/queries.ts __tests__/queries.test.ts
git commit -m "feat: DuckDB-WASM query layer (queryByGeography, RaceGroup, Domain, EquityGap)"
```

---

### Task 4: Pre-Aggregated JSON Export Script

**Files:**
- Create: `scripts/export_prebuilt_json.py`
- Create: `scripts/test_export.py`
- Output: `public/data/canonical_extended.json`, `public/data/canonical_extended_allrace.json`, `public/data/geo_summary.json`

**Interfaces:**
- Consumes: `C:\Users\meeha\Desktop\State of Black Nebraska\pipeline\output\iter.duckdb`
- Produces: JSON arrays at `public/data/`; canonical files have columns matching `IndicatorRow`; geo_summary has `{ geography_id, geography_type, name, population }`

- [ ] **Step 1: Write failing schema test**

```python
# scripts/test_export.py
import json, os, sys

def test_canonical_extended_schema():
    path = "public/data/canonical_extended.json"
    assert os.path.exists(path), f"Missing {path}"
    rows = json.loads(open(path).read())
    assert len(rows) > 0, "Empty file"
    row = rows[0]
    for f in ("indicator_id", "domain", "geography_id", "race_group", "value", "year"):
        assert f in row, f"Missing field: {f}"

if __name__ == "__main__":
    test_canonical_extended_schema()
    print("PASS")
```

```powershell
python scripts/test_export.py
```
Expected: FAIL — "Missing public/data/canonical_extended.json"

- [ ] **Step 2: Write `scripts/export_prebuilt_json.py`**

```python
import sys, json, duckdb, pathlib
DB = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\meeha\Desktop\State of Black Nebraska\pipeline\output\iter.duckdb"
OUT = pathlib.Path("public/data"); OUT.mkdir(parents=True, exist_ok=True)
con = duckdb.connect(DB, read_only=True)
```
Runs three queries (verify table names against `.tables` first):
1. `canonical_extended.json`: `SELECT indicator_id, domain, geography_id, geography_type, race_group, CAST(value AS DOUBLE) AS value, year FROM canonical_extended WHERE race_group != 'ALL'`
2. `canonical_extended_allrace.json`: same with `race_group = 'ALL'`
3. `geo_summary.json`: `SELECT geography_id, geography_type, name, population FROM geo_crosswalk`

Each: `rows = con.execute(sql).fetchdf().to_dict(orient='records')`, then `json.dump(rows, open(OUT / "name.json", "w"))`.

- [ ] **Step 3: Run export script**

```powershell
python scripts/export_prebuilt_json.py
```
Expected: three JSON files created in `public/data/`.

- [ ] **Step 4: Run schema test**

```powershell
python scripts/test_export.py
```
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add scripts/export_prebuilt_json.py scripts/test_export.py public/data/canonical_extended.json public/data/canonical_extended_allrace.json public/data/geo_summary.json
git commit -m "feat: pre-aggregated JSON exports from iter.duckdb for R2 fast-load"
```

---

### Task 5: Geographic Crosswalk JSON

**Files:**
- Modify: `scripts/export_prebuilt_json.py` (add crosswalk export)
- Create: `scripts/test_crosswalk.py`
- Output: `public/data/geo_crosswalk.json`

**Interfaces:**
- Consumes: iter.duckdb geo_crosswalk table
- Produces: `public/data/geo_crosswalk.json` — array of `{ geography_id, geography_type, name, parent_county, parent_cbsa }`; must contain ≥592 rows with `geography_type = "zcta"` and ≥553 rows with `geography_type = "tract"`

- [ ] **Step 1: Write failing test**

```python
# scripts/test_crosswalk.py
import json
def test_crosswalk_zcta_count():
    rows = json.loads(open("public/data/geo_crosswalk.json").read())
    zctas = [r for r in rows if r.get("geography_type") == "zcta"]
    assert len(zctas) >= 592, f"Expected ≥592 ZCTAs, got {len(zctas)}"

def test_crosswalk_tract_count():
    rows = json.loads(open("public/data/geo_crosswalk.json").read())
    tracts = [r for r in rows if r.get("geography_type") == "tract"]
    assert len(tracts) >= 553, f"Expected ≥553 tracts, got {len(tracts)}"

if __name__ == "__main__":
    test_crosswalk_zcta_count()
    test_crosswalk_tract_count()
    print("PASS")
```

```powershell
python scripts/test_crosswalk.py
```
Expected: FAIL — file does not exist

- [ ] **Step 2: Add crosswalk export to `scripts/export_prebuilt_json.py`**

Add query:
```sql
SELECT geography_id, geography_type, name, parent_county, parent_cbsa
FROM geo_crosswalk
ORDER BY geography_type, geography_id
```
Write to `public/data/geo_crosswalk.json`.

- [ ] **Step 3: Re-run export script**

```powershell
python scripts/export_prebuilt_json.py
```

- [ ] **Step 4: Run crosswalk test**

```powershell
python scripts/test_crosswalk.py
```
Expected: PASS (≥592 ZCTAs, ≥553 tracts)

- [ ] **Step 5: Commit**

```powershell
git add public/data/geo_crosswalk.json scripts/test_crosswalk.py scripts/export_prebuilt_json.py
git commit -m "feat: geographic crosswalk JSON (592 ZCTAs, 553 tracts)"
```

---

### Task 6: Cloudflare Deployment Config

**Files:**
- Modify: `next.config.js`
- Create: `wrangler.toml`
- Create: `.env.local.example`

**Interfaces:**
- Produces: `wrangler.toml` — name `nebraska-equity-atlas`, compatibility_date `2024-09-23`, R2 binding for `iter-db`; `next.config.js` — dev-platform setup with `@cloudflare/next-on-pages/next-dev`

- [ ] **Step 1: Install Cloudflare adapter and wrangler**

```powershell
npm install -D @cloudflare/next-on-pages wrangler
```

- [ ] **Step 2: Write `wrangler.toml`**

```toml
name = "nebraska-equity-atlas"
compatibility_date = "2024-09-23"
pages_build_output_dir = ".vercel/output/static"

[[r2_buckets]]
binding = "ITER_DB"
bucket_name = "iter-db"
```

- [ ] **Step 3: Write `next.config.js`**

```js
// @ts-check
const { setupDevPlatform } = process.env.NODE_ENV === 'development'
  ? require('@cloudflare/next-on-pages/next-dev')
  : { setupDevPlatform: async () => {} };

/** @type {import('next').NextConfig} */
const nextConfig = { reactStrictMode: true };

(async () => { await setupDevPlatform(); })();
module.exports = nextConfig;
```

- [ ] **Step 4: Write `.env.local.example`**

```
# Cloudflare R2 public URL for iter.duckdb
NEXT_PUBLIC_R2_URL=https://pub-<your-account-id>.r2.dev

# Optional API keys (not used in Phase 1)
CENSUS_API_KEY=
DATA_GOV_API_KEY=
LEGISCAN_API_KEY=
```

- [ ] **Step 5: Verify build output**

```powershell
npx @cloudflare/next-on-pages
```
Expected: build to `.vercel/output/` completes without error.

- [ ] **Step 6: Commit**

```powershell
git add next.config.js wrangler.toml .env.local.example
git commit -m "feat: Cloudflare Pages deployment config with R2 bucket binding"
```

---

### Task 7: R2 Bucket, CORS, and Upload Script

**Files:**
- Create: `scripts/upload_to_r2.sh`
- Create: `scripts/r2_cors.json`
- Action: Create R2 bucket `iter-db` via Cloudflare Developer Platform connector
- Action: Set CORS policy on `iter-db`

**Interfaces:**
- Consumes: wrangler CLI, Cloudflare account, all files from `public/data/`, iter.duckdb at source path
- Produces: R2 bucket `iter-db` live with CORS; iter.duckdb + 4 JSONs uploaded and publicly accessible

- [ ] **Step 1: Create R2 bucket `iter-db`**

Use Cloudflare Developer Platform connector `r2_bucket_create` with `name = "iter-db"`. Verify with `r2_bucket_get`.

- [ ] **Step 2: Enable public access for `iter-db`**

In Cloudflare Dashboard → R2 → iter-db → Settings → Public Access → Allow Access. Copy the public URL to `.env.local` as `NEXT_PUBLIC_R2_URL`.

> **Manual step** — requires Cloudflare Dashboard. The R2 public URL will look like `https://pub-<32-char-id>.r2.dev`.

- [ ] **Step 3: Write `scripts/r2_cors.json`**

```json
[{
  "AllowedOrigins": ["https://*.pages.dev", "http://localhost:3000", "http://localhost:*"],
  "AllowedMethods": ["GET", "HEAD"],
  "AllowedHeaders": ["*"],
  "MaxAgeSeconds": 3600
}]
```

- [ ] **Step 4: Apply CORS policy**

```powershell
npx wrangler r2 bucket cors set iter-db --file scripts/r2_cors.json
```
Expected: "Successfully set CORS configuration"

- [ ] **Step 5: Verify CORS response header**

```powershell
curl -I -H "Origin: http://localhost:3000" https://pub-<id>.r2.dev/iter.duckdb
```
Expected: `access-control-allow-origin: http://localhost:3000` present in response.

- [ ] **Step 6: Write `scripts/upload_to_r2.sh`**

```bash
#!/usr/bin/env bash
set -e
DB_PATH="C:/Users/meeha/Desktop/State of Black Nebraska/pipeline/output/iter.duckdb"
npx wrangler r2 object put iter-db/iter.duckdb --file "$DB_PATH"
npx wrangler r2 object put iter-db/canonical_extended.json --file public/data/canonical_extended.json
npx wrangler r2 object put iter-db/canonical_extended_allrace.json --file public/data/canonical_extended_allrace.json
npx wrangler r2 object put iter-db/geo_summary.json --file public/data/geo_summary.json
npx wrangler r2 object put iter-db/geo_crosswalk.json --file public/data/geo_crosswalk.json
echo "All 5 files uploaded to iter-db."
```

- [ ] **Step 7: Run upload script**

```powershell
bash scripts/upload_to_r2.sh
```
Expected: 5 wrangler uploads complete, final line "All 5 files uploaded to iter-db."

- [ ] **Step 8: Verify iter.duckdb is publicly accessible**

```powershell
curl -I "$NEXT_PUBLIC_R2_URL/iter.duckdb"
```
Expected: `HTTP/2 200`, `content-length` matches the size of `iter.duckdb` on disk.

- [ ] **Step 9: Commit**

```powershell
git add scripts/upload_to_r2.sh scripts/r2_cors.json
git commit -m "feat: R2 CORS config and upload script for iter.duckdb + JSON exports"
```

---

## Manual Steps Required from You

Two steps in this plan require your Cloudflare credentials or GitHub access:

**A — R2 public URL** (before Task 7 Step 2):
- Cloudflare Dashboard → R2 → iter-db → Settings → Public Access → Allow Access
- Copy the `https://pub-<id>.r2.dev` URL into `.env.local` as `NEXT_PUBLIC_R2_URL`

**B — Connect GitHub repo to Cloudflare Pages** (after all tasks complete):
- Create a GitHub repo for `nebraska-equity-atlas` and push this branch
- Cloudflare Dashboard → Pages → Create Project → Connect to Git → select the repo
- Framework preset: `Next.js`, Build command: `npx @cloudflare/next-on-pages`, Output: `.vercel/output/static`
- Add env var `NEXT_PUBLIC_R2_URL` in Pages project settings

---

## Phase 1 Done When

- `npx jest` passes all tests (tokens, db, queries)
- `python scripts/test_export.py && python scripts/test_crosswalk.py` pass
- `npx @cloudflare/next-on-pages` builds without error
- `curl -I $NEXT_PUBLIC_R2_URL/iter.duckdb` returns HTTP 200 with correct content-length
- R2 CORS headers present on a preflight from localhost:3000
- All 7 commits on main; ready for Phase 2 (data display components)
