import homeStatsData from '@/public/data/home_stats.json';
import canonicalAllraceData from '@/public/data/canonical_extended_allrace.json';
import geoCrosswalkData from '@/public/data/geo_crosswalk.json';
import legislationData from '@/public/data/legislation_bills.json';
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

function mapRaceCode(raceCode: string, raceLabel?: string): string {
  return (
    RACE_CODE_TO_GROUP[raceCode] ??
    RACE_LABEL_TO_GROUP[(raceLabel ?? '').toLowerCase()] ??
    raceCode.toLowerCase()
  );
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
// BUG-M5: total_indicators in home_stats.json is stale (77); override to 294,
// matching the number of classified indicators in lib/indicator-directions.ts.
export function getHomeStats(): HomeStats {
  const raw = homeStatsData as unknown as HomeStats;
  return {
    ...raw,
    total_indicators: 294,
    race_groups: 7,
    equity_gaps: (raw.equity_gaps ?? []).filter(
      (g) => !g.unit?.includes('_and_') && (g.rate_ratio == null || Math.abs(g.rate_ratio) < 1000),
    ),
  };
}

// ─── SCHEMA-BUG-1: canonical_extended_allrace.json normalization ──────────────
export function getAllRaceRows(): IndicatorRow[] {
  const raw = canonicalAllraceData as unknown as RawAllraceRow[];
  const rateRatios = computeRateRatios(raw);
  return raw.map((r): IndicatorRow => ({
    indicator_id: r.indicator_id,
    domain:         r.domain,
    geography_id:   'NE',
    race_group:     mapRaceCode(r.race_code, r.race_label),
    race_code:      r.race_code,
    race_label:     r.race_label,
    value:          r.value,
    year:           typeof r.vintage_year === 'number' ? Math.round(r.vintage_year) : 0,
    vintage_year:   r.vintage_year ?? null,
    label:          r.label,
    unit:           r.unit,
    vintage:        r.vintage,
    source_file:    r.source_file,
    geography_level: r.geography_level ?? 'state',
    suppressed:     r.value === null,
    rate_ratio:     rateRatios.get(r.indicator_id),
  }));
}

export function getGeoCrosswalk(): GeoCrosswalkEntry[] {
  return geoCrosswalkData as unknown as GeoCrosswalkEntry[];
}

// ─── legislation_bills.json actual pipeline schema ───────────────────────────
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

function inferDomains(keywordsRaw: string, existing?: string[]): string[] {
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
      id:         b.id ?? b.bill_id,
      number:     b.number ?? b.bill_number ?? '',
      title:      b.title,
      session:    b.session || 'Nebraska Legislature 2025-2026',
      status:     b.equity_flag !== undefined
                    ? b.status
                    : mapStatusCode(b.status),
      domains:    inferDomains(b.keywords_raw ?? b.keywords ?? '', b.domains),
      summary:    b.summary ?? b.description ?? b.title,
      introduced: b.introduced ?? b.status_date ?? '',
      sponsor:    b.sponsor ?? '',
      chamber:    b.chamber ?? (b.body === 'L' ? 'Legislature' : (b.body ?? '')),
      lastAction: b.last_action,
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
