'use client';

import { useState, useMemo, useEffect, type CSSProperties } from 'react';
import { ExternalLink, Info } from 'lucide-react';
import { Icon } from '@/components/icon';
import { getRaceLabel } from '@/lib/canonical/race';
import { GlossaryTerm, GlossaryIcon } from '@/components/glossary-term';
import { fetchData } from '@/lib/fetch-data';
import { CANONICAL_DOMAINS } from '@/lib/data-guards';
import LegislationRaceBasis from '@/components/legislation-race-basis';
import {
  FILTER_DOMAINS,
  POLICY_TOPICS,
  analyzeHref,
  domainsFromSearch,
  formatGapRatio,
  gapCovers,
  gapMatchesFilter,
  gapRatio,
  resolveBillDomains,
  resultsHref,
  topicLabel,
} from '@/lib/legislation-domains';

// 2026-12-18: moved here from app/legislation/page.tsx. The three raw JSON files below
// (legislation_bills_v2.json 7.9 MB, legislation_federal_bills.json 4.5 MB,
// legislation_state_bills_current.json 8.0 MB -- ~20.4 MB total) used to be statically imported
// and mapped at module scope in the server-rendered page, making them part of that route's
// edge-function bundle. Confirmed (via the Cloudflare Pages API's build logs) to be the
// dominant contributor to an 18.5 MB Worker bundle that intermittently exceeded Cloudflare's
// per-request resource limit under concurrent load (HTTP 503 / "Worker exceeded resource
// limits", reproduced directly: 1 of 8 simultaneous requests to /legislation 503'd). Fetching
// them here instead, client-side after mount, keeps them out of the edge function entirely --
// the same pattern results-client.tsx/grant-builder-client.tsx/downloads-client.tsx already use
// for their own large data files.
type RawBill = {
  bill_id: string;
  bill_number: string;
  bill_type: string;
  body: string;
  title: string;
  description: string;
  status: string;
  status_date: string;
  last_action: string;
  last_action_date: string;
  equity_keyword: string;
  keywords: string;
  url: string;
  equity_domain: string;
  equity_domains: string[];
  domain_confidence: number;
};

// Bill domain tags: the three bill files spell domains differently (display names such as
// "Criminal Justice", lowercase slugs, the old 'workforce' / 'civic_engagement' slugs). Every tag is
// resolved once, at load time, by lib/legislation-domains.ts resolveBillDomains() to either one of the
// 14 canonical data domains (CANONICAL_DOMAINS) or a legislation-only policy topic (civil_rights, other).
// Anything else is dropped, so a raw slug can never reach a chip or a tag.

type NewBillJson = {
  bill_id: string; bill_number: string; title: string; description: string;
  state: string; session: string; status: string; url: string;
  last_action: string; last_action_date: string; status_date: string;
  equity_domain: string; equity_domains: string[] | string; domain_tags: string[] | string;
  equity_keyword: boolean; domain_confidence: number;
  chamber: string; sponsor: string;
};

function toArr(val: string[] | string | null | undefined): string[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val) return [val];
  return [];
}

// Matches both bare sentinels ("Not Available", "N/A", "None", "Unknown") and the
// "Sponsor "-prefixed form LegiScan's federal feed actually uses ("Sponsor Not Available",
// 403 of 1225 federal bills) -- a prior narrowing of this check (commit 9d9b772) dropped the
// prefix and let that literal placeholder string leak into the UI as a real sponsor name.
// Single shared helper so the two call sites below can't drift apart again the same way.
function isPlaceholderSponsor(sponsor: string): boolean {
  return /^(sponsor\s+)?(not available|n\/a|none|unknown)$/i.test(sponsor.trim());
}

function mapNewBill(b: NewBillJson): Bill {
  const rawDomains = toArr(b.equity_domains);
  const domains = resolveBillDomains(rawDomains.length ? rawDomains : toArr(b.domain_tags));
  return {
    id: b.bill_id,
    number: b.bill_number,
    title: b.title,
    description: b.description || b.title,
    session: b.session,
    status: b.status,
    domains,
    summary: b.description || b.title,
    introduced: b.status_date || b.last_action_date || '',
    sponsor: (b.sponsor && !isPlaceholderSponsor(b.sponsor)) ? b.sponsor : '',
    chamber: b.chamber || '',
    lastAction: b.last_action || '',
    equity_flagged: b.domain_confidence >= 0.8,
    equity_keyword: b.equity_keyword === true,
    url: b.url || '',
  };
}

const ORDINAL_SUFFIX = (n: number): string => {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
};

// legislation_bills_v2.json carries no session field of its own -- the only clue to which
// Nebraska Legislature a bill belongs to is the session-start year in its LegiScan URL
// (.../LB1/2025 vs .../LB1/2023). Needed once the 108th Legislature's bills were added
// alongside the 109th's: bill numbering restarts every biennium, so without this, 1,728 of
// 3,866 state bills shared a bill number with an unrelated bill from the other legislature
// (e.g. two different bills both "LB1") with no way to tell them apart in the UI.
// The 109th Legislature (2025-2026) is the anchor; each legislature spans exactly 2 years,
// so this scales to further sessions pipeline-audit may add without a lookup table to update.
function sessionLabelFromUrl(url: string): string {
  const startYear = Number(url.match(/\/(\d{4})$/)?.[1]);
  if (!startYear) return 'Nebraska Legislature';
  const ordinal = 109 - (2025 - startYear) / 2;
  return `${ORDINAL_SUFFIX(ordinal)} Legislature (${startYear}-${startYear + 1})`;
}

// Status labels must match this file's STATUS_COLORS/STATUS_DISPLAY_LABELS/STATUS_TABS keys
// exactly (word order included) or a bill's status badge/filter tab silently falls back to the
// generic default. ('6'/'Dead/Failed' previously read 'Failed/Dead' here — the reversed word
// order affected 1,004 of 1,847 state bills, the largest single status bucket.)
const RAW_STATUS_MAP: Record<string, string> = {
  '1': 'Introduced', '2': 'Engrossed', '3': 'Enrolled',
  '4': 'Passed', '5': 'Vetoed', '6': 'Dead/Failed',
  '7': 'Override', '8': 'Chaptered', '9': 'Refer',
  '10': 'Report Pass', '11': 'Report DNP', '12': 'Draft',
};
// A code this map does not know is NOT an introduced bill: it goes to the visible "Other" bucket so it
// is counted, filterable and honestly labelled instead of being silently relabelled "Introduced".
export function mapRawStatus(code: string): string {
  return RAW_STATUS_MAP[code] ?? OTHER_STATUS;
}

function mapRawDomains(equityDomains: string[] | null | undefined, equityDomain: string): string[] {
  const sources = (equityDomains?.length ?? 0) > 0 ? equityDomains! : [equityDomain];
  return resolveBillDomains(sources);
}

async function fetchFederalBillsClient(): Promise<Bill[]> {
  const res = await fetchData('/data/legislation_federal_bills.json');
  const json = (await res.json()) as NewBillJson[];
  return json.map(mapNewBill);
}

async function fetchStateBillsClient(): Promise<Bill[]> {
  const [rawRes, currentRes] = await Promise.all([
    fetchData('/data/legislation_bills_v2.json'),
    fetchData('/data/legislation_state_bills_current.json'),
  ]);
  const rawBills = (await rawRes.json()) as RawBill[];
  const stateBillsCurrentJson = (await currentRes.json()) as NewBillJson[];

  // Build sponsor lookup from enriched current file (adds sponsor to matched bills)
  const sponsorMap = new Map<string, string>();
  for (const b of stateBillsCurrentJson) {
    if (b.sponsor && !isPlaceholderSponsor(b.sponsor)) {
      sponsorMap.set(b.bill_id, b.sponsor);
    }
  }
  // Always use rawBills (all bills across every Nebraska Legislature in the data) as the base
  return rawBills.map((b) => ({
    id: b.bill_id, number: b.bill_number, title: b.title,
    description: b.description || b.title, session: sessionLabelFromUrl(b.url || ''),
    status: mapRawStatus(b.status), domains: mapRawDomains(b.equity_domains, b.equity_domain),
    summary: b.description || b.title, introduced: b.status_date,
    sponsor: sponsorMap.get(b.bill_id) ?? '',
    chamber: 'Nebraska Unicameral', lastAction: b.last_action,
    equity_flagged: (b.domain_confidence ?? 0) >= 0.8,
    equity_keyword: b.equity_keyword === 'True', url: b.url || '',
  }));
}

export interface Bill {
  id: string;
  number: string;
  title: string;
  description: string;
  session: string;
  status: string;
  domains: string[];
  summary: string;
  introduced: string;
  sponsor: string;
  chamber: string;
  lastAction: string;
  equity_flagged: boolean;
  equity_keyword: boolean;
  url: string;
}

export interface CountySvgFeature {
  fips: string;
  name: string;
  path: string;
}

export interface EquityGapEntry {
  domain: string;
  label: string;
  score: number;
  color: string;
  max_rr?: number;
  driving_race?: string;
  methodology?: string;
}


// Chip / tag colors by filter slug (14 canonical data domains + the policy topics).
const DOMAIN_COLORS: Record<string, string> = {
  economics: '#1a4480',
  education: '#005ea2',
  health: '#2e8540',
  health_insurance: '#1f8b7a',
  housing: '#d83933',
  infrastructure: '#3d6b35',
  criminal_justice: '#8b4513',
  workforce_development: '#4d2c91',
  social_justice: '#5c3317',
  social_services: '#6b4c7d',
  child_family_welfare: '#c05600',
  environmental_health: '#3d7b2f',
  civic: '#7a5100',
  demographics: '#005ea2',
  civil_rights: '#c05600',
  other: '#71767a',
};

// One list drives the badge colour, the badge/tab label, the tab order and the tab counts, so a status
// can never exist in the data yet be missing from the tabs (LEG-1/LEG-2: 32 NE + 1 federal "Enrolled"
// bills were counted in All but had no tab). Ids are the strings produced by RAW_STATUS_MAP and by the
// federal feed's own status text; anything else is bucketed as OTHER_STATUS by statusBucket().
export const OTHER_STATUS = 'Other';
const STATUS_DEFS: { id: string; label: string; color: string }[] = [
  { id: 'Introduced', label: 'Introduced', color: '#71767a' },
  { id: 'Engrossed', label: 'Engrossed', color: '#c05600' },
  { id: 'Enrolled', label: 'Enrolled', color: '#1a4480' },
  { id: 'Passed', label: 'Passed', color: '#2e8540' },
  { id: 'Chaptered', label: 'Chaptered', color: '#2e8540' },
  { id: 'Vetoed', label: 'Vetoed', color: '#8b4513' },
  { id: 'Override', label: 'Veto Override', color: '#4d2c91' },
  { id: 'Refer', label: 'Referred', color: '#71767a' },
  { id: 'Report Pass', label: 'Reported Do Pass', color: '#1f8b7a' },
  { id: 'Report DNP', label: 'Reported Do Not Pass', color: '#8b4513' },
  { id: 'Draft', label: 'Draft', color: '#71767a' },
  { id: 'Dead/Failed', label: 'Failed', color: '#d83933' },
  { id: OTHER_STATUS, label: 'Other', color: '#71767a' },
];
export const STATUS_ORDER: string[] = STATUS_DEFS.map((d) => d.id);
const STATUS_COLORS: Record<string, string> = Object.fromEntries(STATUS_DEFS.map((d) => [d.id, d.color]));
const STATUS_DISPLAY_LABELS: Record<string, string> = Object.fromEntries(STATUS_DEFS.map((d) => [d.id, d.label]));

/** The tab/badge bucket a bill's status belongs to: itself when known, otherwise the visible "Other"
 *  bucket (blank, missing or never-seen statuses). Total over every input, so tab counts sum to All. */
export function statusBucket(status: string | null | undefined): string {
  return typeof status === 'string' && STATUS_ORDER.includes(status) ? status : OTHER_STATUS;
}

// The domain filter is built from CANONICAL_DOMAINS (14 data domains) via FILTER_DOMAINS; legislation-only
// topic tags that are not data domains (POLICY_TOPICS) are a separate, labelled chip group.
const ALL_CHAMBERS = ['Nebraska Unicameral', 'U.S. House', 'U.S. Senate'];
// Visually hidden, still in the accessibility tree: gives a bare "(est.)" glossary button the domain it belongs to.
const SR_ONLY: CSSProperties = {
  position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0,
};
const PAGE_SIZE = 50;

// County equity disparity index — computed dynamically from geo_indicators_county_allrace.json,
// passed in via the countyEquityData prop. A `null` score (14 low-population rural counties with
// zero data_points) means genuinely no data, not a low score — see countyFillColor()/the map
// render below, which must render a distinct "no data" state rather than defaulting to a number.

// Which counties are most impacted by each equity domain
const DOMAIN_HIGH_IMPACT: Record<string, string[]> = {
  criminal_justice: ['31055', '31173', '31109', '31043', '31153'],
  health: ['31055', '31109', '31043', '31173', '31079', '31047'],
  education: ['31055', '31109', '31043', '31037', '31173', '31079'],
  housing: ['31055', '31109', '31153', '31043', '31079', '31047'],
  economics: ['31055', '31109', '31043', '31047', '31079', '31037', '31141'],
  workforce_development: ['31055', '31043', '31047', '31079', '31037', '31141', '31119'],
  civil_rights: ['31055', '31109', '31173', '31043'],
  social_justice: ['31055', '31109', '31173'],
  demographics: ['31043', '31037', '31173', '31055', '31079', '31047'],
  infrastructure: ['31055', '31173', '31043', '31119', '31157', '31013'],
  social_services: ['31055', '31173', '31043', '31109', '31079', '31047'],
  civic: ['31173', '31055', '31109', '31043'],
  // Domains the old tagger folded into a neighbour keep that neighbour's county list.
  child_family_welfare: ['31055', '31173', '31043', '31109', '31079', '31047'],
  health_insurance: ['31055', '31109', '31043', '31173', '31079', '31047'],
  environmental_health: ['31055', '31173', '31043', '31119', '31157', '31013'],
};

// Distinct from both the blue disparity ramp and the gray domain-highlight colors below, so a
// county with no computed data reads as "no data," not as "zero"/"minimal" disparity.
const NO_DATA_FILL = '#e8e4d8';

function countyFillColor(
  fips: string,
  activeDomains: string[],
  equityData: Record<string, { score: number | null }> = {}
): string {
  const score = equityData[fips]?.score;
  if (score == null) return NO_DATA_FILL;
  if (activeDomains.length > 0) {
    const isHighImpact = activeDomains.some(d => (DOMAIN_HIGH_IMPACT[d] ?? []).includes(fips));
    if (isHighImpact) {
      if (score >= 80) return '#d7191c';
      if (score >= 60) return '#f97b31';
      return '#fed98e';
    }
    return '#d9d9d9';
  }
  if (score >= 80) return '#08519c';
  if (score >= 60) return '#2171b5';
  if (score >= 40) return '#6baed6';
  if (score >= 25) return '#bdd7e7';
  return '#eff3ff';
}

export default function LegislationClient({
  countySvgData = [],
  domainEquityData = [],
  countyEquityData = {},
}: {
  countySvgData?: CountySvgFeature[];
  domainEquityData?: EquityGapEntry[];
  countyEquityData?: Record<string, { score: number | null; median_rr: number | null }>;
}) {
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState<string[]>([]);
  const [chamberFilter, setChamberFilter] = useState<string[]>([]);
  const [statusTab, setStatusTab] = useState('');
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [page, setPage] = useState(0);
  const [equityOnly, setEquityOnly] = useState(false);
  const [billSource, setBillSource] = useState<'federal' | 'state'>('state');
  const [hoveredCounty, setHoveredCounty] = useState<{ fips: string; name: string; score: number | null; medianRR?: number | null } | null>(null);
  const [federalBills, setFederalBills] = useState<Bill[]>([]);
  const [stateBills, setStateBills] = useState<Bill[]>([]);
  const [billsLoading, setBillsLoading] = useState(true);
  const [billsLoadError, setBillsLoadError] = useState(false);

  // Old and shared links: ?domains=justice,workforce (or ?domain=health) resolve through canonicalDomain to the
  // canonical filter chips. Read once after mount, so server and first client render agree.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const fromUrl = domainsFromSearch(window.location.search);
    if (fromUrl.length > 0) setDomainFilter(fromUrl);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBillsLoading(true);
    setBillsLoadError(false);
    Promise.all([fetchFederalBillsClient(), fetchStateBillsClient()])
      .then(([fed, state]) => {
        if (cancelled) return;
        setFederalBills(fed);
        setStateBills(state);
      })
      .catch(() => {
        if (!cancelled) setBillsLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setBillsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const bills = useMemo(
    () => (billSource === 'federal' ? federalBills : stateBills),
    [billSource, federalBills, stateBills]
  );

  useEffect(() => {
    setPage(0);
  }, [search, domainFilter, chamberFilter, statusTab, equityOnly, billSource]);

  // The 14 canonical data domains, always all shown (a domain with no tagged bills reads "(0)").
  const availableDomains = FILTER_DOMAINS;

  // Both bill-source tab labels were hardcoded to a single session ("109th Legislature",
  // "119th Congress") -- wrong as soon as a second session's bills were merged into either
  // source (state first, via the 108th Legislature; federal next, via the 118th Congress),
  // since each tab covers all sessions present, not just one. Derive the actual ordinal
  // range from the bills themselves instead, so each label keeps itself accurate as more
  // sessions are added, on either source, without needing a matching code change here.
  const ordinalRange = (bills: Bill[]): { min: string; max: string } | null => {
    const ordinals = bills
      .map((b) => b.session.match(/^\d+(?:st|nd|rd|th)/)?.[0])
      .filter((o): o is string => !!o);
    if (ordinals.length === 0) return null;
    const byNumber = (o: string) => parseInt(o, 10);
    return {
      min: ordinals.reduce((a, b) => (byNumber(b) < byNumber(a) ? b : a)),
      max: ordinals.reduce((a, b) => (byNumber(b) > byNumber(a) ? b : a)),
    };
  };

  const stateLegislatureLabel = useMemo(() => {
    const range = ordinalRange(stateBills);
    if (!range) return 'Nebraska Bills';
    return range.min === range.max
      ? `Nebraska Bills (${range.min} Legislature)`
      : `Nebraska Bills (${range.min}–${range.max} Legislature)`;
  }, [stateBills]);

  const federalCongressRange = useMemo(() => ordinalRange(federalBills), [federalBills]);
  const federalCongressLabel = federalCongressRange
    ? federalCongressRange.min === federalCongressRange.max
      ? `Federal Bills (${federalCongressRange.max} Congress)`
      : `Federal Bills (${federalCongressRange.min}–${federalCongressRange.max} Congress)`
    : 'Federal Bills';
  // A Congress starts January 3 of an odd year and runs 2 years; anchored on the 119th
  // starting 2025 so this keeps working as further Congresses are added either direction.
  const currentCongressStartYear = federalCongressRange
    ? 2025 - (119 - parseInt(federalCongressRange.max, 10)) * 2
    : 2025;

  const equityCount = useMemo(
    () => bills.filter((b) => b.equity_flagged || b.equity_keyword).length,
    [bills]
  );

  // L4: per-domain bill counts for chip badges
  const domainCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    bills.forEach((b) => {
      b.domains.forEach((d) => { counts[d] = (counts[d] ?? 0) + 1; });
    });
    return counts;
  }, [bills]);

  // Data-driven chamber chips — only show chambers that have at least one bill
  const availableChambers = useMemo(() => {
    const chamberSet = new Set<string>();
    bills.forEach((b) => { if (b.chamber) chamberSet.add(b.chamber); });
    return ALL_CHAMBERS.filter((c) => chamberSet.has(c));
  }, [bills]);

  // Per-status counts after all OTHER filters (equity/search/domain/chamber), used by tab labels
  const statusCounts = useMemo((): Record<string, number> => {
    const q = search.toLowerCase();
    const base = bills.filter((b) => {
      if (equityOnly && !b.equity_flagged && !b.equity_keyword) return false;
      if (q && !b.title.toLowerCase().includes(q) && !b.number.toLowerCase().includes(q) && !b.summary.toLowerCase().includes(q) && !b.sponsor.toLowerCase().includes(q)) return false;
      if (domainFilter.length > 0 && !b.domains.some((d) => domainFilter.includes(d))) return false;
      if (chamberFilter.length > 0 && !chamberFilter.includes(b.chamber)) return false;
      return true;
    });
    const counts: Record<string, number> = { '': base.length };
    for (const id of STATUS_ORDER) counts[id] = 0;
    for (const bill of base) counts[statusBucket(bill.status)] += 1;
    return counts;
  }, [bills, equityOnly, search, domainFilter, chamberFilter]);

  const filteredBills = useMemo(() => {
    return bills.filter((b) => {
      // BUG-L0b fix: apply equity filter when toggle is on
      if (equityOnly && !b.equity_flagged && !b.equity_keyword) return false;

      const q = search.toLowerCase();
      const matchesSearch =
        !q ||
        b.title.toLowerCase().includes(q) ||
        b.number.toLowerCase().includes(q) ||
        b.summary.toLowerCase().includes(q) ||
        b.sponsor.toLowerCase().includes(q);
      const matchesDomain =
        domainFilter.length === 0 || b.domains.some((d) => domainFilter.includes(d));
      const matchesChamber =
        chamberFilter.length === 0 || chamberFilter.includes(b.chamber);
      const matchesStatus = statusTab === '' || statusBucket(b.status) === statusTab;
      return matchesSearch && matchesDomain && matchesChamber && matchesStatus;
    });
  }, [bills, search, domainFilter, chamberFilter, statusTab, equityOnly]);

  // LEG-9: reactive equity count — updates as other filters change
  const filteredEquityCount = useMemo(
    () => filteredBills.filter((b) => b.equity_flagged || b.equity_keyword).length,
    [filteredBills]
  );

  const totalPages = Math.ceil(filteredBills.length / PAGE_SIZE);
  const pagedBills = filteredBills.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  function toggleDomain(d: string) {
    setDomainFilter((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  }

  function toggleChamber(c: string) {
    setChamberFilter((prev) =>
      prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]
    );
  }

  function toggleBillExpand(bill: Bill) {
    setSelectedBill((prev) => (prev?.id === bill.id ? null : bill));
  }

  function renderTopicChip(d: string) {
    const active = domainFilter.includes(d);
    return (
      <button
        type="button"
        key={d}
        onClick={() => toggleDomain(d)}
        aria-pressed={active}
        className={`legislation-chip${active ? ' legislation-chip--active' : ''}`}
        style={active ? { background: DOMAIN_COLORS[d], borderColor: DOMAIN_COLORS[d], color: '#fff' } : {}}
      >
        {topicLabel(d)}
        <span className="legislation-chip-count" style={{ fontSize: '0.75em', opacity: 0.72, marginLeft: '0.25em' }}>
          ({domainCounts[d] ?? 0})
        </span>
      </button>
    );
  }

  return (
    <div>
      {/* Federal/State source toggle */}
      <div className="legislation-source-tabs" role="tablist" aria-label="Select bill source">
        {(['state', 'federal'] as const).map((src) => {
          const count = src === 'federal' ? federalBills.length : stateBills.length;
          const label = src === 'federal' ? federalCongressLabel : stateLegislatureLabel;
          return (
            <button
              type="button"
              key={src}
              role="tab"
              aria-selected={billSource === src}
              /* Resets every filter, search included, when switching source -- a search term
                 specific to the old source (a Nebraska bill number, e.g.) otherwise survives the
                 switch and can silently zero out the new source's results with no clear
                 explanation beyond a "Clear filters" button the user has no reason to expect. */
              onClick={() => { setBillSource(src); setSearch(''); setDomainFilter([]); setChamberFilter([]); setStatusTab(''); }}
              className={`legislation-source-tab${billSource === src ? ' legislation-source-tab--active' : ''}`}
            >
              {label}
              <span style={{ fontSize: '0.8em', opacity: 0.75, marginLeft: '0.35em' }}>({count})</span>
            </button>
          );
        })}
      </div>

      {/* L-3: Data currency note for federal bills */}
      {billSource === 'federal' && (
        <div style={{ background: '#f8f9fa', border: '1px solid #e5e7eb', borderRadius: 6, padding: '0.6rem 1rem', marginTop: '0.5rem', marginBottom: '0.5rem', fontSize: '0.825rem', color: '#3d4551', display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
          <span style={{ fontSize: '1em', flexShrink: 0, marginTop: 1 }}><Icon icon={Info} /></span>
          <span>
            <strong>Data currency:</strong> {federalCongressRange && federalCongressRange.min !== federalCongressRange.max
              ? <>Federal bills span the {federalCongressRange.min}–{federalCongressRange.max} Congress. Only the current {federalCongressRange.max} Congress (January 3, {currentCongressStartYear}–present) is still active; earlier Congresses are historical and no longer update.</>
              : <>Federal bills reflect the {federalCongressRange?.max ?? '119th'} Congress (January 3, {currentCongressStartYear}–present).</>}
            {' '}Bill status is updated from{' '}
            <a href="https://legiscan.com" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--g-primary, #005ea2)' }}>LegiScan</a>{' '}
            and may lag by up to 48 hours. Bills not yet tracked may appear after the next scheduled data refresh.
          </span>
        </div>
      )}

      {/* L1: inline filter bar — replaces sidebar for 3-panel layout */}
      <div className="legislation-filter-bar">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search title, number, sponsor…"
          className="legislation-search-input"
          aria-label="Search legislation"
        />
        {availableDomains.length > 0 && (
          <div className="legislation-filter-chips" role="group" aria-label="Filter by domain">
            <span className="legislation-chip-group-label" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#565c65', alignSelf: 'center' }}>
              Domain ({CANONICAL_DOMAINS.length})
            </span>
            {availableDomains.map((d) => renderTopicChip(d))}
          </div>
        )}
        <div className="legislation-filter-chips" role="group" aria-label="Filter by policy topic">
          <span
            className="legislation-chip-group-label"
            title="Legislation-only tags that are not data domains"
            style={{ fontSize: '0.75rem', fontWeight: 600, color: '#565c65', alignSelf: 'center' }}
          >
            Policy topic
          </span>
          {POLICY_TOPICS.map((t) => renderTopicChip(t.slug))}
        </div>
        {availableChambers.length > 1 && (
          <div className="legislation-filter-chips">
            {availableChambers.map((c) => (
              <button
                type="button"
                key={c}
                onClick={() => toggleChamber(c)}
                className={`legislation-chip${chamberFilter.includes(c) ? ' legislation-chip--active' : ''}`}
              >
                {c}
              </button>
            ))}
          </div>
        )}
        {(search || domainFilter.length > 0 || chamberFilter.length > 0) && (
          <button
            type="button"
            // "Clear filters" reset search/domain/chamber/status but never the equity-only
            // toggle -- confirmed live: toggle it on, apply any filter, click Clear filters,
            // and `aria-pressed` on the toggle stays "true" while everything else resets.
            onClick={() => { setSearch(''); setDomainFilter([]); setChamberFilter([]); setStatusTab(''); setEquityOnly(false); }}
            className="legislation-clear-btn"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Bill list */}
      <div className="legislation-main">
        {/* BUG-L0b fix: equity-only toggle */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            marginBottom: '1rem',
            padding: '0.625rem 1rem',
            background: equityOnly ? '#f0f7ff' : '#f9f9f9',
            borderRadius: '8px',
            border: `2px solid ${equityOnly ? '#005ea2' : '#dfe1e2'}`,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => setEquityOnly((v) => !v)}
            aria-pressed={equityOnly}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
              fontFamily: 'inherit',
            }}
          >
            {/* Toggle track */}
            <span
              style={{
                display: 'inline-block',
                width: 36,
                height: 20,
                borderRadius: 10,
                background: equityOnly ? '#005ea2' : '#a9aeb1',
                position: 'relative',
                transition: 'background 0.2s',
                flexShrink: 0,
              }}
            >
              {/* Toggle thumb */}
              <span
                style={{
                  position: 'absolute',
                  top: 2,
                  left: equityOnly ? 18 : 2,
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  background: '#fff',
                  transition: 'left 0.2s',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                }}
              />
            </span>
            <span
              style={{
                fontWeight: 700,
                fontSize: '0.875rem',
                color: equityOnly ? '#162e51' : '#71767a',
              }}
            >
              Show equity-relevant bills only
            </span>
          </button>
          <GlossaryIcon glossaryKey="equity-flagged" />
          <span style={{ fontSize: '0.78rem', color: '#71767a', marginLeft: 'auto' }}>
            {filteredEquityCount} of {filteredBills.length} bills flagged for equity relevance
          </span>
        </div>

        {/* Status tabs */}
        <div className="legislation-status-tabs" role="tablist" aria-label="Filter by status">
          {[{ id: '', label: 'All' }, ...STATUS_DEFS]
            .filter((tab) => tab.id === '' || tab.id === statusTab || (statusCounts[tab.id] ?? 0) > 0)
            .map((tab) => (
            <button
              type="button"
              key={tab.id}
              role="tab"
              aria-selected={statusTab === tab.id}
              onClick={() => setStatusTab(tab.id)}
              className={`legislation-status-tab${statusTab === tab.id ? ' legislation-status-tab--active' : ''}`}
            >
              {tab.label}
              <span style={{ fontSize: '0.75em', opacity: 0.72, marginLeft: '0.3em' }}>
                ({statusCounts[tab.id] ?? 0})
              </span>
            </button>
          ))}
        </div>

        <div className="legislation-results-header">
          <span className="legislation-count">
            {filteredBills.length} bill{filteredBills.length !== 1 ? 's' : ''}
            {totalPages > 1 && ` · page ${page + 1} of ${totalPages}`}
          </span>
        </div>

        {billsLoading ? (
          <div className="legislation-empty">Loading legislation data…</div>
        ) : billsLoadError ? (
          <div className="legislation-empty">Couldn&apos;t load legislation data. Try reloading the page.</div>
        ) : filteredBills.length === 0 ? (
          <div className="legislation-empty">No bills match your filters.</div>
        ) : (
          <ul className="legislation-list">
            {pagedBills.map((bill) => {
              const isEquity = bill.equity_flagged || bill.equity_keyword;
              const isSelected = selectedBill?.id === bill.id;
              return (
                <li key={bill.id}>
                  {/*
                   * BUG-L0b fix: outer div replaces the original button wrapper so we can place
                   * a proper <a> (LegiScan link) as a sibling to the expand toggle, avoiding
                   * invalid <a>-inside-<button> HTML. Visual distinction via borderLeft + opacity.
                   */}
                  <div
                    className={`legislation-bill-card${isSelected ? ' legislation-bill-card--selected' : ''}`}
                    style={{
                      // BUG-L0b: green left accent for equity bills, gray for non-equity
                      borderLeft: isEquity ? '4px solid #2e8540' : '4px solid #dfe1e2',
                      opacity: isEquity ? 1 : 0.72,
                      cursor: 'default',
                    }}
                  >
                    {/* Clickable region: header + title + description preview */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleBillExpand(bill)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleBillExpand(bill);
                        }
                      }}
                      aria-expanded={isSelected}
                      aria-label={`${bill.number}: ${bill.title}. Press Enter to ${isSelected ? 'collapse' : 'expand'}.`}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className="legislation-bill-header">
                        <span className="legislation-bill-number">{bill.number}</span>
                        <span
                          className="legislation-status-badge"
                          style={{ background: STATUS_COLORS[statusBucket(bill.status)] }}
                        >
                          {STATUS_DISPLAY_LABELS[statusBucket(bill.status)]}
                        </span>
                        {bill.equity_flagged && (
                          <span className="legislation-equity-badge legislation-equity-badge--flagged">
                            <GlossaryTerm glossaryKey="equity-flagged">Equity Flagged</GlossaryTerm>
                          </span>
                        )}
                        {bill.equity_keyword && (
                          <span className="legislation-equity-badge legislation-equity-badge--keyword">
                            <GlossaryTerm glossaryKey="equity-keyword">Equity Keyword</GlossaryTerm>
                          </span>
                        )}
                      </div>

                      <div className="legislation-bill-title">{bill.title}</div>

                      {/* LEG-5: only show description when it differs from the title */}
                      {bill.description && bill.description !== bill.title && (
                        <div className="legislation-bill-description">
                          {bill.description}
                        </div>
                      )}
                    </div>

                    {/* Meta row — always visible; LegiScan link is a proper <a> here (BUG-L2 fix) */}
                    <div
                      className="legislation-bill-meta"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.25rem 0.75rem',
                        flexWrap: 'wrap',
                        marginTop: '0.375rem',
                      }}
                    >
                      <span>{bill.session}</span>
                      {bill.sponsor ? <span>· {bill.sponsor}</span> : null}
                      {bill.url && (
                        <a
                          href={bill.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="legislation-bill-link"
                          style={{ marginLeft: 'auto', fontSize: '0.8rem', whiteSpace: 'nowrap' }}
                        >
                          View on LegiScan <Icon icon={ExternalLink} />
                        </a>
                      )}
                    </div>

                    {/* Domain tags */}
                    <div className="legislation-domain-tags" style={{ marginTop: '0.5rem' }}>
                      {bill.domains.map((d) => (
                        <span
                          key={d}
                          className="legislation-domain-tag"
                          style={{ background: DOMAIN_COLORS[d] ?? '#005ea2' }}
                        >
                          {topicLabel(d)}
                        </span>
                      ))}
                    </div>

                    {/* Expanded detail */}
                    {isSelected && (
                      <div className="legislation-bill-detail">
                        {/* the card above already shows the full description; repeat only a summary that adds something */}
                        {bill.summary && bill.summary !== bill.description && bill.summary !== bill.title && (
                          <p className="legislation-bill-summary">{bill.summary}</p>
                        )}
                        <dl className="legislation-bill-dl">
                          {bill.sponsor && (
                            <>
                              <dt>Sponsor</dt>
                              <dd>{bill.sponsor}</dd>
                            </>
                          )}
                          {/* BUG-L10: page.tsx has no real introduction-date field to map --
                              bill.introduced comes from status_date (when the bill reached its
                              CURRENT status), falling back to last_action_date. Labeling that
                              "Introduced" was actively wrong for any bill past that stage: two
                              Appropriation bills (LB365A, LB1127A) showed "Introduced April 16"
                              after "Last Action: Approved by Governor April 14" -- introduced
                              two days after being signed into law. Label the date for what it
                              actually is instead of pretending it marks introduction. */}
                          <dt>{STATUS_DISPLAY_LABELS[statusBucket(bill.status)]} Date</dt>
                          <dd>
                            {bill.introduced
                              ? /* bill.introduced is a date-only string (e.g. "2026-04-17") with
                                   no time component -- per spec, `new Date()` parses that as UTC
                                   midnight. Formatting it in the viewer's local time zone (the
                                   default with no `timeZone` option) shifts the displayed calendar
                                   date back a day for anyone west of UTC, Nebraska's own Central
                                   time included: this bill's real date, 2026-04-17, rendered as
                                   "April 16, 2026" when checked live from a Chicago-zoned browser.
                                   Anchoring the format to UTC displays the stored date as-is. */
                                new Date(bill.introduced).toLocaleDateString('en-US', {
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                  timeZone: 'UTC',
                                })
                              : 'Unknown'}
                          </dd>
                          <dt>Last Action</dt>
                          <dd>{bill.lastAction || 'None recorded'}</dd>
                          <dt>Chamber</dt>
                          <dd>{bill.chamber}</dd>
                        </dl>
                        <div className="legislation-detail-links">
                          {bill.url && (
                            <a
                              href={bill.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="legislation-bill-link"
                            >
                              View full bill on LegiScan <Icon icon={ExternalLink} />
                            </a>
                          )}
                          {(() => {
                            // /results takes ?domains= and only knows data domains; a bill tagged only
                            // with a policy topic (civil rights, other) has no related-indicator page.
                            const dataDomain = bill.domains.find((d) => resultsHref(d));
                            const href = dataDomain ? resultsHref(dataDomain) : null;
                            return href ? (
                              <a href={href} className="legislation-related-link">
                                View related indicators →
                              </a>
                            ) : null;
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="legislation-pagination" role="navigation" aria-label="Pagination">
            <button
              type="button"
              className="legislation-page-btn"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              aria-label="Previous page"
            >
              ← Prev
            </button>
            {(() => {
              const pages: (number | 'ellipsis-start' | 'ellipsis-end')[] = [];
              if (totalPages <= 7) {
                for (let i = 0; i < totalPages; i++) pages.push(i);
              } else {
                pages.push(0);
                if (page > 2) pages.push('ellipsis-start');
                for (let i = Math.max(1, page - 1); i <= Math.min(totalPages - 2, page + 1); i++) pages.push(i);
                if (page < totalPages - 3) pages.push('ellipsis-end');
                pages.push(totalPages - 1);
              }
              return pages.map((p) =>
                p === 'ellipsis-start' || p === 'ellipsis-end' ? (
                  <span key={p} className="legislation-page-ellipsis">…</span>
                ) : (
                  <button
                    type="button"
                    key={p}
                    className={`legislation-page-btn${page === p ? ' legislation-page-btn--active' : ''}`}
                    onClick={() => setPage(p)}
                    aria-current={page === p ? 'page' : undefined}
                    aria-label={`Page ${p + 1}`}
                  >
                    {p + 1}
                  </button>
                )
              );
            })()}
            <button
              type="button"
              className="legislation-page-btn"
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page === totalPages - 1}
              aria-label="Next page"
            >
              Next →
            </button>
          </div>
        )}

        <p className="legislation-disclaimer">
          Bill data is updated periodically. For official legislative status, visit{' '}
          <a href="https://nebraskalegislature.gov" target="_blank" rel="noopener noreferrer">
            nebraskalegislature.gov
          </a>{' '}
          or{' '}
          <a href="https://congress.gov" target="_blank" rel="noopener noreferrer">
            congress.gov
          </a>
          .
        </p>

        {/* Section 1: County Impact Geography */}
        {countySvgData.length > 0 && (
          <div style={{ marginTop: '2rem', borderTop: '1px solid #dfe1e2', paddingTop: '1.5rem' }}>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ fontSize: '1rem', fontWeight: 700, color: '#162e51' }}>
                County Impact Geography
              </div>
              <div style={{ fontSize: '0.8rem', color: '#71767a', marginTop: '0.25rem' }}>
                Nebraska statewide · 93 counties · equity disparity index
                {domainFilter.length > 0 && (
                  <span style={{ color: '#005ea2', fontWeight: 600, marginLeft: '0.5rem' }}>
                    · {domainFilter.map(topicLabel).join(', ')} impact highlighted
                  </span>
                )}
              </div>
            </div>

            <div style={{ position: 'relative' }}>
              <svg
                viewBox="0 0 800 354"
                xmlns="http://www.w3.org/2000/svg"
                style={{ width: '100%', height: 'auto', display: 'block', background: '#f0f4f8', borderRadius: 8, border: '1px solid #dfe1e2' }}
                aria-label="Nebraska county equity disparity map"
                role="img"
              >
                {countySvgData.map(county => {
                  const score = countyEquityData[county.fips]?.score ?? null;
                  const fill = countyFillColor(county.fips, domainFilter, countyEquityData);
                  const isHighlighted = domainFilter.length > 0 &&
                    domainFilter.some(d => (DOMAIN_HIGH_IMPACT[d] ?? []).includes(county.fips));
                  return (
                    <path
                      key={county.fips}
                      d={county.path}
                      fill={fill}
                      stroke="#ffffff"
                      strokeWidth={isHighlighted ? 1.5 : 0.5}
                      opacity={domainFilter.length > 0 && !isHighlighted ? 0.45 : 1}
                      onMouseEnter={() => setHoveredCounty({ fips: county.fips, name: county.name, score, medianRR: countyEquityData[county.fips]?.median_rr })}
                      onMouseLeave={() => setHoveredCounty(null)}
                      style={{ cursor: 'default', transition: 'opacity 0.15s' }}
                    >
                      {/* A single template-string child, not interleaved {expr} {expr} children -- the
                          latter gives <title> an array of 3 children, which React's SSR renderer and
                          client renderer serialize inconsistently (confirmed via React's own dev warning:
                          "React expects the children prop of <title> tags to be a string, number, or
                          object with a novel toString method but found an Array with length 3 instead"),
                          producing a real hydration mismatch on this exact element (reproduced locally:
                          only 1 of 93 county <path> elements was present in the raw SSR HTML, vs. all 93
                          after React discarded it and did a full client re-render). */}
                      <title>{`${county.name} County · ${score != null ? `Equity Index: ${score}/100` : 'No equity index data available for this county'}`}</title>
                    </path>
                  );
                })}
              </svg>

              {hoveredCounty && (
                <div style={{
                  position: 'absolute', top: 8, left: 8,
                  background: 'rgba(22,46,81,0.92)', color: '#fff',
                  borderRadius: 6, padding: '6px 10px', fontSize: '0.8rem',
                  pointerEvents: 'none', zIndex: 10,
                }}>
                  <strong>{hoveredCounty.name} County</strong>
                  <span style={{ marginLeft: '0.5rem', opacity: 0.85 }}>
                    {hoveredCounty.score != null ? (
                      <>
                        Disparity Index: {hoveredCounty.score}/100
                        {hoveredCounty.medianRR != null && (
                          <span style={{ marginLeft: '0.5rem', opacity: 0.75 }}>
                            · median RR {hoveredCounty.medianRR.toFixed(2)}×
                          </span>
                        )}
                      </>
                    ) : (
                      'No equity index data (sample too small to compute for this county)'
                    )}
                  </span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap', fontSize: '0.78rem', color: '#71767a' }}>
              {domainFilter.length > 0 ? (
                <>
                  <span style={{ fontWeight: 600 }}>Domain impact:</span>
                  {([['#d7191c','High'],['#f97b31','Moderate'],['#fed98e','Lower'],['#d9d9d9','Minimal']] as [string, string][]).map(([bg, label]) => (
                    <span key={bg} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span style={{ display: 'inline-block', width: 14, height: 14, background: bg, borderRadius: 2 }} />
                      {label}
                    </span>
                  ))}
                </>
              ) : (
                <>
                  <span style={{ fontWeight: 600 }}>Equity disparity:</span>
                  {([['#eff3ff','Low'],['#bdd7e7',''],['#6baed6',''],['#2171b5',''],['#08519c','High'],[NO_DATA_FILL,'No data']] as [string, string][]).map(([bg, label]) => (
                    <span key={bg} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span style={{ display: 'inline-block', width: 14, height: 14, background: bg, borderRadius: 2 }} />
                      {label}
                    </span>
                  ))}
                </>
              )}
            </div>
            {/* interpretability-audit: this was a trailing, dimmed (opacity 0.7) fragment of
                the legend row above, easy to miss, and "symmetric rate ratio" was never
                defined. Promoted to its own line, full opacity, with both fixed. */}
            <div style={{ marginTop: '0.4rem', fontSize: '0.76rem', color: '#3d4551' }}>
              Disparity Index = percentile rank of each county&rsquo;s median symmetric rate ratio
              (the Rate Ratio adjusted so that, e.g., &ldquo;twice the reference rate&rdquo; and
              &ldquo;half the reference rate&rdquo; count as equally far from parity) across racial
              groups vs. the reference group · ACS 2022 economic indicators. This is a separate
              0–100 scale from the Results page&rsquo;s REI score and is not directly comparable to it.
            </div>

            <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: '#f0f7ff', borderRadius: 6, fontSize: '0.82rem', color: '#162e51', border: '1px solid #ccd9ea' }}>
              {domainFilter.length > 0 ? (
                <>
                  <strong>Most impacted counties</strong> for{' '}
                  {domainFilter.map(topicLabel).join(' & ')}:{' '}
                  {domainFilter
                    .flatMap(d => DOMAIN_HIGH_IMPACT[d] ?? [])
                    .filter((fips, i, arr) => arr.indexOf(fips) === i)
                    .slice(0, 5)
                    .map(fips => {
                      const c = countySvgData.find(x => x.fips === fips);
                      return c ? c.name : null;
                    })
                    .filter(Boolean)
                    .join(', ')
                  } counties show the greatest documented racial equity disparity for this domain.
                </>
              ) : (
                <>
                  <strong>Douglas County (Omaha)</strong> has the state&apos;s widest racial equity gaps across
                  criminal justice, health, housing, and economic domains. <strong>Thurston County</strong> shows
                  the highest American Indian/Alaska Native disparity. Select a domain above to highlight county-level impact.
                </>
              )}
            </div>
          </div>
        )}

        {/* Section 2: Equity Disparity Impact Analysis */}
        {domainEquityData.length > 0 && (
          <div style={{ marginTop: '2rem', borderTop: '1px solid #dfe1e2', paddingTop: '1.5rem' }}>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ fontSize: '1rem', fontWeight: 700, color: '#162e51' }}>
                Equity Disparity Impact
              </div>
              <div style={{ fontSize: '0.8rem', color: '#71767a', marginTop: '0.25rem' }}>
                How {billSource === 'state' ? 'Nebraska' : 'federal'} legislation maps to documented racial disparities · Rate ratios by domain
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.75rem' }}>
              {(domainFilter.length > 0
                ? domainEquityData.filter(g => gapMatchesFilter(g.domain, domainFilter))
                : domainEquityData
              ).map(gap => {
                // housing_infrastructure is one score covering two canonical domains; every other gap entry covers one
                const covers = gapCovers(gap.domain);
                const billDomain = covers[0] ?? gap.domain;
                const domainBillCount = filteredBills.filter(b => b.domains.some(d => covers.includes(d))).length;
                const equityBillCount = filteredBills.filter(b =>
                  b.domains.some(d => covers.includes(d)) && (b.equity_flagged || b.equity_keyword)
                ).length;
                const ratio = gapRatio(gap.max_rr);
                const highImpactCounties = (DOMAIN_HIGH_IMPACT[billDomain] ?? [])
                  .slice(0, 3)
                  .map(fips => {
                    const c = countySvgData.find(x => x.fips === fips);
                    return c ? c.name : null;
                  })
                  .filter(Boolean) as string[];

                return (
                  <div key={gap.domain} style={{
                    border: `1px solid ${gap.color}44`,
                    borderTop: `3px solid ${gap.color}`,
                    borderRadius: 8,
                    padding: '0.875rem',
                    background: '#fff',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                      <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#162e51' }}>
                        {gap.label}
                        {gap.methodology === 'evidence_based_estimate' && (
                          <GlossaryTerm glossaryKey="evidence-based-estimate" style={{ marginLeft: '0.3rem' }}>
                            <span style={{ fontSize: '0.72em', fontWeight: 400, opacity: 0.7 }}>
                              (est.)
                              <span style={SR_ONLY}>{` ${gap.label}: evidence-based estimate, not computed from Atlas data. Open definition.`}</span>
                            </span>
                          </GlossaryTerm>
                        )}
                      </span>
                      <span style={{
                        background: gap.color, color: '#fff',
                        borderRadius: 4, padding: '1px 7px', fontSize: '0.75rem', fontWeight: 700,
                        whiteSpace: 'nowrap', marginLeft: '0.5rem',
                      }}>
                        {gap.score}/100
                      </span>
                    </div>

                    <div style={{ height: 6, background: '#f0f0f0', borderRadius: 3, marginBottom: '0.5rem', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${gap.score}%`, background: gap.color, borderRadius: 3 }} />
                    </div>

                    <div style={{ fontSize: '0.78rem', color: '#71767a', lineHeight: 1.6 }}>
                      {gap.max_rr !== undefined && (
                        <div>
                          Rate ratio: <strong style={{ color: '#162e51' }}>{formatGapRatio(gap.max_rr)}</strong>
                          {ratio != null && ratio > 1 && gap.driving_race && (
                            <span style={{ marginLeft: '0.25rem' }}>
                              ({getRaceLabel(gap.driving_race)} pop. most affected)
                            </span>
                          )}
                        </div>
                      )}
                      {highImpactCounties.length > 0 && (
                        <div style={{ marginTop: '0.2rem' }}>
                          High-impact: <span style={{ color: '#162e51' }}>{highImpactCounties.join(', ')}</span>
                        </div>
                      )}
                      <div style={{ marginTop: '0.35rem' }}>
                        <span style={{ color: '#005ea2', fontWeight: 600 }}>{equityBillCount}</span> equity-flagged
                        {domainBillCount !== equityBillCount && (
                          <span style={{ opacity: 0.7 }}> of {domainBillCount} total</span>
                        )} bills in view
                      </div>
                    </div>

                    <a
                      href={analyzeHref(billDomain)}
                      style={{
                        display: 'inline-block', marginTop: '0.625rem',
                        fontSize: '0.78rem', color: gap.color, fontWeight: 600,
                        textDecoration: 'none',
                      }}
                    >
                      Analyze {gap.label} disparities →
                    </a>
                  </div>
                );
              })}
            </div>

            {domainFilter.length === 0 && domainEquityData.length > 1 && (
              <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: '#71767a', textAlign: 'center' }}>
                Showing all {domainEquityData.length} domain scores, widest gap first.
                Select domain filters above to focus the equity impact analysis.
              </div>
            )}
            <div style={{ marginTop: '0.75rem' }}>
              <LegislationRaceBasis domains={domainEquityData.flatMap(g => gapCovers(g.domain))} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
