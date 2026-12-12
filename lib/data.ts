import homeStatsData from '@/public/data/home_stats.json';
import canonicalAllraceData from '@/public/data/canonical_extended_allrace.json';
import geoCrosswalkData from '@/public/data/geo_crosswalk.json';
import legislationData from '@/public/data/legislation_bills_v2.json';
import type { HomeStats, IndicatorRow, Bill } from '@/lib/types';

export type GeoCrosswalkEntry = {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
  parent_cbsa: string;
};

// ─── SCHEMA-BUG-1: Race code → canonical 7-group slug ─────────────────────────
// Raw files carry 24 race_code values; map all to the 7 canonical UI slugs.
const RACE_CODE_TO_GROUP: Record<string, string> = {
  B: 'black',  BLA: 'black',
  W: 'white',  WNH: 'white',  WHI: 'white',  W_NH: 'white',
  H: 'hispanic', HIS: 'hispanic',
  A: 'asian',  ASI: 'asian',  ASIAN: 'asian', AAPI: 'asian',
  I: 'aian',   AIA: 'aian',   AIAN: 'aian',
  P: 'nhpi',   NHP: 'nhpi',   NHPI: 'nhpi',
  MUL: 'multiracial', TWO_PLUS: 'multiracial', M: 'multiracial',
  ALL: 'all',  OTHER: 'other', UNKNOWN: 'other',
  // geo_indicators_justice_canonical.json uses numeric codes '01'–'06'
  '01': 'black', '02': 'white', '03': 'hispanic',
  '04': 'asian', '05': 'aian',  '06': 'nhpi',
};

const RACE_LABEL_TO_GROUP: Record<string, string> = {
  'black alone': 'black',
  'black': 'black',
  'black or african american': 'black',
  'black alone, not hispanic': 'black',
  'black alone, not hispanic or latino': 'black',
  'white alone': 'white',
  'white': 'white',
  'white alone, not hispanic': 'white',
  'white alone, non-hispanic': 'white',
  'white alone non-hispanic': 'white',
  'hispanic or latino': 'hispanic',
  'hispanic (any race)': 'hispanic',
  'hispanic or latino (any race)': 'hispanic',
  'hispanic': 'hispanic',
  'latino': 'hispanic',
  'asian alone': 'asian',
  'asian': 'asian',
  'asian + pacific islander': 'asian',
  'asian + nhpi': 'asian',
  'asian alone, not hispanic': 'asian',
  'asian american': 'asian',
  'american indian/alaska native alone': 'aian',
  'aian': 'aian',
  'american indian / alaska native': 'aian',
  'american indian / alaska native alone': 'aian',
  'native american': 'aian',
  'aian alone, not hispanic': 'aian',
  'american indian': 'aian',
  'nhpi': 'nhpi',
  'native hawaiian / pacific islander': 'nhpi',
  'native hawaiian / pacific islander alone': 'nhpi',
  'nhpi alone, not hispanic': 'nhpi',
  'pacific islander': 'nhpi',
  'two or more races': 'multiracial',
  'multiracial': 'multiracial',
  'two or more races, not hispanic': 'multiracial',
  'multiple races': 'multiracial',
  'other/two+ races': 'multiracial',
  'mixed/other': 'multiracial',
  'all races': 'all',
  'all': 'all',
  'some other race alone': 'other',
  'unknown/not reported': 'other',
};

export function mapRaceCode(raceCode: string, raceLabel?: string): string {
  return (
    RACE_CODE_TO_GROUP[raceCode] ??
    RACE_LABEL_TO_GROUP[(raceLabel ?? '').toLowerCase()] ??
    raceCode.toLowerCase()
  );
}

/** Maps raceth_label (from geo_indicators_*.json) to a canonical UI slug. */
export function mapRacethlabel(racethLabel: string): string {
  return RACE_LABEL_TO_GROUP[racethLabel.toLowerCase()] ?? racethLabel.toLowerCase();
}

/** Maps raw geo_type numeric/string codes to canonical UI slugs. */
export function normalizeGeoType(raw: string): string {
  const GEO_TYPE_MAP: Record<string, string> = {
    '1': 'us',    '01': 'us',
    '2': 'state', '02': 'state',
    '3': 'cbsa',  '03': 'cbsa',
    '4': 'county','04': 'county',
    '5': 'county_subdivision', '05': 'county_subdivision',
    '7': 'zcta',  '07': 'zcta',
    'ZCTA': 'zcta',
    'county': 'county',
    'state':  'state',
    'school': 'school',
    'district': 'district',
  };
  return GEO_TYPE_MAP[raw] ?? raw;
}

/** Normalizes geo_code_long to a 5-digit FIPS/ZIP for consistent geo lookups. */
export function normalizeGeoCode(code: string, geoType: string): string {
  const normalized = normalizeGeoType(geoType);
  if (normalized === 'zcta' || normalized === 'county') return code.slice(-5);
  if (normalized === 'state') return code.slice(-2);
  return code;
}

// ─── SCHEMA-BUG-1: rate_ratio derivation (two-pass join on black/white) ───────
type RawAllraceRow = {
  indicator_id: string;
  domain: string;
  label?: string;
  race_code: string;
  race_label?: string;
  value: number | null;
  unit?: string;
  vintage?: string;
  source_file?: string;
  note?: string;
  geography_level?: string;
  vintage_year?: number | null;
};

function computeRateRatios(rows: RawAllraceRow[]): Map<string, number> {
  const byIndicator = new Map<string, { black?: number; white?: number }>();
  for (const r of rows) {
    if (r.value === null) continue;
    const group = mapRaceCode(r.race_code, r.race_label);
    if (group === 'black' || group === 'white') {
      const entry = byIndicator.get(r.indicator_id) ?? {};
      if (group === 'black') entry.black = r.value;
      if (group === 'white') entry.white = r.value;
      byIndicator.set(r.indicator_id, entry);
    }
  }
  const ratios = new Map<string, number>();
  for (const [id, { black, white }] of byIndicator) {
    if (black != null && white != null && white !== 0) {
      ratios.set(id, black / white);
    }
  }
  return ratios;
}

// ─── SCHEMA-BUG-4: home_stats race_groups fix + equity_gaps unit sanity ────────
export function getHomeStats(): HomeStats {
  const raw = homeStatsData as unknown as HomeStats;
  return {
    ...raw,
    race_groups: 7,
    equity_gaps: (raw.equity_gaps ?? []).filter(
      (g) => !g.unit?.includes('_and_') && (g.rate_ratio == null || Math.abs(g.rate_ratio) < 1000),
    ),
  };
}

// ─── BUG-SCHEMA-4: canonical_extended_allrace normalization ──────────────────
// JSON rows omit geography_id (always state-level NE), race_group (must be
// derived from race_code/race_label), and year (must be extracted from
// vintage_year which may be a float like 2024.0 or a string like "2024").

function extractYear(vintage_year: number | string | null | undefined): number {
  if (typeof vintage_year === 'number') return Math.round(vintage_year);
  if (typeof vintage_year === 'string') {
    const n = parseInt(vintage_year, 10);
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

function normalizeAllraceRow(r: RawAllraceRow, rateRatios: Map<string, number>): IndicatorRow {
  return {
    indicator_id:    r.indicator_id,
    domain:          r.domain,
    geography_id:    'NE',                                 // JSON rows are state-level; field absent in source
    race_group:      mapRaceCode(r.race_code, r.race_label), // derived from race_code + race_label
    race_code:       r.race_code,
    race_label:      r.race_label,
    value:           r.value,
    year:            extractYear(r.vintage_year),          // handles float, string, null
    vintage_year:    r.vintage_year ?? null,
    label:           r.label,
    unit:            r.unit,
    vintage:         r.vintage,
    source_file:     r.source_file,
    geography_level: r.geography_level ?? 'state',
    suppressed:      r.value === null,
    rate_ratio:      rateRatios.get(r.indicator_id),
  };
}

export function getAllRaceRows(): IndicatorRow[] {
  const raw = canonicalAllraceData as unknown as RawAllraceRow[];
  const rateRatios = computeRateRatios(raw);
  return raw.map((r) => normalizeAllraceRow(r, rateRatios));
}

export function getGeoCrosswalk(): GeoCrosswalkEntry[] {
  return geoCrosswalkData as unknown as GeoCrosswalkEntry[];
}

// ─── legislation_bills_v2.json actual pipeline schema ──────────────────────────
// File uses raw pipeline fields: bill_id, body, equity_keyword, keywords, description
type RawBill = {
  bill_id: string;
  bill_number: string;
  bill_type: string;
  body: string;             // "L" = Legislature
  title: string;
  description: string;      // maps to summary
  status: string;           // numeric code as string: "1"=Introduced, "4"=Passed, "6"=Dead/Failed
  status_date: string;
  last_action_date: string;
  last_action: string;
  equity_keyword: string;   // "True" / "False"
  keywords: string;         // comma-separated keyword string
  url: string;
  // v2 structured domain fields (equity_domain is UI label, equity_domains is array)
  equity_domain?: string;
  equity_domains?: string[];
  domain_confidence?: number;
  // legacy transformed fields (may not exist in raw pipeline output)
  id?: string;
  number?: string;
  chamber?: string;
  session?: string;
  summary?: string;
  introduced?: string;
  sponsor?: string;
  equity_flag?: boolean;
  keywords_raw?: string;
  domains?: string[];
  last_action_time?: string;
};

function mapStatusCode(code: string): string {
  switch (code) {
    case '1': return 'Introduced';
    case '2': return 'Introduced';
    case '3': return 'Passed';
    case '4': return 'Passed';
    case '5': return 'Passed';
    case '6': return 'Dead/Failed';
    case '7': return 'Dead/Failed';
    default:  return code || 'Introduced';
  }
}

// v2 JSON equity_domain values → canonical slugs used in the UI
const V2_DOMAIN_TO_CANONICAL: Record<string, string> = {
  'Criminal Justice': 'social_justice',
  'Social Justice':   'social_justice',
  'Economics':        'economics',
  'Economic Security':'economics',
  'Health':           'health',
  'Education':        'education',
  'Housing':          'economics',
  'Workforce':        'workforce',
  'Demographics':     'demographic',
};

function inferDomains(keywordsRaw: string, existing?: string[], equityDomains?: string[]): string[] {
  // Use structured v2 equity_domains when available — most reliable source
  if (equityDomains && equityDomains.length > 0) {
    const mapped = equityDomains
      .map((d) => V2_DOMAIN_TO_CANONICAL[d] ?? d.toLowerCase().replace(/[^a-z]+/g, '_'))
      .filter(Boolean);
    if (mapped.length > 0) return mapped;
  }
  if (existing && existing.length > 0) return existing;
  const kw = (keywordsRaw ?? '').toLowerCase();
  const domains: string[] = [];
  if (/educat|school|teacher|student|curriculum/.test(kw)) domains.push('education');
  if (/health|medic|hospital|mental|substance|maternal/.test(kw)) domains.push('health');
  if (/hous|rent|homeown|mortgage|shelter/.test(kw)) domains.push('housing');
  if (/crimin|prison|justice|police|incarcerat|juvenile|court/.test(kw)) domains.push('social_justice');
  if (/econom|income|wage|employ|job|business|tax|labor|workforce/.test(kw)) domains.push('economics');
  return domains.length > 0 ? domains : ['social_justice'];
}

export function getLegislationBills(): Bill[] {
  return (legislationData as unknown as RawBill[])
    .map((b): Bill => ({
      id:            b.id ?? b.bill_id,
      number:        b.number ?? b.bill_number ?? '',
      title:         b.title,
      description:   b.description || b.title,
      session:       b.session || 'Nebraska Legislature 2025-2026',
      status:        b.equity_flag !== undefined
                       ? b.status
                       : mapStatusCode(b.status),
      domains:       inferDomains(b.keywords_raw ?? b.keywords ?? '', b.domains, b.equity_domains),
      summary:       b.summary ?? b.description ?? b.title,
      introduced:    b.introduced ?? b.status_date ?? '',
      sponsor:       b.sponsor ?? '',
      chamber:       b.chamber ?? (b.body === 'L' ? 'Legislature' : (b.body ?? '')),
      lastAction:    b.last_action,
      equity_domain: b.equity_domain,
      equity_flagged:(b.domain_confidence ?? 0) >= 0.8,
      equity_keyword: b.equity_keyword === 'True',
      url:           b.url || '',
    }));
}

// ─── SCHEMA-BUG-5: Domain taxonomy normalization ──────────────────────────────
// canonical_extended domains → human-readable display labels
export const DOMAIN_DISPLAY: Record<string, string> = {
  economics:     'Economic Security',
  education:     'Education',
  health:        'Health',
  social_justice:'Criminal Justice',
  workforce:     'Employment',
  demographic:   'Demographics',
  infrastructure:'Infrastructure',
  geographic:    'Geographic',
  civic:         'Civic',
};

// wireframe UI label → one or more canonical domain slugs
export const UI_DOMAIN_TO_CANONICAL: Record<string, string[]> = {
  'Economic Security': ['economics'],
  'Education':         ['education'],
  'Health':            ['health'],
  // Housing-specific indicators live under the economics domain
  'Housing':           ['economics'],
  'Criminal Justice':  ['social_justice'],
  'Employment':        ['workforce'],
  'Demographics':      ['demographic'],
};

export function normalizeDisplayDomain(canonical: string): string {
  return DOMAIN_DISPLAY[canonical] ?? canonical;
}

/** Returns all canonical domain slugs that map to a UI display label. */
export function uiDomainToCanonical(uiLabel: string): string[] {
  return UI_DOMAIN_TO_CANONICAL[uiLabel] ?? [uiLabel.toLowerCase()];
}
