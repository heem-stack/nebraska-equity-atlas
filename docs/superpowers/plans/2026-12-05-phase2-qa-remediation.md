# Nebraska Equity Atlas Phase 2 — QA Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve all remaining P2 and P3 findings from `docs/qa-report-2026-12-05.md`: data layer cleanup, error/loading resilience, MapLibre interactive map, .docx grant export, and CSS design token alignment.

**Architecture:** Next.js 14 App Router with `export const runtime = 'edge'` on every page, deployed to Cloudflare Pages via `@cloudflare/next-on-pages@1.13.16`. All interactive components require `'use client'` as the first line. Data is served from static JSON files in `public/data/` imported at build time — this is the confirmed active data path; R2 live DuckDB is a future Phase 3 concern and `lib/queries.ts` functions are dead code targeting a schema that does not match the actual data files.

**Tech Stack:** Next.js 14, TypeScript, React 18, DuckDB-WASM 1.29, maplibre-gl (to install), docx (to install), @cloudflare/next-on-pages 1.13.16, Jest 29 + ts-jest

**Spec:** `docs/qa-report-2026-12-05.md`

## Global Constraints

- Every page file exports `export const runtime = 'edge'`; never remove this
- All interactive components require `'use client'` as the first line before imports
- CSS variables currently use `--color-*` naming (renamed to `--g-*` in Task 6; Tasks 1–5 use existing names)
- No `console.log` statements in production files
- No string interpolation in SQL; use `escapeString()` from `lib/queries.ts`
- Commit message ends with: `Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>`
- Tests live in `__tests__/` to match `jest.config.js` testMatch pattern: `**/__tests__/**/*.test.ts`
- Jest config uses `ts-jest` preset and `jest-environment-jsdom`
- Working directory: `C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas`

## Review Focus

1. **MapLibre SSR on Cloudflare edge**: `components/nebraska-map.tsx` imports `maplibre-gl` which references `window`/`document` at module load. Even with `'use client'`, the edge runtime may evaluate the import. Task 4 Step 4 must add an explicit `typeof window === 'undefined'` early-return guard AND use `next/dynamic` with `ssr: false` at the call site in `app/search/page.tsx`.
2. **docx Packer.toBlob in jsdom**: `Packer.toBlob()` calls the browser's `Blob` constructor internally. In jsdom (the Jest test environment) `Blob` is available but its behavior differs from the browser. Task 5 Step 2 adds an `instanceof Blob` assertion and a size check to catch silent failures.
3. **CSS token rename coverage**: 184 occurrences of `var(--color-` exist in the codebase; a single missed rename silently degrades to the CSS variable's fallback color (transparent or unset). Task 6 Step 7 runs a grep to confirm zero `var(--color-` remain after the rename.
4. **Error boundary re-render loop**: `app/error.tsx` calls `reset()` on a button click; if the error source has not changed, clicking Reset triggers the error again immediately. Task 2 Step 1 debounces the Reset button with a 3-second `useState` lockout.
5. **Loading skeleton height flash**: `app/*/loading.tsx` skeletons must use `min-height` matching the page content area or the layout shifts when data loads fast. Task 3 Step 1 sets `.skeleton { min-height: 400px }`.

---

## Phase 1 — Foundation

### Task 1: Data Access Layer + Test Infrastructure

**Purpose:** Create `lib/data.ts` as the canonical static-JSON accessor, mark `lib/queries.ts` as internal dead code, fix jest config so the three existing root-level test files are discovered, and add a test for the new accessors.

**Files:**
- Create: `lib/data.ts`
- Modify: `lib/queries.ts` (add `@internal` comment at top; already has schema-mismatch comment from P0 fix)
- Modify: `jest.config.js` (add root-level test match patterns)
- Modify: `app/results/page.tsx` (use `getAllRaceRows()` instead of direct JSON import)
- Modify: `app/downloads/page.tsx` (same change)
- Create: `__tests__/data.test.ts`

**Interfaces:**
- Produces:
  ```typescript
  // lib/data.ts
  export type GeoCrosswalkEntry = {
    geography_id: string;
    geography_type: string;
    name: string;
    parent_county: string;
    parent_cbsa: string;
  };
  export function getAllRaceRows(): IndicatorRow[]
  export function getGeoCrosswalk(): GeoCrosswalkEntry[]
  ```
- Consumes: `IndicatorRow` from `lib/types.ts`

---

- [ ] **Step 1: Fix jest config to discover existing root-level tests**

  Modify `jest.config.js` — change the `testMatch` array to:
  ```js
  testMatch: [
    '**/__tests__/**/*.test.ts',
    '**/__tests__/**/*.test.tsx',
    '**/*.test.ts',
    '**/*.test.tsx',
  ],
  ```

  Run: `npx jest --listTests`
  Expected: output includes `db.test.ts`, `queries.test.ts`, `tokens.test.ts`

- [ ] **Step 2: Run existing tests to confirm baseline**

  Run: `npx jest`
  Expected: all existing tests PASS (baseline green before new code)

- [ ] **Step 3: Write failing test for `lib/data.ts`**

  Create `__tests__/data.test.ts`:
  ```typescript
  import { getAllRaceRows, getGeoCrosswalk } from '../lib/data';
  import type { GeoCrosswalkEntry } from '../lib/data';

  test('getAllRaceRows returns non-empty IndicatorRow array', () => {
    const rows = getAllRaceRows();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toHaveProperty('indicator_id');
    expect(rows[0]).toHaveProperty('domain');
    expect(rows[0]).toHaveProperty('race_group');
  });

  test('getGeoCrosswalk returns ZCTA entries with required fields', () => {
    const entries = getGeoCrosswalk();
    expect(entries.length).toBeGreaterThan(0);
    const e = entries[0] as GeoCrosswalkEntry;
    expect(e).toHaveProperty('geography_id');
    expect(e).toHaveProperty('geography_type');
    expect(e).toHaveProperty('name');
  });
  ```

  Run: `npx jest __tests__/data.test.ts`
  Expected: FAIL — `Cannot find module '../lib/data'`

- [ ] **Step 4: Implement `lib/data.ts`**

  Import `canonical_extended_allrace.json` from `@/public/data/canonical_extended_allrace.json` and cast it to `IndicatorRow[]` for `getAllRaceRows()`. Import `geo_crosswalk.json` from `@/public/data/geo_crosswalk.json` and cast to `GeoCrosswalkEntry[]` for `getGeoCrosswalk()`. Export the `GeoCrosswalkEntry` type. No runtime logic — just typed casts over static JSON.

  Run: `npx jest __tests__/data.test.ts`
  Expected: 2 tests PASS

- [ ] **Step 5: Mark `lib/queries.ts` as internal**

  Prepend `// @internal — NOT called by any page. Targets iter.duckdb schema (future).` above the existing `'use client'` line. No code change.

- [ ] **Step 6: Update pages to use `lib/data.ts`**

  In `app/results/page.tsx`: replace `import canonicalAllrace from '@/public/data/canonical_extended_allrace.json'` with `import { getAllRaceRows } from '@/lib/data'`. Replace `const ALL_ROWS = canonicalAllrace as IndicatorRow[]` with `const ALL_ROWS = getAllRaceRows()`.

  Apply the same change in `app/downloads/page.tsx` if it imports the JSON directly.

  Run: `npx next build 2>&1 | Select-String -Pattern "error|Error" | head -5`
  Expected: no TypeScript errors; build succeeds

- [ ] **Step 7: Commit**

  ```powershell
  git add jest.config.js lib/data.ts lib/queries.ts app/results/page.tsx app/downloads/page.tsx __tests__/data.test.ts
  git commit -m "feat: add lib/data.ts static JSON accessors; fix jest testMatch; mark queries.ts as internal

  Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
  ```

---

### Task 2: Error Boundaries

**Purpose:** Prevent unhandled errors from showing a blank white page. Add `app/error.tsx` (per-segment error UI with debounced reset) and `app/global-error.tsx` (full-page fallback).

**Files:**
- Create: `app/error.tsx`
- Create: `app/global-error.tsx`

**Interfaces:**
- Consumes: Next.js App Router error boundary props `{ error: Error & { digest?: string }; reset: () => void }`
- Note: error boundaries MUST NOT have `export const runtime = 'edge'` — Next.js error components cannot use the edge runtime

---

- [ ] **Step 1: Create `app/error.tsx`**

  `'use client'` component (first line, before imports). Props: `{ error: Error & { digest?: string }; reset: () => void }`.

  Implement a 3-second Reset debounce using `useState<boolean>` for `locked`. On mount, `useEffect(() => { setLocked(false) }, [error])` so the button re-enables when a new error arrives. The Reset button is `disabled={locked}` and `onClick` sets `locked = true`, calls `reset()`, then `setTimeout(() => setLocked(false), 3000)`.

  Render: `<main>` with `.page-header` → `.page-header__inner` containing `<h1>Something went wrong</h1>` and `<p className="page-header__lead">{error.message.slice(0, 200)}</p>`. Below: `.container` with a "Try again" button (`btn btn--primary`, debounced) and a `<Link href="/">` with class `btn btn--outline`.

  Do NOT add `export const runtime = 'edge'`.

- [ ] **Step 2: Create `app/global-error.tsx`**

  Same `'use client'` pattern. Must wrap content in `<html lang="en"><body>...</body></html>` (Next.js requirement for global-error). Same heading, message, and Reset+Home buttons as `error.tsx`. Same debounce logic.

- [ ] **Step 3: Verify build**

  Run: `npx next build 2>&1 | Select-String "error|Error|✓" | head -10`
  Expected: build succeeds; `app/error.tsx` and `app/global-error.tsx` appear in output

- [ ] **Step 4: Commit**

  ```powershell
  git add app/error.tsx app/global-error.tsx
  git commit -m "feat: add error boundaries (app/error.tsx, app/global-error.tsx) with debounced reset

  Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
  ```

---

### Task 3: Loading Skeletons

**Purpose:** Eliminate blank flashes on data-heavy pages. Add a reusable shimmer skeleton component and wire it into Results, Downloads, and Analyze via Next.js `loading.tsx` files.

**Files:**
- Create: `components/page-skeleton.tsx`
- Modify: `app/globals.css` (append skeleton CSS rules)
- Create: `app/results/loading.tsx`
- Create: `app/downloads/loading.tsx`
- Create: `app/analyze/loading.tsx`

**Interfaces:**
- Produces: `export default function PageSkeleton({ rows?: number }: { rows?: number }): JSX.Element`
- `rows` defaults to 6; renders alternating wide/medium shimmer bars

---

- [ ] **Step 1: Append skeleton CSS to `app/globals.css`**

  Append these rules at the end of the file:
  ```css
  .skeleton {
    width: 100%;
    min-height: 400px;
    padding: var(--space-6, 2rem) 0;
  }
  .skeleton-block {
    height: 1.2rem;
    border-radius: 4px;
    background: linear-gradient(
      90deg,
      var(--color-bg-light) 25%,
      var(--color-border) 50%,
      var(--color-bg-light) 75%
    );
    background-size: 200% 100%;
    animation: skeleton-shimmer 1.4s infinite;
    margin-bottom: 1rem;
  }
  @keyframes skeleton-shimmer {
    0%   { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  .skeleton-block--title  { height: 2rem; width: 55%; margin-bottom: 1.5rem; }
  .skeleton-block--wide   { width: 100%; }
  .skeleton-block--med    { width: 65%; }
  .skeleton-block--narrow { width: 40%; }
  ```

- [ ] **Step 2: Create `components/page-skeleton.tsx`**

  Server component (no `'use client'`). Props: `{ rows?: number }` (default 6).

  Render: `<div className="container skeleton">` containing one `<div className="skeleton-block skeleton-block--title" />` followed by `rows` divs alternating between `skeleton-block--wide` (even index) and `skeleton-block--med` (odd index).

- [ ] **Step 3: Create `app/results/loading.tsx`**

  ```tsx
  export const runtime = 'edge';
  import PageSkeleton from '@/components/page-skeleton';
  export default function Loading() {
    return <PageSkeleton rows={8} />;
  }
  ```

- [ ] **Step 4: Create `app/downloads/loading.tsx` and `app/analyze/loading.tsx`**

  Same pattern as Step 3: `runtime = 'edge'`, import `PageSkeleton`, export default `Loading()` with `rows={6}`.

- [ ] **Step 5: Verify build**

  Run: `npx next build 2>&1 | Select-String "loading" | head -5`
  Expected: loading.tsx files appear in the build output

- [ ] **Step 6: Commit**

  ```powershell
  git add components/page-skeleton.tsx app/globals.css app/results/loading.tsx app/downloads/loading.tsx app/analyze/loading.tsx
  git commit -m "feat: add loading skeletons for Results, Downloads, Analyze pages

  Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
  ```

---

## Phase 2 — Feature Completion

### Task 4: MapLibre Interactive Nebraska County Map

**Purpose:** Add a client-side MapLibre GL JS county map to the Search page. Clicking a county navigates to `/results?geo={county name}`.

**Files:**
- Modify: `package.json` (add `maplibre-gl`)
- Modify: `next.config.js` (add `transpilePackages: ['maplibre-gl']`)
- Create: `public/data/nebraska-counties.geojson`
- Create: `components/nebraska-map.tsx`
- Modify: `app/search/page.tsx` (add map below ZipSearch)

**Interfaces:**
- Produces: `export default function NebraskaMap(): JSX.Element | null`
- Consumes: `useRouter` from `next/navigation`; GeoJSON features must have `properties.NAME` (county name e.g. `"Douglas County"`) or `properties.NAMELSAD`

---

- [ ] **Step 1: Install `maplibre-gl`**

  ```powershell
  npm install maplibre-gl
  ```

  Verify `package.json` now lists `"maplibre-gl"` in dependencies.

- [ ] **Step 2: Update `next.config.js`**

  Add `transpilePackages: ['maplibre-gl'],` to the `nextConfig` object (at the same level as `reactStrictMode`).

- [ ] **Step 3: Source and save Nebraska counties GeoJSON**

  Download a Nebraska county GeoJSON from a public-domain source (US Census Bureau TIGER simplified county boundaries or equivalent). The file must be a valid GeoJSON `FeatureCollection` with 93 features (Nebraska has 93 counties). Each feature's `properties` object must include a `NAME` field (e.g. `"Douglas"`) or `NAMELSAD` (e.g. `"Douglas County"`).

  Save as `public/data/nebraska-counties.geojson`.

  Verify: `node -e "const d=require('./public/data/nebraska-counties.geojson'); console.log(d.features.length, Object.keys(d.features[0].properties))"`
  Expected: `93` and a properties list that includes `NAME` or `NAMELSAD`

- [ ] **Step 4: Create `components/nebraska-map.tsx`**

  First line: `'use client'`

  Imports: `maplibre-gl`, `import 'maplibre-gl/dist/maplibre-gl.css'`, `useRef`, `useEffect` from `react`, `useRouter` from `next/navigation`.

  Add early-return SSR guard: `if (typeof window === 'undefined') return null;` inside the component body before the ref/effect setup.

  Container: `<div ref={containerRef} style={{ height: 420, width: '100%' }} />`.

  `useEffect` initialization:
  - Create `new maplibregl.Map({ container: containerRef.current, style: 'https://demotiles.maplibre.org/style.json', bounds: [[-104.1, 39.9], [-95.3, 43.0]], fitBoundsOptions: { padding: 20 } })`
  - On `'load'` event: add source `'ne-counties'` from `/data/nebraska-counties.geojson`; add fill layer `'ne-counties-fill'` with `fill-color: '#005EA2'` and `fill-opacity: 0.15`; add line layer `'ne-counties-line'` with `line-color: '#162E51'` and `line-width: 1`
  - On `'click'` on `'ne-counties-fill'`: get the feature's `NAME` (or `NAMELSAD`) from `e.features[0].properties`; call `router.push('/results?geo=' + encodeURIComponent(name))`
  - On `mouseenter`/`mouseleave` for `'ne-counties-fill'`: set `map.getCanvas().style.cursor = 'pointer'` / `''`
  - Cleanup: return `() => map.remove()`

- [ ] **Step 5: Add `<NebraskaMap />` to `app/search/page.tsx`**

  At the top of the file, add:
  ```tsx
  import dynamic from 'next/dynamic';
  const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });
  ```

  In the JSX, add `<NebraskaMap />` below the `<ZipSearch />` component.

- [ ] **Step 6: Verify build**

  Run: `npx next build 2>&1 | Select-String "error|Error" | head -5`
  Expected: build succeeds, no TypeScript errors

- [ ] **Step 7: Spot-check in dev**

  Run: `npx next dev`
  Open `http://localhost:3000/search`.
  Expected: Nebraska county map renders; clicking a county navigates to `/results?geo=Douglas+County` (or whatever county was clicked).

- [ ] **Step 8: Commit**

  ```powershell
  git add package.json package-lock.json next.config.js "public/data/nebraska-counties.geojson" components/nebraska-map.tsx app/search/page.tsx
  git commit -m "feat: add MapLibre Nebraska county map to Search page; click county navigates to Results

  Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
  ```

---

### Task 5: Grant Builder .docx Export

**Purpose:** Replace the current `.txt` download in `grant-builder-client.tsx` with a properly structured Word document (`.docx`) using the `docx` npm package.

**Files:**
- Modify: `package.json` (add `docx`)
- Create: `lib/grant-doc.ts`
- Modify: `components/grant-builder-client.tsx` (replace `handleDownload`, update button label from `.txt` to `.docx`)
- Create: `__tests__/grant-doc.test.ts`

**Interfaces:**
- Produces:
  ```typescript
  // lib/grant-doc.ts
  export interface GrantDocParams {
    programLabel: string;
    orgName: string;
    geography: string;
    population: string;
    requestedAmount: number;
    needsStatement: string;
    keyIndicators: Array<{
      label: string;
      year: number;
      value: number | null;
      totalValue: number | null;
    }>;
    compositeGapScore: number | null;
  }
  export async function buildGrantDoc(params: GrantDocParams): Promise<Blob>
  ```
- Consumes: `docx` package — `Document`, `Paragraph`, `TextRun`, `HeadingLevel`, `Table`, `TableRow`, `TableCell`, `WidthType`, `Packer`

---

- [ ] **Step 1: Install `docx`**

  ```powershell
  npm install docx
  ```

  Verify `package.json` now lists `"docx"` in dependencies.

- [ ] **Step 2: Write failing test**

  Create `__tests__/grant-doc.test.ts`:
  ```typescript
  import { buildGrantDoc } from '../lib/grant-doc';
  import type { GrantDocParams } from '../lib/grant-doc';

  const SAMPLE: GrantDocParams = {
    programLabel: 'CDBG',
    orgName: 'PPRP Innovations',
    geography: 'Nebraska',
    population: 'Black or African American',
    requestedAmount: 500000,
    needsStatement: 'Black residents face a 12-point poverty gap.',
    keyIndicators: [
      { label: 'Poverty Rate', year: 2023, value: 23.4, totalValue: 11.2 },
    ],
    compositeGapScore: 14.7,
  };

  test('buildGrantDoc returns a Blob', async () => {
    const blob = await buildGrantDoc(SAMPLE);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(100);
  });

  test('blob has docx MIME type', async () => {
    const blob = await buildGrantDoc(SAMPLE);
    expect(blob.type).toContain('officedocument');
  });
  ```

  Run: `npx jest __tests__/grant-doc.test.ts`
  Expected: FAIL — `Cannot find module '../lib/grant-doc'`

- [ ] **Step 3: Implement `lib/grant-doc.ts`**

  Import from `docx`: `Document`, `Paragraph`, `TextRun`, `HeadingLevel`, `Table`, `TableRow`, `TableCell`, `WidthType`, `Packer`.

  Document structure (in order):
  1. Heading 1: `${params.orgName} — Needs Statement`
  2. Paragraph: `Program: ${params.programLabel} | Geography: ${params.geography} | Population: ${params.population} | Amount: $${params.requestedAmount.toLocaleString()}`
  3. Heading 2: `Needs Statement`
  4. Paragraph: `params.needsStatement`
  5. Heading 2: `Supporting Data`
  6. Table: header row ["Indicator", "Year", "Population Rate", "Statewide Rate"], one data row per `params.keyIndicators` entry. Each cell is a `TableCell` with a single `Paragraph` containing a `TextRun`.
  7. Paragraph: `Composite Equity Gap Score: ${params.compositeGapScore?.toFixed(1) ?? 'N/A'}%`
  8. Heading 2: `Citation`
  9. Paragraph: `Nebraska Equity Atlas. neequityatlas.com. Sources: ACS 5-Year Estimates, NDE, DHHS, BLS.`

  Return: `Packer.toBlob(doc)`

- [ ] **Step 4: Run tests**

  Run: `npx jest __tests__/grant-doc.test.ts`
  Expected: 2 tests PASS

- [ ] **Step 5: Update `components/grant-builder-client.tsx`**

  Add import at top: `import { buildGrantDoc } from '@/lib/grant-doc';`

  Replace the `handleDownload()` function body (currently creates a `.txt` Blob). The new version:
  - Makes `handleDownload` an `async` function
  - Builds a `GrantDocParams` object from the component's existing state variables (`selectedProgram?.label`, `orgName`, `geography`, `population`, `requestedAmount`, `needsStatement`, `keyIndicators`, `compositeGapScore`)
  - Calls `const blob = await buildGrantDoc(params)`
  - Creates an object URL, sets `a.download = \`grant-needs-statement-${programId}.docx\``, clicks, and revokes

  Change the button label from `Download .txt` to `Download .docx`.

- [ ] **Step 6: Verify build**

  Run: `npx next build 2>&1 | Select-String "error|Error" | head -5`
  Expected: build succeeds

- [ ] **Step 7: Commit**

  ```powershell
  git add package.json package-lock.json lib/grant-doc.ts components/grant-builder-client.tsx __tests__/grant-doc.test.ts
  git commit -m "feat: grant builder .docx export via docx package; replaces .txt download

  Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
  ```

---

## Phase 3 — Design System Alignment

### Task 6: CSS Token Rename (--color-* → --g-*)

**Purpose:** Align CSS variable names with USWDS-based design token spec from the QA checklist. Update definitions in `app/globals.css`, the TS token map in `lib/tokens.ts`, and all 6 inline `var(--color-*)` usages in component files.

**Files:**
- Modify: `app/globals.css` (rename all `--color-*` variable definitions and their self-referential usages)
- Modify: `lib/tokens.ts` (update exported object keys)
- Modify: 6 component `.tsx` files with inline `var(--color-*)` usages (identified in Step 1)
- Modify: `tokens.test.ts` (update assertions to new key names)

**Rename map (complete):**

| Old name | New name |
|---|---|
| `--color-primary` | `--g-primary` |
| `--color-primary-dark` | `--g-primary-dark` |
| `--color-navy` | `--g-primary-darker` |
| `--color-navy-light` | `--g-primary-darker-light` |
| `--color-gold` | `--g-accent-gold` |
| `--color-gold-dark` | `--g-accent-gold-dark` |
| `--color-ink` | `--g-ink` |
| `--color-ink-light` | `--g-ink-light` |
| `--color-border` | `--g-border` |
| `--color-bg-light` | `--g-bg-light` |
| `--color-bg-secondary` | `--g-bg-secondary` |
| `--color-success` | `--g-success` |
| `--color-warning` | `--g-warning` |
| `--color-error` | `--g-error` |
| `--color-white` | `--g-white` |

---

- [ ] **Step 1: Identify all usages**

  Run:
  ```powershell
  Select-String -Path "app/**/*.tsx","app/**/*.css","components/**/*.tsx","lib/**/*.ts" -Pattern "var\(--color-" -Recurse
  ```
  Expected: ~184 matches total. Note every `.tsx` file for manual verification. There are 6 `.tsx` files with inline `var(--color-*)` usage.

- [ ] **Step 2: Run existing token tests (baseline)**

  Run: `npx jest tokens.test.ts`
  Expected: all tests PASS

- [ ] **Step 3: Rename all occurrences in `app/globals.css`**

  Using the rename map, replace every `--color-X` with `--g-X` in `app/globals.css`. This covers both the `:root { --color-X: ... }` definitions and all `var(--color-X)` references in CSS rules.

  Also update the skeleton CSS added in Task 3 (it used `var(--color-bg-light)` and `var(--color-border)` → rename to `var(--g-bg-light)` and `var(--g-border)`).

  Do not change hex color values.

- [ ] **Step 4: Update `lib/tokens.ts`**

  Rename the exported object keys to match new CSS variable names:
  ```typescript
  const TOKENS = {
    colors: {
      primary: '#005EA2',          // --g-primary
      primaryDark: '#0050A0',      // --g-primary-dark
      primaryDarker: '#162E51',    // --g-primary-darker (was navy)
      primaryDarkerLight: '#1a3660', // --g-primary-darker-light (was navy-light)
      accentGold: '#FDB81E',       // --g-accent-gold (was gold)
      accentGoldDark: '#E5A000',   // --g-accent-gold-dark (was gold-dark)
      ink: '#1b1b1b',              // --g-ink
      inkLight: '#3d4551',         // --g-ink-light
      border: '#dfe1e2',           // --g-border
      bgLight: '#f0f0f0',          // --g-bg-light
      bgSecondary: '#f8f9fa',      // --g-bg-secondary
    },
    fonts: { body: "'Public Sans', sans-serif" },
  } as const;
  export default TOKENS;
  ```

- [ ] **Step 5: Update `tokens.test.ts`**

  Update all assertions to use new key names (e.g. `TOKENS.colors.accentGold` for `#FDB81E`, `TOKENS.colors.primaryDarker` for `#162E51`, `TOKENS.colors.primary` stays the same).

  Run: `npx jest tokens.test.ts`
  Expected: all tests PASS

- [ ] **Step 6: Fix all inline `.tsx` usages**

  Run:
  ```powershell
  Select-String -Path "components/**/*.tsx","app/**/*.tsx" -Pattern "var\(--color-" -Recurse
  ```

  For each matching file, replace `var(--color-X)` with `var(--g-X)` per the rename map.

  Known location: `app/not-found.tsx` line 21 uses `var(--color-ink-light)` → change to `var(--g-ink-light)`.

- [ ] **Step 7: Confirm zero remaining old names**

  Run:
  ```powershell
  Select-String -Path "app/**","components/**","lib/**" -Pattern "var\(--color-" -Recurse
  ```
  Expected: **0 matches**. If any appear, fix them before proceeding.

- [ ] **Step 8: Build verification**

  Run: `npx next build 2>&1 | Select-String "error|Error" | head -5`
  Expected: build succeeds, no TypeScript errors

- [ ] **Step 9: Run full test suite**

  Run: `npx jest`
  Expected: all tests PASS

- [ ] **Step 10: Commit**

  ```powershell
  git add app/globals.css lib/tokens.ts tokens.test.ts app/not-found.tsx components/
  git commit -m "refactor: rename CSS tokens --color-* to --g-* per USWDS design spec

  Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
  ```

---

## Post-Phase Checklist

After all 6 tasks are merged:

- [ ] Run full test suite: `npx jest` — all tests PASS
- [ ] Run build: `npx next build` — zero errors, zero warnings
- [ ] Push to `phase-1-foundation` and confirm Cloudflare Pages build succeeds
- [ ] Spot-check: Search page shows Nebraska county map; clicking a county navigates to Results
- [ ] Spot-check: Grant Builder "Download .docx" produces a valid Word document with structured sections
- [ ] Spot-check: Navigate to a non-existent route — sees the custom 404 page (from prior P0/P1 fix)
- [ ] Spot-check: Throttle connection in DevTools Network tab → "Slow 3G"; navigate to `/results` — loading skeleton appears before data

---

## QA Findings This Plan Resolves

From `docs/qa-report-2026-12-05.md`:

| Finding | Phase/Task |
|---|---|
| Data access layer confusion (R2 vs static JSON) | Phase 1, Task 1 |
| No error boundaries | Phase 1, Task 2 |
| No loading skeletons | Phase 1, Task 3 |
| MapLibre not installed; Search page has no map | Phase 2, Task 4 |
| Grant Builder exports .txt instead of .docx | Phase 2, Task 5 |
| CSS tokens use --color-* instead of USWDS --g-* | Phase 3, Task 6 |

**Deferred (out of scope for this plan):**
- USWDS class names (`usa-banner`, `usa-header` etc.) — full component refactor; separate plan
- DuckDB schema fix (`lib/queries.ts` column mismatch) — requires pipeline-side data format change; separate plan
- `papaparse` / `xlsx` packages — needed only for future CSV upload feature not yet designed
