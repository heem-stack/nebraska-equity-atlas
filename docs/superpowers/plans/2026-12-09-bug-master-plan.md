# Nebraska Equity Atlas — Master Bug Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all 60+ bugs across the Nebraska Equity Atlas so that county/ZIP searches return real data, the Results table pivots to Black vs White comparison, and all major pages function per wireframe spec.

**Architecture:** 3-layer fix strategy — (1) data normalizers in `mapRaw()` and `lib/data.ts` unblock most UI bugs without any pipeline re-runs; (2) UI structural changes in `results-client.tsx` implement the wireframe comparison table; (3) data pipeline re-runs generate missing county crosswalk entries, correct bill field names, and expand ZCTA coverage.

**Tech Stack:** Next.js 14 App Router, TypeScript, React hooks, Python pipeline scripts (`scripts/export_*.py`), DuckDB, Cloudflare R2 storage

**Spec:** Bug reports in `C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\` — specifically `review-results-page-bugs.md`, `schema_mismatch_report.md`, `data_coverage_diagnosis.md`, `db_vs_components_audit.md`, `home_page_bug_report.md`, `analyze_page_bug_report.md`, `legislation_grantbuilder_bug_report.md`

## Global Constraints

- Next.js App Router only — no Pages Router code
- TypeScript strict mode — all new code must type-check
- Do NOT re-run any data pipeline unless the task explicitly says to — Phases 1-3 are code-only
- Normalize at READ time (in `mapRaw()` and `lib/data.ts`) — do NOT mutate JSON files
- One `lib/data.ts` mapper per JSON file — keep each function <60 lines
- Keep `components/results-client.tsx` as single client component (no route splits)
- All changes in `components/results-client.tsx` must NOT break the existing "geo=NE state-level" search that returns 8,774 rows

## Review Focus

1. After `normalizeRace()`: verify that `geo=4000000000031055&races=black,white` still returns Black rows from `health_expanded` whose `raceth_label = "Black, non-Hispanic"` — the prefix-match approach must map it correctly
2. After `normalizeGeoCode()`: verify that the state-level route `geo=NE` or `geo=31` still works (no normalization should strip "NE" to "")
3. After crosswalk name lookup: verify "Douglas County" resolves to "31055" (not "4000000000031055") to match the normalized geography_id
4. After table pivot: verify that indicators with ONLY Black rows (no White counterpart) still render correctly — not silently dropped
5. After `getLegislationBills()` mapper: confirm the existing `app/legislation/page.tsx` inline mapper isn't double-applying transformations (it imports raw JSON directly, not via `getLegislationBills()`)

---

## ROOT CAUSE DEPENDENCY GRAPH

```
ROOT A: mapRaw() (results-client.tsx:44-71) — 3 lines produce wrong values
  line 53: race_group = raw.raceth_label.toLowerCase()
    → "black, non-hispanic" ≠ "black"  → ALL health_expanded rows excluded
    → "latino"              ≠ "hispanic" → Hispanic filter = 0 results
    → "asian american"      ≠ "asian"    → Asian filter = 0 results
    BLOCKS: BUG-R3, BUG-R4, COVERAGE-BUG-3, SCHEMA-BUG-3

  line 52: geography_id = raw.geo_code_long (raw, un-normalized)
    → "4000000000031055" ≠ "31055" → 90%+ of county rows inaccessible
    BLOCKS: BUG-R1, BUG-R5, COVERAGE-BUG-4, SCHEMA-BUG-1

  line 65: geography_level = raw.geo_type (raw numeric code)
    → "4" ≠ "county" → geoType filter silently drops ALL results
    BLOCKS: BUG-R2, COVERAGE-BUG-5, SCHEMA-BUG-2

  line 196: filter uses raw geo_code_long (also affected by root A)
    BLOCKS: BUG-R1 (all name-based searches)

ROOT B: lib/data.ts — 2 accessor functions cast without mapping
  getAllRaceRows()  → race_group=undefined, geography_id=undefined, year=undefined
    BLOCKS: DB-BUG[4], DB-BUG[5], DB-BUG[10], Analyze page broken years

  getLegislationBills() → all 11 Bill fields return undefined when called
    BLOCKS: DB-BUG[15], BUG-L1 (latent — page.tsx has own mapper)

ROOT C: JSON data files have wrong schemas (require pipeline re-run)
  home_stats.json         → rate_ratios corrupted (DB-BUG[2]), race_groups=24 (DB-BUG[1])
  geo_crosswalk.json      → 93 counties missing (DB-BUG[12]), parent_county empty (DB-BUG[14])
  legislation_bills.json  → 7/11 field names wrong (DB-BUG[15-19])
  canonical_allrace.json  → race_code not race_group (DB-BUG[5]), year missing (DB-BUG[10])

ROOT D: Missing UI structure (require new code)
  Results table flat rows instead of Black vs White pivot (BUG-R6)
  Stat tiles/map not wired on Home page (BUG-H1, BUG-H2)
  Analyze sub-routes missing (BUG-A1)
  Grant Builder wizard not built (BUG-G2, BUG-G3, BUG-G4)

IMPACT SUMMARY:
  Fixing mapRaw() (3 lines + 3 helper functions) → unlocks ~300-3000 rows per county search
  Fixing lib/data.ts mappers → fixes analyze years + future-proofs legislation function
  Fixing Results table pivot → satisfies wireframe spec for core comparison use case
  Pipeline re-runs (Phase 4) → adds county names, more ZCTA data, correct bill fields
```

---

## PHASE 1 — DATA LAYER ADAPTERS
**Effort:** ~4 hours | **Day 1 morning** | **Zero pipeline re-runs required**

The 3 fixes in this phase unblock ~80% of all UI bugs. All changes are in `components/results-client.tsx` and `lib/data.ts`.

---

### Task 1.1 — Add `normalizeRace()` to `mapRaw()` in results-client.tsx
**Effort:** 30 min

**Files:**
- Modify: `components/results-client.tsx:53`

**Interfaces:**
- Produces: `race_group` values normalized to: `'black' | 'white' | 'hispanic' | 'asian' | 'aian' | 'nhpi' | 'multiracial' | 'all'`
- These values must exactly match the keys in `RACE_COLORS` (lib/types.ts:89) and URL race params

- [ ] **Step 1: Write a failing test** (manual — verify via URL `?geo=4000000000031055&races=black,white`)

Currently: `geo=4000000000031055&races=black,white` with `health_expanded` returns 0 health rows because `raceth_label="Black, non-Hispanic"` → `race_group="black, non-hispanic"` ≠ `"black"`.

Expected after fix: same URL returns 40+ health rows.

- [ ] **Step 2: Add `normalizeRace()` function above `mapRaw()` in results-client.tsx**

Insert this function block at line ~32 (after `fmt()`, before `type RawRow`):

```typescript
const RACE_LABEL_TO_SLUG: Record<string, string> = {
  'black': 'black', 'black alone': 'black', 'black, non-hispanic': 'black',
  'white': 'white', 'white alone': 'white', 'white, non-hispanic': 'white',
  'latino': 'hispanic', 'hispanic or latino': 'hispanic', 'hispanic': 'hispanic',
  'asian american': 'asian', 'asian alone': 'asian', 'asian': 'asian',
  'native american': 'aian', 'american indian/alaska native alone': 'aian', 'aian': 'aian',
  'pacific islander': 'nhpi', 'native hawaiian/pacific islander': 'nhpi', 'nhpi': 'nhpi',
  'mixed/other': 'multiracial', 'two or more races': 'multiracial', 'multiracial': 'multiracial',
  'all': 'all',
};

function normalizeRace(label: string | null | undefined): string {
  if (!label) return '';
  const l = label.toLowerCase().trim();
  if (RACE_LABEL_TO_SLUG[l]) return RACE_LABEL_TO_SLUG[l];
  if (l.startsWith('black')) return 'black';
  if (l.startsWith('white')) return 'white';
  if (l.startsWith('hispanic') || l.startsWith('latino')) return 'hispanic';
  if (l.startsWith('asian')) return 'asian';
  if (l.startsWith('american indian') || l.startsWith('aian')) return 'aian';
  if (l.startsWith('native hawaiian') || l.startsWith('nhpi')) return 'nhpi';
  if (l.startsWith('two or more') || l.startsWith('multi')) return 'multiracial';
  return l;
}
```

- [ ] **Step 3: Update `mapRaw()` line 53**

```typescript
// BEFORE:
race_group: raw.raceth_label ? raw.raceth_label.toLowerCase() : raw.raceth,

// AFTER:
race_group: normalizeRace(raw.raceth_label) || (raw.raceth?.toLowerCase() ?? ''),
```

- [ ] **Step 4: Verify**

Navigate to: `https://neequityatlas.com/results?geo=4000000000031055&races=black,white`
Expected: "452 Black/White economics rows" PLUS new health rows from health_expanded (40+).
Domain tabs should now include Health.

- [ ] **Step 5: Commit**

```bash
git add components/results-client.tsx
git commit -m "fix: normalize race labels in mapRaw() — unlocks health_expanded, Hispanic, Asian filtering"
```

---

### Task 1.2 — Add `normalizeGeoCode()` to `mapRaw()` and fetch filter
**Effort:** 30 min

**Files:**
- Modify: `components/results-client.tsx:52,196`

**Interfaces:**
- Produces: `geography_id` values normalized to 5-digit county FIPS (`"31055"`), 5-digit ZIP (`"68104"`), `"NE"` for state

- [ ] **Step 1: Verify the problem**

Navigate to: `https://neequityatlas.com/results?geo=31055&races=black,white`
Expected currently: 4 rows (only QWI data) because all other files have `geo_code_long="4000000000031055"`.

- [ ] **Step 2: Add `normalizeGeoCode()` function above `mapRaw()` in results-client.tsx**

```typescript
function normalizeGeoCode(code: string | null | undefined): string {
  if (!code) return '';
  // 16-digit IPUMS county composite: "4000000000031055" → "31055"
  if (code.length === 16 && code.startsWith('400')) return code.slice(-5);
  // 15-digit alternate composite: "400000000031055" or "04000000000031055"
  if (code.length === 15 && code.startsWith('40')) return code.slice(-5);
  // 14-digit: "00000000031055" → "31055"
  if (code.length === 14 && code.startsWith('000')) return code.slice(-5);
  // 5-digit FIPS or ZIP — already normalized
  return code;
}
```

- [ ] **Step 3: Update `mapRaw()` line 52**

```typescript
// BEFORE:
geography_id: raw.geo_code_long,

// AFTER:
geography_id: normalizeGeoCode(raw.geo_code_long),
```

- [ ] **Step 4: Update the fetch filter at results-client.tsx line 196**

```typescript
// BEFORE:
data.filter(r => r.geo_code_long === geo)

// AFTER:
data.filter(r => normalizeGeoCode(r.geo_code_long) === geo)
```

- [ ] **Step 5: Verify**

Navigate to: `https://neequityatlas.com/results?geo=31055&races=black,white`
Expected: 300+ rows across Health, Economics, Housing, Social Justice domains.
Navigate to: `https://neequityatlas.com/results?geo=NE&races=black,white`
Expected: 8,774 rows — same as before (regression check).

- [ ] **Step 6: Commit**

```bash
git add components/results-client.tsx
git commit -m "fix: normalize geo_code_long in mapRaw() — unlocks 300-3000 county rows per search"
```

---

### Task 1.3 — Add `normalizeGeoType()` to `mapRaw()`
**Effort:** 20 min

**Files:**
- Modify: `components/results-client.tsx:65,212`

- [ ] **Step 1: Add `normalizeGeoType()` above `mapRaw()`**

```typescript
const GEO_TYPE_SLUG: Record<string, string> = {
  '1': 'us', '01': 'us',
  '2': 'state', '02': 'state',
  '3': 'cbsa', '03': 'cbsa',
  '4': 'county', '04': 'county',
  '7': 'zcta', '07': 'zcta',
  'ZCTA': 'zcta', 'zcta': 'zcta',
  'county': 'county', 'state': 'state',
  'school': 'school', 'district': 'district',
  'tract': 'tract',
};

function normalizeGeoType(raw: string | null | undefined): string {
  if (!raw) return '';
  return GEO_TYPE_SLUG[raw] ?? raw.toLowerCase();
}
```

- [ ] **Step 2: Update `mapRaw()` line 65**

```typescript
// BEFORE:
geography_level: raw.geo_type,

// AFTER:
geography_level: normalizeGeoType(raw.geo_type),
```

- [ ] **Step 3: Update geoType filter at results-client.tsx line 212**

```typescript
// BEFORE:
const geoTypeOk = !geoType || r.geography_level === geoType;

// AFTER:
const geoTypeOk = !geoType || r.geography_level === normalizeGeoType(geoType);
```

- [ ] **Step 4: Fix `filesToFetch` to always include zcta domain (COVERAGE-BUG-7)**

```typescript
// BEFORE (line 186-188):
const filesToFetch = domainFilter.length > 0
  ? ALL_DATA_FILES.filter(f => domainFilter.includes(f.domain))
  : ALL_DATA_FILES.filter(f => f.domain !== 'demographics');

// AFTER:
const filesToFetch = domainFilter.length > 0
  ? ALL_DATA_FILES.filter(f => domainFilter.includes(f.domain) || f.domain === 'zcta')
  : ALL_DATA_FILES.filter(f => f.domain !== 'demographics');
```

- [ ] **Step 5: Add workforce.json to ALL_DATA_FILES (SCHEMA-BUG-7)**

```typescript
// In ALL_DATA_FILES array, add after line 108:
{ url: '/data/geo_indicators_workforce.json', domain: 'economics' },
```

- [ ] **Step 6: Commit**

```bash
git add components/results-client.tsx
git commit -m "fix: normalize geo_type in mapRaw(), always fetch zcta data, add workforce file"
```

---

### Task 1.4 — Add geo name lookup + fix display (BUG-R1 + BUG-R5)
**Effort:** 1 hour

**Files:**
- Modify: `components/results-client.tsx`
- Also check: `app/results/page.tsx` to see how URL params are passed

**Interfaces:**
- Consumes: `GeoCrosswalkEntry` type from `lib/data.ts`
- Produces: `geoDisplayName: string` state for use in page header; `resolvedGeo: string` (5-digit FIPS) for data fetch

- [ ] **Step 1: Check how URL `geo` param is passed to ResultsClient**

Read `app/results/page.tsx` to confirm how `geo` prop is set. The `geo` value comes from the URL (can be a name like "Douglas County" or a FIPS like "31055").

- [ ] **Step 2: Add crosswalk lookup in `useEffect` before the data fetch**

Add a second `useEffect` or add to existing `useEffect` at line 179:

```typescript
// Add state at top of ResultsClient:
const [geoDisplayName, setGeoDisplayName] = useState(geo);
const [resolvedGeo, setResolvedGeo] = useState(geo);

// In useEffect (before Promise.all):
// Try to resolve geo from crosswalk
const crosswalkUrl = '/data/geo_crosswalk.json';
fetch(crosswalkUrl)
  .then(r => r.json() as Promise<Array<{geography_id: string; name: string; geography_type: string}>>)
  .then(crosswalk => {
    const entry = crosswalk.find(e =>
      e.name === geo ||
      e.name === `${geo} County` ||
      e.geography_id === geo ||
      e.geography_id === geo.padStart(5, '0')
    );
    if (entry) {
      setResolvedGeo(entry.geography_id);
      setGeoDisplayName(entry.name);
    } else {
      setResolvedGeo(geo);
      setGeoDisplayName(geo);
    }
  })
  .catch(() => { setResolvedGeo(geo); setGeoDisplayName(geo); });
```

- [ ] **Step 3: Update the data fetch to use `resolvedGeo` instead of `geo`**

Replace all `r.geo_code_long === geo` with `normalizeGeoCode(r.geo_code_long) === resolvedGeo`

Replace all display occurrences of `{geo}` with `{geoDisplayName}` in JSX.

- [ ] **Step 4: Fix BUG-R7 — use `raw.indicator` label instead of `raw.indicator_id`**

In `mapRaw()`, update `indicator_id` to also set `label`:

```typescript
indicator_id: raw.indicator_id ?? raw.indicator,
label: raw.indicator ?? raw.indicator_id,  // human-readable label
```

In ResultsClient JSX, change `formatLabel(row.indicator_id)` → `row.label || formatLabel(row.indicator_id)`.

- [ ] **Step 5: Fix BUG-R16 — update error message**

```typescript
// In "No data found" section:
// BEFORE:
<p>Try a different ZIP code or county FIPS code.</p>
// AFTER:
<p>No data found for this location. <a href="/search">Return to search</a> and try a different county or ZIP code.</p>
```

- [ ] **Step 6: Commit**

```bash
git add components/results-client.tsx
git commit -m "fix: geo name→FIPS lookup from crosswalk, display name in header, fix error message"
```

---

### Task 1.5 — Fix `lib/data.ts` accessor functions
**Effort:** 1 hour

**Files:**
- Modify: `lib/data.ts`

**Interfaces:**
- `getAllRaceRows()` → returns `IndicatorRow[]` with `geography_id='NE'`, `race_group` (canonical slug), `year` (integer)
- `getLegislationBills()` → returns `Bill[]` with all 11 fields populated from JSON's alternative field names

- [ ] **Step 1: Verify analyze page shows wrong years**

Navigate to `https://neequityatlas.com/analyze` and run any tool. Confirm year values show "0" or blank in output.

- [ ] **Step 2: Replace `getAllRaceRows()` with a proper mapper in `lib/data.ts`**

```typescript
type RawAllRaceRow = {
  indicator_id: string; domain: string; label?: string;
  race_code: string; race_label?: string; value: number | null;
  unit?: string; vintage?: string; vintage_year?: number | null;
  source_file?: string; geography_level?: string; note?: string;
};

const RACE_CODE_TO_SLUG: Record<string, string> = {
  'B': 'black', 'BLA': 'black', 'BLACK': 'black',
  'W': 'white', 'WHI': 'white', 'WNH': 'white', 'W_NH': 'white',
  'H': 'hispanic', 'HIS': 'hispanic',
  'A': 'asian', 'ASI': 'asian', 'ASIAN': 'asian', 'AAPI': 'asian',
  'I': 'aian', 'AIA': 'aian', 'AIAN': 'aian',
  'P': 'nhpi', 'NHP': 'nhpi', 'NHPI': 'nhpi',
  'M': 'multiracial', 'MUL': 'multiracial', 'TWO_PLUS': 'multiracial',
  'ALL': 'all',
};

export function getAllRaceRows(): IndicatorRow[] {
  return (canonicalAllraceData as unknown as RawAllRaceRow[]).map(r => ({
    indicator_id: r.indicator_id,
    domain: r.domain,
    geography_id: 'NE',
    race_group: RACE_CODE_TO_SLUG[r.race_code?.toUpperCase()] ?? r.race_code?.toLowerCase() ?? '',
    race_code: r.race_code,
    race_label: r.race_label,
    value: r.value,
    year: typeof r.vintage_year === 'number' ? Math.round(r.vintage_year) : 0,
    vintage_year: r.vintage_year ?? null,
    label: r.label,
    unit: r.unit,
    vintage: r.vintage,
    source_file: r.source_file,
    geography_level: r.geography_level ?? 'state',
    moe: null, rse: null, rse_flag: false,
    suppressed: r.value === null, suppression_reason: null,
    quality_tier: 'T3', z_score: null, p_value: null, fdr_significant: false,
    cohens_d: null, index_of_disparity: null, hp2030_benchmark: null,
  }));
}
```

- [ ] **Step 3: Replace `getLegislationBills()` with a proper mapper in `lib/data.ts`**

```typescript
type RawBill = {
  bill_id: string; bill_number: string; title: string;
  description: string; status: string; body: string;
  status_date: string; last_action: string; keywords: string;
  equity_keyword: string;
};

function mapBillStatus(code: string): string {
  const STATUS: Record<string, string> = {
    '1': 'Introduced', '2': 'Engrossed', '3': 'Enrolled',
    '4': 'Passed', '5': 'Vetoed', '6': 'Dead/Failed',
    '7': 'Override', '8': 'Chaptered', '9': 'Referred', '10': 'Unfinished',
  };
  return STATUS[code] ?? code;
}

function mapBillChamber(body: string): string {
  if (body === 'L') return 'Nebraska Legislature';
  if (body === 'S') return 'U.S. Senate';
  if (body === 'H') return 'U.S. House';
  return body;
}

function mapBillDomains(keywords: string): string[] {
  if (!keywords) return [];
  const KW: Record<string, string> = {
    'juvenile justice': 'criminal_justice', 'criminal': 'criminal_justice',
    'education': 'education', 'school': 'education',
    'housing': 'housing', 'rent': 'housing',
    'health': 'health', 'medicaid': 'health',
    'economic': 'economics', 'employment': 'economics', 'wage': 'economics',
    'civic': 'civic',
  };
  const domains = new Set<string>();
  const lc = keywords.toLowerCase();
  for (const [kw, domain] of Object.entries(KW)) {
    if (lc.includes(kw)) domains.add(domain);
  }
  return domains.size > 0 ? [...domains] : ['other'];
}

export function getLegislationBills(): Bill[] {
  return (legislationData as unknown as RawBill[])
    .filter(b => b.equity_keyword === 'True' || b.equity_keyword === 'true')
    .map(b => ({
      id: String(b.bill_id),
      number: b.bill_number,
      title: b.title,
      session: 'Nebraska Legislature 2025-2026',
      status: mapBillStatus(b.status),
      domains: mapBillDomains(b.keywords),
      summary: b.description || b.title,
      introduced: b.status_date || '',
      sponsor: '',
      chamber: mapBillChamber(b.body),
      lastAction: b.last_action || '',
    }));
}
```

- [ ] **Step 4: Verify analyze page shows correct years (not 0)**

Run any PH tool on `/analyze` — confirm year shows e.g. "2024" not "0".

- [ ] **Step 5: Commit**

```bash
git add lib/data.ts
git commit -m "fix: add proper field mappers in getAllRaceRows() and getLegislationBills()"
```

---

### Task 1.6 — Fix BUG-H1 + BUG-H8: Wire stat tiles + equity gap callout on Home
**Effort:** 30 min

**Files:**
- Modify: `app/page.tsx`

- [ ] **Step 1: Verify stat tiles are absent on live site**

Check `https://neequityatlas.com/` — confirm no "77 indicators" stat appears.

- [ ] **Step 2: Import `getHomeStats()` and render stat tiles in `app/page.tsx`**

```typescript
import { getHomeStats } from '@/lib/data';

// In the server component:
const stats = getHomeStats();

// Add StatTiles component:
<div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
  <StatTile label="Indicators" value={stats.total_indicators} />
  <StatTile label="Domains" value={stats.domains} />
  <StatTile label="Race Groups" value={stats.race_groups} />
  <StatTile label="Geographies" value={stats.geo_units} />
</div>
```

- [ ] **Step 3: Replace hardcoded equity gap callout with `stats.headline_indicators`**

Replace the 4 hardcoded tiles (2.9×, 40pp, 62¢/$1, 1.9×) with:

```typescript
{(stats.headline_indicators ?? []).slice(0, 4).map(ind => (
  <EquityCalloutTile key={ind.indicator_id} indicator={ind} />
))}
```

- [ ] **Step 4: Commit**

```bash
git add app/page.tsx
git commit -m "fix: wire stat tiles and dynamic equity gap callout on Home page from home_stats.json"
```

---

## PHASE 2 — RESULTS UI RESTRUCTURE
**Effort:** ~6 hours | **Day 1 afternoon – Day 2** | **Depends on Phase 1 completing first**

---

### Task 2.1 — Pivot Results table to Black vs White side-by-side (BUG-R6)
**Effort:** 2 hours

**Files:**
- Modify: `components/results-client.tsx`

**Interfaces:**
- Produces: `PivotRow` type: `{ indicator_id, label, domain, blackValue, whiteValue, rateRatio, equityBadge }`
- Consumes: `IndicatorRow[]` from `filtered` (Phase 1 must be complete)

- [ ] **Step 1: Add `PivotRow` type and `pivotRows()` function above `ResultsClient`**

```typescript
type PivotRow = {
  indicator_id: string;
  label: string;
  domain: string;
  blackValue: number | null;
  whiteValue: number | null;
  rateRatio: number | null;
  equityBadge: 'high' | 'moderate' | 'low' | 'unknown';
};

function pivotRows(rows: IndicatorRow[]): PivotRow[] {
  const byIndicator = new Map<string, { black?: IndicatorRow; white?: IndicatorRow }>();
  for (const row of rows) {
    const key = row.indicator_id;
    if (!byIndicator.has(key)) byIndicator.set(key, {});
    const entry = byIndicator.get(key)!;
    if (row.race_group === 'black') entry.black = row;
    else if (row.race_group === 'white') entry.white = row;
  }
  return [...byIndicator.entries()].map(([id, { black, white }]) => {
    const bv = black?.value ?? null;
    const wv = white?.value ?? null;
    const rr = bv != null && wv != null && wv !== 0 ? bv / wv : null;
    const badge: PivotRow['equityBadge'] =
      rr == null ? 'unknown' : rr >= 2.0 ? 'high' : rr >= 1.5 ? 'moderate' : 'low';
    const ref = black ?? white;
    return {
      indicator_id: id,
      label: ref?.label || formatLabel(id),
      domain: ref?.domain ?? 'other',
      blackValue: bv,
      whiteValue: wv,
      rateRatio: rr,
      equityBadge: badge,
    };
  }).sort((a, b) => (b.rateRatio ?? 0) - (a.rateRatio ?? 0));
}
```

- [ ] **Step 2: Replace the flat table rendering in `ResultsClient` JSX with pivot table**

Replace the existing `<table>` section (currently renders Indicator | Race Group | Value | Year | Tier) with:

```tsx
// At top of render, compute pivoted data:
const pivoted = useMemo(() => pivotRows(filtered), [filtered]);

// New table columns: Indicator | Domain | Black | White | Rate Ratio | Equity Gap
<table>
  <thead>
    <tr>
      <th style={thStyle}>Indicator</th>
      <th style={thStyle}>Domain</th>
      <th style={thStyle}>Black</th>
      <th style={thStyle}>White</th>
      <th style={thStyle}>Rate Ratio</th>
      <th style={thStyle}>Equity Gap</th>
    </tr>
  </thead>
  <tbody>
    {pivoted.map(row => (
      <tr key={row.indicator_id}>
        <td style={tdStyle}>{row.label}</td>
        <td style={tdStyle}>{DOMAIN_LABELS[row.domain] ?? row.domain}</td>
        <td style={tdStyle}>{fmt(row.blackValue)}</td>
        <td style={tdStyle}>{fmt(row.whiteValue)}</td>
        <td style={tdStyle}>{row.rateRatio != null ? `${row.rateRatio.toFixed(2)}×` : '—'}</td>
        <td style={tdStyle}>
          <span style={{ 
            backgroundColor: row.equityBadge === 'high' ? '#E52207' 
              : row.equityBadge === 'moderate' ? '#FA9441' : '#00A91C',
            color: 'white', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem'
          }}>
            {row.equityBadge === 'high' ? 'High' : row.equityBadge === 'moderate' ? 'Moderate' : 
             row.equityBadge === 'low' ? 'Low' : '—'}
          </span>
        </td>
      </tr>
    ))}
  </tbody>
</table>
```

- [ ] **Step 3: Verify — county search shows Black vs White side-by-side**

`?geo=31055&races=black,white` should show pivot table with Rate Ratio column.

- [ ] **Step 4: Commit**

```bash
git add components/results-client.tsx
git commit -m "feat: pivot results table to Black vs White side-by-side with rate ratio and equity gap badge"
```

---

### Task 2.2 — Add Top-5 equity gap right panel (BUG-R8 + BUG-R18)
**Effort:** 1 hour

**Files:**
- Modify: `components/results-client.tsx`
- Rewrite: `components/equity-gap-panel.tsx`

- [ ] **Step 1: Rewrite `equity-gap-panel.tsx` to accept `PivotRow[]` instead of raw rows**

```typescript
// equity-gap-panel.tsx
'use client';
import type { PivotRow } from './results-client';  // or define inline

interface Props { pivoted: PivotRow[] }

export function EquityGapPanel({ pivoted }: Props) {
  const top5 = [...pivoted]
    .filter(r => r.rateRatio != null)
    .sort((a, b) => (b.rateRatio ?? 0) - (a.rateRatio ?? 0))
    .slice(0, 5);
  if (top5.length === 0) return null;
  return (
    <aside style={{ minWidth: '240px', border: '1px solid #DFE1E2', borderRadius: '4px', padding: '1rem' }}>
      <h3 style={{ fontSize: '0.875rem', fontWeight: 700, marginBottom: '0.75rem' }}>Top 5 Equity Gaps</h3>
      {top5.map(row => (
        <div key={row.indicator_id} style={{ marginBottom: '0.5rem' }}>
          <div style={{ fontSize: '0.8125rem', fontWeight: 600 }}>{row.label}</div>
          <div style={{ fontSize: '0.75rem', color: '#E52207' }}>{row.rateRatio?.toFixed(2)}× disparity</div>
        </div>
      ))}
    </aside>
  );
}
```

- [ ] **Step 2: Import and wire `EquityGapPanel` into `results-client.tsx` JSX**

Wrap the main content in a flex row: `<div style={{ display: 'flex', gap: '1.5rem' }}>` with the pivot table on the left and `<EquityGapPanel pivoted={pivoted} />` on the right.

- [ ] **Step 3: Commit**

```bash
git add components/results-client.tsx components/equity-gap-panel.tsx
git commit -m "feat: add top-5 equity gap panel to results page right rail"
```

---

### Task 2.3 — Interactive race selector tabs (BUG-R11)
**Effort:** 30 min

**Files:**
- Modify: `components/results-client.tsx`

- [ ] **Step 1: Add `activeRaces` toggle state**

```typescript
const [activeRaces, setActiveRaces] = useState<string[]>(races);

function toggleRace(slug: string) {
  setActiveRaces(prev =>
    prev.includes(slug) ? prev.filter(r => r !== slug) : [...prev, slug]
  );
}
```

- [ ] **Step 2: Replace static race chips with interactive toggle buttons**

```tsx
{Object.entries(RACE_COLORS).map(([slug, color]) => (
  <button
    key={slug}
    onClick={() => toggleRace(slug)}
    style={{
      backgroundColor: activeRaces.includes(slug) ? color : '#F0F0F0',
      color: activeRaces.includes(slug) ? 'white' : '#1B1B1B',
      border: `1px solid ${color}`,
      borderRadius: '4px',
      padding: '4px 12px',
      cursor: 'pointer',
      fontSize: '0.8125rem',
    }}
  >
    {slug.charAt(0).toUpperCase() + slug.slice(1)}
  </button>
))}
```

- [ ] **Step 3: Use `activeRaces` instead of `races` in the filter**

Change `races.includes(r.race_group)` → `activeRaces.includes(r.race_group)`.

- [ ] **Step 4: Commit**

```bash
git add components/results-client.tsx
git commit -m "feat: interactive race selector tabs on results page"
```

---

### Task 2.4 — Add NHPI + Multiracial to search sidebar (SCHEMA-BUG-3)
**Effort:** 20 min

**Files:**
- Modify: `components/search-sidebar.tsx`

- [ ] **Step 1: Add NHPI and Multiracial to RACES list and RACE_SLUG map**

Find the RACES array and RACE_SLUG map (around line 11 per schema report). Add:

```typescript
// In RACES array: add 'Native Hawaiian/Pacific Islander' and 'Multiracial'
// In RACE_SLUG map:
'Native Hawaiian/Pacific Islander': 'nhpi',
'Multiracial': 'multiracial',
```

- [ ] **Step 2: Commit**

```bash
git add components/search-sidebar.tsx
git commit -m "fix: add NHPI and Multiracial race options to search sidebar"
```

---

### Task 2.5 — Sortable table + CSV download (BUG-R12 + BUG-R10)
**Effort:** 45 min

**Files:**
- Modify: `components/results-client.tsx`

- [ ] **Step 1: Add `sortKey` / `sortDir` state and sort the `pivoted` array**

```typescript
const [sortKey, setSortKey] = useState<keyof PivotRow>('rateRatio');
const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

const sorted = useMemo(() => {
  return [...pivoted].sort((a, b) => {
    const av = a[sortKey] ?? 0;
    const bv = b[sortKey] ?? 0;
    if (typeof av === 'string' && typeof bv === 'string') {
      return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    }
    return sortDir === 'asc' ? (av as number) - (bv as number) : (bv as number) - (av as number);
  });
}, [pivoted, sortKey, sortDir]);
```

- [ ] **Step 2: Add `onClick` sort handlers to `<th>` elements**

```tsx
<th onClick={() => { setSortKey('label'); setSortDir(d => d === 'asc' ? 'desc' : 'asc'); }} style={{ ...thStyle, cursor: 'pointer' }}>
  Indicator {sortKey === 'label' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
</th>
// Same pattern for Domain, Black, White, Rate Ratio, Equity Gap
```

- [ ] **Step 3: Add CSV export function**

```typescript
function exportCSV(rows: PivotRow[], geoName: string) {
  const header = 'Indicator,Domain,Black Value,White Value,Rate Ratio,Equity Gap';
  const lines = rows.map(r =>
    `"${r.label}","${r.domain}",${r.blackValue ?? ''},${r.whiteValue ?? ''},${r.rateRatio?.toFixed(2) ?? ''},${r.equityBadge}`
  );
  const csv = [header, ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `equity-data-${geoName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
```

Add a "Download CSV" button above the table calling `exportCSV(sorted, geoDisplayName)`.

- [ ] **Step 4: Remove orphaned `results-toolbar.tsx` or update its Download CSV link**

Either delete the file or update it to call `exportCSV` instead of linking to `/downloads`.

- [ ] **Step 5: Fix BUG-R17 — suppressed display**

Change `{row.suppressed ? 'Suppressed' : fmt(row.value)}` → `{row.suppressed ? '—' : fmt(row.value)}`.

- [ ] **Step 6: Commit**

```bash
git add components/results-client.tsx
git commit -m "feat: sortable columns and CSV export on results page; fix suppressed display"
```

---

### Task 2.6 — Fix BUG-H4: Race bar chart labels on Home page
**Effort:** 20 min

**Files:**
- Modify: Home page bar chart component (likely `components/RaceBarChart.tsx`)

- [ ] **Step 1: Locate the SVG text elements with empty content**

Search: `grep -n "text x=" components/RaceBarChart.tsx` or similar.

- [ ] **Step 2: Populate text elements with `row.race_label || row.race_group`**

```tsx
<text x="0" y={rowY} fontSize={12}>{row.race_label || row.race_group}</text>
```

- [ ] **Step 3: Commit**

```bash
git add components/RaceBarChart.tsx
git commit -m "fix: add race group labels to statewide snapshot bar chart"
```

---

### Task 2.7 — CSP fix for Cloudflare analytics (BUG-H10)
**Effort:** 15 min

**Files:**
- Modify: `next.config.js` (or `public/_headers`)

- [ ] **Step 1: Add Cloudflare analytics domain to script-src CSP**

```javascript
// In next.config.js headers() function, find the script-src directive and append:
// https://static.cloudflareinsights.com
```

Or in `public/_headers`:

```
/*
  Content-Security-Policy: script-src 'self' 'unsafe-eval' 'unsafe-inline' blob: https://static.cloudflareinsights.com;
```

- [ ] **Step 2: Commit**

```bash
git add next.config.js  # or public/_headers
git commit -m "fix: allow Cloudflare analytics beacon in Content-Security-Policy"
```

---

## PHASE 3 — MISSING PAGES & FEATURES
**Effort:** ~8 hours | **Days 2-3** | **Can start in parallel with Phase 2**

---

### Task 3.1 — Create /analyze/[domain] dynamic route (BUG-A1)
**Effort:** 1 hour

**Files:**
- Create: `app/analyze/[domain]/page.tsx`

- [ ] **Step 1: Create the dynamic route file**

```typescript
// app/analyze/[domain]/page.tsx
import AnalyzeClient from '../analyze-client';

export default function AnalyzeDomainPage({ params }: { params: { domain: string } }) {
  return <AnalyzeClient initialDomain={params.domain} />;
}

export function generateStaticParams() {
  return [
    { domain: 'education' }, { domain: 'health' }, { domain: 'employment' },
    { domain: 'housing' }, { domain: 'criminal-justice' }, { domain: 'economics' },
  ];
}
```

- [ ] **Step 2: Update `AnalyzeClient` to accept `initialDomain` prop**

Add `initialDomain?: string` to `AnalyzeClient` props interface. Use it to pre-select the domain tab.

- [ ] **Step 3: Verify**

Navigate to `https://neequityatlas.com/analyze/health` — should load with Health domain pre-selected.

- [ ] **Step 4: Commit**

```bash
git add app/analyze/[domain]/page.tsx
git commit -m "feat: add /analyze/[domain] dynamic route for domain sub-pages"
```

---

### Task 3.2 — Fix BUG-R9: Forest plot toggle
**Effort:** 1.5 hours

**Files:**
- Modify: `components/results-client.tsx`

- [ ] **Step 1: Add `viewMode` toggle state**

```typescript
const [viewMode, setViewMode] = useState<'table' | 'forest'>('table');
```

- [ ] **Step 2: Add toggle button above table**

```tsx
<div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
  <button onClick={() => setViewMode('table')} style={tabStyle(viewMode === 'table')}>Table</button>
  <button onClick={() => setViewMode('forest')} style={tabStyle(viewMode === 'forest')}>Forest Plot</button>
</div>
```

- [ ] **Step 3: Implement inline forest plot SVG when `viewMode === 'forest'`**

Horizontal bar chart showing Black vs White values per indicator:

```tsx
{viewMode === 'forest' && (
  <div style={{ overflowX: 'auto' }}>
    {sorted.slice(0, 30).map((row, i) => (
      <div key={row.indicator_id} style={{ display: 'flex', alignItems: 'center', marginBottom: '4px' }}>
        <div style={{ width: '200px', fontSize: '0.75rem', textAlign: 'right', paddingRight: '8px' }}>
          {row.label}
        </div>
        <div style={{ flex: 1, position: 'relative', height: '20px', backgroundColor: '#F0F0F0' }}>
          {/* Black bar */}
          <div style={{ position: 'absolute', left: 0, height: '50%', backgroundColor: RACE_COLORS.black,
            width: `${Math.min(100, ((row.blackValue ?? 0) / maxValue) * 100)}%` }} />
          {/* White bar */}
          <div style={{ position: 'absolute', bottom: 0, left: 0, height: '50%', backgroundColor: RACE_COLORS.white,
            width: `${Math.min(100, ((row.whiteValue ?? 0) / maxValue) * 100)}%` }} />
        </div>
        <div style={{ width: '60px', fontSize: '0.75rem', paddingLeft: '8px' }}>
          {row.rateRatio != null ? `${row.rateRatio.toFixed(1)}×` : '—'}
        </div>
      </div>
    ))}
  </div>
)}
```

- [ ] **Step 4: Commit**

```bash
git add components/results-client.tsx
git commit -m "feat: add forest plot toggle on results page"
```

---

### Task 3.3 — Fix BUG-H2: Wire MapLibre choropleth on Home page
**Effort:** 1.5 hours

**Files:**
- Modify: `app/page.tsx`
- Read: existing MapLibre component from task4_map_complete.md

- [ ] **Step 1: Locate the existing MapLibre component**

Check `components/NebraskaChoropleth.tsx` or similar (created in Phase 4 / task4_map_complete session).

- [ ] **Step 2: Import and mount in `app/page.tsx`**

```typescript
import dynamic from 'next/dynamic';
const NebraskaChoropleth = dynamic(() => import('@/components/NebraskaChoropleth'), { ssr: false });

// In page JSX:
<section>
  <h2>Explore Nebraska Equity Data by County</h2>
  <NebraskaChoropleth height={400} />
</section>
```

- [ ] **Step 3: Fix MapLibre worker URL if needed for Cloudflare**

If the map shows blank in production: check `next.config.js` for `workerSrc` override or add:

```javascript
// next.config.js
webpack: (config) => {
  config.resolve.fallback = { ...config.resolve.fallback, fs: false };
  return config;
},
```

- [ ] **Step 4: Commit**

```bash
git add app/page.tsx components/NebraskaChoropleth.tsx
git commit -m "fix: mount choropleth map on home page; fix MapLibre worker URL"
```

---

### Task 3.4 — Grant Builder wizard (BUG-G2, G3, G4)
**Effort:** 3 hours

**Files:**
- Modify: `app/grant-builder/page.tsx`

- [ ] **Step 1: Restructure page to 3-step wizard state machine**

```typescript
const [step, setStep] = useState<1 | 2 | 3>(1);
const [selectedGeo, setSelectedGeo] = useState('');
const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
const [selectedRaces, setSelectedRaces] = useState<string[]>(['black', 'white']);
const [narrative, setNarrative] = useState('');
const [generating, setGenerating] = useState(false);
```

- [ ] **Step 2: Step 1 UI — geography selector from crosswalk**

```tsx
// Step 1: Geography
<h2>Step 1: Select Your Community</h2>
<input placeholder="Enter county or ZIP code" value={selectedGeo} onChange={...} />
<button onClick={() => setStep(2)}>Next: Choose Topics →</button>
```

- [ ] **Step 3: Step 2 UI — domain checkboxes**

```tsx
// Step 2: Domains
<h2>Step 2: Choose Equity Domains</h2>
{DOMAIN_OPTIONS.map(d => (
  <label key={d.slug}>
    <input type="checkbox" checked={selectedDomains.includes(d.slug)} onChange={...} />
    {d.label}
  </label>
))}
```

- [ ] **Step 4: Step 3 — Generate Statement**

Pull data from `getAllRaceRows()` for the selected geo/domains/races. Template a narrative paragraph with real rate ratios.

```typescript
async function generateNarrative() {
  setGenerating(true);
  const rows = getAllRaceRows(); // state-level data
  const domainRows = rows.filter(r =>
    selectedDomains.includes(r.domain) &&
    selectedRaces.includes(r.race_group)
  );
  // Find top 3 disparity indicators
  // Template narrative with real numbers
  setNarrative(templatedText);
  setGenerating(false);
}
```

- [ ] **Step 5: Add citation block + fix BUG-G6 export feedback**

Add a `<div>Citation: ACS 2024, BLS 2024, HUD 2024</div>` below the narrative. Add a spinner and toast on export.

- [ ] **Step 6: Commit**

```bash
git add app/grant-builder/page.tsx
git commit -m "feat: implement 3-step Grant Builder wizard with auto-generated narrative"
```

---

### Task 3.5 — Fix BUG-L1: Legislation bill count (32 → 1,847)
**Effort:** 30 min

**Files:**
- Modify: `app/legislation/page.tsx`

- [ ] **Step 1: Diagnose why only 32 bills load**

Read `app/legislation/page.tsx` fully to find the slice/filter that limits to 32.

- [ ] **Step 2: Remove or fix the limit**

If there's a `slice(0, 32)` or a `.filter()` that over-restricts: remove/fix it.

- [ ] **Step 3: Verify**

Navigate to `https://neequityatlas.com/legislation` — confirm counter shows 1,847 (or the equity-keyword-filtered count).

- [ ] **Step 4: Commit**

```bash
git add app/legislation/page.tsx
git commit -m "fix: load full legislation dataset (1,847 bills) instead of truncated 32"
```

---

### Task 3.6 — Fix BUG-A4: Add charts to Analyze tools
**Effort:** 1.5 hours

**Files:**
- Modify: `components/analyze-client.tsx`
- Add dependency: Recharts (if not already installed)

- [ ] **Step 1: Check if Recharts is in package.json**

```bash
grep recharts package.json
```

If not: `npm install recharts`

- [ ] **Step 2: Identify the tool output rendering section**

Find where tool results are rendered as text tables. Add a chart above the text output.

- [ ] **Step 3: Add a grouped bar chart for race-disparity tools**

```tsx
import { BarChart, Bar, XAxis, YAxis, Tooltip, ReferenceLine, Legend, ResponsiveContainer } from 'recharts';

// When output has blackValue + whiteValue:
<ResponsiveContainer width="100%" height={200}>
  <BarChart data={[{ name: tool.id, Black: result.blackValue, White: result.whiteValue }]}>
    <XAxis dataKey="name" />
    <YAxis />
    <Tooltip />
    <Legend />
    <Bar dataKey="Black" fill={RACE_COLORS.black} />
    <Bar dataKey="White" fill={RACE_COLORS.white} />
    {result.hp2030Benchmark && <ReferenceLine y={result.hp2030Benchmark} stroke="red" label="HP2030" />}
  </BarChart>
</ResponsiveContainer>
```

- [ ] **Step 4: Commit**

```bash
git add components/analyze-client.tsx package.json
git commit -m "feat: add Recharts bar charts with HP2030 reference lines to Analyze tools"
```

---

## PHASE 4 — DATA PIPELINE FIXES
**Effort:** ~6 hours pipeline run time | **Days 3-4** | **Requires Python + DuckDB environment**

These fixes require re-running the Python pipeline scripts. No TypeScript changes needed except to add new files to `ALL_DATA_FILES`.

---

### Task 4.1 — Generate 93 county entries for geo_crosswalk.json
**Effort:** 1 hour

**Files:**
- Modify: `scripts/export_prebuilt_json.py`
- Output: `public/data/geo_crosswalk.json` (93 new rows appended)

- [ ] **Step 1: Add county generation code to export script**

```python
NE_COUNTY_FIPS = {
  '001': 'Adams', '003': 'Antelope', '005': 'Arthur', '007': 'Banner',
  '009': 'Blaine', '011': 'Boone', '013': 'Box Butte', '015': 'Boyd',
  # ... all 93 counties ...
  '185': 'York',
}

county_entries = []
for suffix, name in NE_COUNTY_FIPS.items():
  fips5 = f"31{suffix}"
  county_entries.append({
    "geography_id": fips5,
    "geography_type": "county",
    "name": f"{name} County, NE",
    "parent_county": "",
    "parent_cbsa": "",
  })
```

- [ ] **Step 2: Append county_entries to geo_crosswalk.json**

- [ ] **Step 3: Verify**

County name search in search bar resolves to FIPS 5-digit code using crosswalk lookup from Task 1.4.

- [ ] **Step 4: Commit output**

```bash
git add public/data/geo_crosswalk.json
git commit -m "data: add 93 Nebraska county entries to geo_crosswalk.json"
```

---

### Task 4.2 — Fix legislation_bills.json field names
**Effort:** 1 hour

**Files:**
- Modify: `scripts/export_legislation.py` (or similar pipeline script)
- Output: `public/data/legislation_bills.json`

Apply DB-BUG[15-19] fixes: rename `bill_id`→`id`, `bill_number`→`number`, `body`→`chamber`, `description`→`summary`, `last_action`→`lastAction`. Add `session` field. Map `status` codes → labels. Split `keywords` → `domains[]`.

NOTE: This is redundant with Task 1.5 (the `getLegislationBills()` mapper). The pipeline fix makes the JSON clean; the mapper is a code-level safety net. Both are good to have.

- [ ] **Step 1: Apply transforms in pipeline export script**
- [ ] **Step 2: Re-run export, output `legislation_bills.json`**
- [ ] **Step 3: Commit**

```bash
git add public/data/legislation_bills.json scripts/export_legislation.py
git commit -m "data: fix legislation_bills.json field names and add status/chamber labels"
```

---

### Task 4.3 — Add `race_group` and `geography_id` to canonical_extended_allrace.json
**Effort:** 1 hour

**Files:**
- Modify: `scripts/export_prebuilt_json.py`
- Output: `public/data/canonical_extended_allrace.json`

Apply DB-BUG[4] and DB-BUG[5] fixes: add `geography_id: "NE"` and `race_group` (from RACE_GROUP_MAP) to all rows. Add `year` as integer alias for `vintage_year`.

NOTE: Redundant with Task 1.5 mapper (same insurance principle applies).

- [ ] **Step 1: Add `race_group` computation to pipeline**
- [ ] **Step 2: Add `geography_id: "NE"` to all rows**
- [ ] **Step 3: Rename `vintage_year` → add `year` field**
- [ ] **Step 4: Commit**

```bash
git add public/data/canonical_extended_allrace.json scripts/export_prebuilt_json.py
git commit -m "data: add race_group, geography_id, year fields to canonical_extended_allrace.json"
```

---

### Task 4.4 — Fix home_stats.json corrupted rate_ratios
**Effort:** 2 hours

**Files:**
- Modify: Pipeline export script that computes `equity_gaps`

Apply DB-BUG[2] fix: equity_gaps must compare like units.

- [ ] **Step 1: Identify which script computes `equity_gaps` in `home_stats.json`**
- [ ] **Step 2: Enforce unit-equivalent comparison in equity_gaps**

Filter to only indicators where both Black and White values are rates (%), then compute rate_ratio = Black_rate / White_rate. Exclude dollar-amount and raw-count indicators.

- [ ] **Step 3: Fix `race_groups: 24` → `race_groups: 7`**
- [ ] **Step 4: Commit**

```bash
git add public/data/home_stats.json
git commit -m "data: fix corrupted equity_gap rate_ratios and correct race_groups count to 7"
```

---

### Task 4.5 — ZCTA-level ACS indicators expansion (COVERAGE-BUG-2)
**Effort:** 2 hours pipeline

**Files:**
- Modify: `scripts/export_prebuilt_json.py`
- Output: `public/data/geo_indicators_zcta_economics.json` (new file)
- Modify: `components/results-client.tsx` → add new file to `ALL_DATA_FILES`

Add ZCTA-level queries for: ACS B17001 (poverty by ZCTA/race), ACS B25070 (housing cost burden), ACS B23001 (employment status), ACS B19001 (household income).

- [ ] **Step 1: Add ZCTA-level DuckDB queries for 4 ACS tables**
- [ ] **Step 2: Output to `geo_indicators_zcta_economics.json`**
- [ ] **Step 3: Add to `ALL_DATA_FILES` in results-client.tsx**

```typescript
{ url: '/data/geo_indicators_zcta_economics.json', domain: 'economics' },
```

- [ ] **Step 4: Verify ZIP code search shows 15+ rows (up from 2)**

`?geo=68104&races=black,white` should show 15+ rows.

- [ ] **Step 5: Commit**

```bash
git add public/data/geo_indicators_zcta_economics.json components/results-client.tsx
git commit -m "data: add ZCTA-level ACS economics indicators (poverty, housing, employment, income)"
```

---

## COMPLETE BUG RESOLUTION MATRIX

| Bug ID | Description | Phase | Task | Severity | Fixed By |
|--------|-------------|-------|------|----------|---------|
| COVERAGE-BUG-3 | Race label mismatch blocks health | 1 | 1.1 | Critical | normalizeRace() |
| SCHEMA-BUG-3 | "hispanic" ≠ "latino" in filter | 1 | 1.1 | High | normalizeRace() |
| BUG-R3 | Hispanic filter = 0 results | 1 | 1.1 | High | normalizeRace() |
| BUG-R4 | Asian filter = 0 results | 1 | 1.1 | High | normalizeRace() |
| SCHEMA-BUG-6 | RACE_COLORS fails non-B/W | 1 | 1.1 | Med | normalizeRace() (auto-resolves) |
| COVERAGE-BUG-4 | 16-digit vs 5-digit FIPS | 1 | 1.2 | Critical | normalizeGeoCode() |
| SCHEMA-BUG-1 | geo_code_long inconsistency | 1 | 1.2 | Critical | normalizeGeoCode() |
| COVERAGE-BUG-5 | geoType URL param broken | 1 | 1.3 | High | normalizeGeoType() |
| SCHEMA-BUG-2 | geoType never matches geo_type | 1 | 1.3 | Critical | normalizeGeoType() |
| BUG-R2 | geoType filter drops all | 1 | 1.3 | High | normalizeGeoType() |
| COVERAGE-BUG-7 | Domain filter excludes zcta | 1 | 1.3 | Med | filesToFetch fix |
| SCHEMA-BUG-7 | workforce.json not in ALL_DATA_FILES | 1 | 1.3 | Low | Add to array |
| BUG-R1 | Name→FIPS translation missing | 1 | 1.4 | Critical | crosswalk lookup |
| BUG-R5 | FIPS shown as title/breadcrumb | 1 | 1.4 | High | geoDisplayName |
| BUG-R7 | Indicator shows raw indicator_id | 1 | 1.4 | High | use raw.indicator |
| BUG-R16 | Error message references FIPS | 1 | 1.4 | Low | text update |
| DB-BUG[4] | canonical_allrace missing geography_id | 1 | 1.5 | Critical | getAllRaceRows() mapper |
| DB-BUG[5] | canonical_allrace has race_code not race_group | 1 | 1.5 | Critical | getAllRaceRows() mapper |
| DB-BUG[10] | year field missing (vintage_year) | 1 | 1.5 | Med | getAllRaceRows() mapper |
| DB-BUG[15] | legislation_bills 7/11 wrong fields | 1 | 1.5 | Critical | getLegislationBills() mapper |
| DB-BUG[16] | status codes "1"/"4"/"6" | 1 | 1.5 | High | getLegislationBills() mapper |
| DB-BUG[17] | chamber "L" not label | 1 | 1.5 | Med | getLegislationBills() mapper |
| DB-BUG[18] | domains is string not array | 1 | 1.5 | High | getLegislationBills() mapper |
| DB-BUG[19] | session field missing | 1 | 1.5 | Med | getLegislationBills() mapper |
| DB-BUG[20] | lib/data.ts as unknown as IndicatorRow[] | 1 | 1.5 | Med | getAllRaceRows() mapper |
| BUG-H1 | Stat tiles missing on Home | 1 | 1.6 | High | getHomeStats() wired |
| BUG-H8 | Equity gap tiles hardcoded | 1 | 1.6 | Med | headline_indicators |
| BUG-R6 | Table not pivoted B/W side-by-side | 2 | 2.1 | Critical | pivotRows() |
| BUG-R8 | No top-5 worst gaps panel | 2 | 2.2 | High | EquityGapPanel rewrite |
| BUG-R18 | EquityGapPanel broken+unused | 2 | 2.2 | Low | EquityGapPanel rewrite |
| BUG-R19 | Equity gap formula flawed | 2 | 2.2 | Low | pivotRows() |
| BUG-R11 | Race selector static not interactive | 2 | 2.3 | High | toggle buttons |
| SCHEMA-BUG-3 | NHPI+Multiracial missing from sidebar | 2 | 2.4 | Med | add to RACES list |
| BUG-R12 | Table not sortable | 2 | 2.5 | Med | sort state + handlers |
| BUG-R10 | No CSV download button | 2 | 2.5 | High | exportCSV() |
| BUG-R20 | results-toolbar.tsx orphaned | 2 | 2.5 | Low | delete or wire |
| BUG-R17 | Suppressed shows text not dash | 2 | 2.5 | Low | text fix |
| BUG-H4 | Bar chart has no race labels | 2 | 2.6 | High | text element fix |
| BUG-H10 | CSP blocks CF analytics | 2 | 2.7 | Med | script-src header |
| BUG-A1 | /analyze sub-routes 404 | 3 | 3.1 | High | dynamic route |
| BUG-R9 | Forest plot toggle missing | 3 | 3.2 | High | forest plot SVG |
| BUG-H2 | Choropleth map absent | 3 | 3.3 | High | mount MapLibre |
| BUG-G2/G3/G4 | Grant Builder wizard not built | 3 | 3.4 | High | 3-step wizard |
| BUG-L1 | 32 bills shown not 1,847 | 3 | 3.5 | High | loader fix |
| BUG-A4/A5 | No charts on Analyze | 3 | 3.6 | High | Recharts |
| DB-BUG[12] | 93 counties missing from crosswalk | 4 | 4.1 | High | pipeline |
| DB-BUG[2] | home_stats rate_ratio corrupted | 4 | 4.4 | Critical | pipeline |
| DB-BUG[1] | race_groups=24 not 7 | 4 | 4.4 | High | pipeline |
| COVERAGE-BUG-2 | ZCTA only 3 indicators | 4 | 4.5 | Critical | pipeline |

**Remaining (Low / deferred):**
| BUG-R13 | No text search in table | — | — | Med | Add search input + filter |
| BUG-R14 | Loading text not skeleton | — | — | Med | Use PageSkeleton |
| BUG-R15 | Only 3 of 7 domains load | — | — | Med | Resolves after Phases 1+4 |
| BUG-H3 | race_groups 24 vs 7 (data) | 4 | 4.4 | Med | Pipeline fix |
| BUG-H5 | City name search broken | — | — | High | Resolves after Task 1.4 crosswalk |
| BUG-H6 | Domain summary shows no counts | — | — | Med | Wire domain_summary array |
| BUG-H7 | Domain name mismatches | — | — | Med | Add DOMAIN_LABELS constant |
| BUG-H9 | Snapshot shows raw DB key | — | — | Low | Add label map |
| BUG-H11 | CTA "Search" not "Explore Data" | — | — | Low | text change |
| BUG-H12 | No usa- CSS classes | — | — | Low | USWDS compliance (large effort) |
| BUG-A2 | Analyze title wrong | — | — | Low | text change |
| BUG-A3 | Analyze domain names | — | — | Med | Stakeholder decision needed |
| BUG-A6 | Missing Equity Index viz | — | — | High | New component |
| BUG-A7 | No multi-geo comparison | — | — | High | Major feature |
| BUG-A8 | No export (PDF/image) | — | — | High | print CSS or html2canvas |
| BUG-A9 | UP-2 proxy data label | — | — | Med | rename tool |
| BUG-A10 | PH-2 raw key label | — | — | Low | LABEL_MAP |
| BUG-L2 | Sponsor field missing | — | — | Med | add to bill display |
| BUG-L3 | No Related Indicators link | — | — | Med | add link to bill cards |
| BUG-L4 | Status tabs granularity | — | — | Low | split tabs |
| BUG-L5 | H1 title wrong | — | — | Low | text change |
| BUG-G5 | No citation block | — | — | Med | add citation footer |
| BUG-G6 | Export gives no feedback | — | — | Med | add spinner/toast |
| BUG-G7 | No PDF export | — | — | Low | print CSS |
| BUG-G8 | No example output | — | — | Low | add sample |
| BUG-G9 | Amount defaults to 0 | — | — | Low | clear default |
| DB-BUG[3] | 9 domains vs 7 expected | 4 | — | Med | domain taxonomy |
| DB-BUG[6] | 49 indicator_ids not 77 | 4 | — | High | pipeline expansion |
| DB-BUG[7] | rate_ratio field missing | 4 | — | High | pipeline |
| DB-BUG[8] | equity_gap_score missing | 4 | — | Med | pipeline |
| DB-BUG[9] | suppressed field missing | 4 | — | High | pipeline |
| DB-BUG[11] | domain taxonomy conflicts | 4 | — | High | domain standardization |
| DB-BUG[13] | 586 ZCTAs not 592 | 4 | — | Med | pipeline |
| DB-BUG[14] | parent_county/cbsa empty | 4 | — | High | spatial join |

---

## EXECUTION RECOMMENDATION

**Start Phases 1 and 2 as a Native session** — the 3 `mapRaw()` normalizers and pivot table refactor are tightly coupled (Phase 2 depends on Phase 1 output). A single skilled engineer can implement Phases 1+2 in one focused session (~8-10 hours).

**Run Phase 3 as a parallel fork session** — the missing pages (Analyze sub-routes, MapLibre, Grant Builder, Legislation fix) are independent of the Results page changes. Can start once Phase 1 is committed.

**Phase 4 runs last** — Python pipeline re-runs generate corrected JSON. Code-side fixes in Phases 1-3 act as runtime adapters that make the existing JSON tolerable until Phase 4 improves the source data.

**Critical path**: Task 1.1 → Task 1.2 → Task 1.3 → Task 1.4 → Task 2.1 (this sequence must be in order; everything else can parallelize after Task 1.3).
