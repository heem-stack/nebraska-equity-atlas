'use client';

import { useState, useMemo } from 'react';
import { buildGrantDoc } from '@/lib/grant-doc';
import { getRaceLabel, RACE_LABELS } from '@/lib/canonical/race';
import { resolveDomainAlias, getDomainLabel, getDomainCatalog } from '@/lib/canonical/domains';
import { GlossaryTerm } from '@/components/glossary-term';

// ============= Exported types (used by page.tsx server component) =============

export interface HeadlineIndicator {
  indicator_id: string;
  domain: string;
  label: string;
  unit: string;
  black: number;
  white: number;
  rate_ratio: number;
  vintage: string;
}

export interface EquityGapItem {
  indicator_id: string;
  label: string;
  domain: string;
  black: number;
  white: number;
  rate_ratio: number;
  unit: string;
  vintage?: string;
}

export interface HomeStats {
  totalIndicators?: number;
  totalDomains?: number;
  totalRaceGroups?: number;
  totalGeoUnits?: number;
  totalDataRows?: number;
  headline_indicators: HeadlineIndicator[];
  topEquityGaps: EquityGapItem[];
}

export interface HP2030Benchmark {
  target: number;
  year: number;
  objective_id: string;
  description: string;
}

export type HP2030Benchmarks = Record<string, HP2030Benchmark>;

export interface GeoEntry {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
  parent_cbsa: string;
}

export interface DomainMeta {
  domain: string;
  url_slug: string;
  display_label: string;
  indicator_count: number;
  race_groups: number;
  earliest_year: string;
  latest_year: string;
  status: string;
}

// A supplementary statewide value for an HP2030 indicator that home_stats.json doesn't curate
// (home_stats.json only carries 5 indicators; the other 15 of CNA's 20 HP2030 keys have no
// per-geography data anywhere in the pipeline -- downloads_meta.json shows rowCount:1 for every
// one of them -- but DO have a real current Nebraska value sitting unparsed in hp2030_benchmarks.
// json's own description prose). displayMode says which honest comparison the data actually
// supports: it is not always a Black-vs-White pair, because the source data itself isn't always
// a Black-vs-White pair. See public/data/cna_hp2030_statewide_supplement.json's own _meta entry
// for the full rationale.
export interface StatewideSupplement {
  displayMode: 'black_white' | 'black_vs_national' | 'overall' | 'ratio_only' | 'geographic';
  black?: number;
  white?: number;
  nationalBenchmark?: number;
  overall?: number;
  blackJailShare?: number;
  blackPopulationShare?: number;
  overRepresentationRatio?: number;
  value?: number;
  unit?: string;
  vintage?: string;
  note?: string;
}

export type StatewideSupplements = Record<string, StatewideSupplement>;

export interface CNAPageProps {
  homeStats: HomeStats;
  hp2030: HP2030Benchmarks;
  geoOptions: GeoEntry[];
  domainsMeta: DomainMeta[];
  statewideSupplement: StatewideSupplements;
}

// ============= Internal types =================================================

type StepKey = 'setup' | 'prioritize' | 'pearl' | 'logic' | 'export';

interface BPRSIndicator {
  id: string;
  label: string;
  domain: string;
  hp2030ObjectiveId: string;
  hp2030Target: number;
  hp2030Year: number;
  hp2030Description: string;
  // Set only for an indicator whose data isn't a Black-vs-White rate pair (see
  // StatewideSupplement above) -- currentBlackRate/currentWhiteRate/rateRatio stay undefined for
  // these, and the card/export/logic-model rendering branches on this field instead.
  supplement?: StatewideSupplement;
  currentBlackRate?: number;
  currentWhiteRate?: number;
  rateRatio?: number;
  unit?: string;
  vintage?: string;
}

// home_stats.json's indicator_ids use a different naming scheme than
// hp2030_benchmarks.json's keys for the same underlying metrics (e.g.
// "acs_poverty_rate" vs "economics.acs_ne_poverty_rate_black_vs_white_2023").
// Without this map the lookup in buildIndicatorList() matches nothing at
// all — confirmed 0/20 hp2030 keys match a home_stats.json id directly as
// of 2026-12-16 — so every indicator shows "no data" and autoFillLogic()
// asserts unsupported disparity claims for all of them. Extend this
// whenever a new HP2030 key's underlying metric already has a
// home_stats.json id.
const HP2030_TO_HOMESTATS_ID: Record<string, string> = {
  'economics.acs_ne_poverty_rate_black_vs_white_2023': 'acs_poverty_rate',
  'health.acs_ne_uninsured_black_vs_white_nh_2023': 'health.uninsured',
  'economics.homeownership_2023': 'acs_homeownership_rate',
  'economics.median_household_income_2023': 'acs_median_household_income',
};

// Each criterion is boolean|null: null means "not yet answered," distinct from an
// explicit "No" — previously getPEARL() defaulted every unscreened priority to all-true,
// which pearlPasses() read as a genuine "✓ PROCEED" determination indistinguishable from
// one a user actually screened. See pearlStatus() below.
interface PEARLRow {
  P: boolean | null;
  E: boolean | null;
  A: boolean | null;
  R: boolean | null;
  L: boolean | null;
}

// ============= HP2030 indicator catalog from benchmarks json =================

function buildIndicatorList(
  hp2030: HP2030Benchmarks,
  homeStats: HomeStats,
  domainsMeta: DomainMeta[],
  statewideSupplement: StatewideSupplements,
): BPRSIndicator[] {
  const rateMap = new Map<string, HeadlineIndicator>();
  for (const h of homeStats.headline_indicators ?? []) {
    rateMap.set(h.indicator_id, h);
  }
  for (const g of homeStats.topEquityGaps ?? []) {
    if (!rateMap.has(g.indicator_id)) {
      rateMap.set(g.indicator_id, { ...g, vintage: g.vintage ?? '' });
    }
  }

  // Build a readable label from key
  function labelFromKey(k: string): string {
    const parts = k.split('.');
    const tail = parts[parts.length - 1]
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .replace(/\bNe\b/, 'NE')
      .replace(/\bAcs\b/, 'ACS')
      .replace(/\bHud\b/, 'HUD')
      .replace(/\bPit\b/, 'PIT')
      .replace(/\bUsda\b/, 'USDA')
      .replace(/\bLila\b/, 'LILA')
      .replace(/\bNde\b/, 'NDE')
      .replace(/\bHmda\b/, 'HMDA')
      .replace(/\b2023\b|\b2024\b|\b2025\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return tail;
  }

  // Resolves an HP2030 key's prefix to a domain display label via the shared
  // canonical alias table and the domainsMeta prop's own curated display_label
  // (e.g. "workforce" -> "workforce_development" -> "Workforce Development"),
  // instead of a hand-maintained copy of the domain taxonomy that can drift —
  // this file previously had its own 7-entry map that would silently leak a
  // raw, non-title-cased prefix for any HP2030 key whose prefix it didn't list.
  function domainFromKey(k: string): string {
    const prefix = k.split('.')[0];
    const resolved = resolveDomainAlias(prefix);
    return domainsMeta.find((d) => d.domain === resolved)?.display_label ?? getDomainLabel(resolved);
  }

  const indicators: BPRSIndicator[] = [];
  for (const [key, bm] of Object.entries(hp2030)) {
    if (key === '_meta') continue;
    const headline = rateMap.get(key) ?? rateMap.get(HP2030_TO_HOMESTATS_ID[key] ?? '');
    // home_stats.json only curates 5 indicators; for the other 15, fall back to the hand-curated
    // statewide supplement (see StatewideSupplement's own doc comment). Only a 'black_white' entry
    // populates currentBlackRate/currentWhiteRate/rateRatio directly, reusing the exact same
    // rendering the 5 home_stats-backed indicators already use -- the other 4 displayModes carry
    // no true Black/White pair, so they're exposed via `supplement` instead and rendered by their
    // own branch, rather than forced into a comparison the data doesn't support.
    const supplement = !headline ? statewideSupplement[key] : undefined;
    const supplementIsBlackWhite = supplement?.displayMode === 'black_white';
    indicators.push({
      id: key,
      label: headline?.label ?? labelFromKey(key),
      domain: domainFromKey(key),
      hp2030ObjectiveId: bm.objective_id,
      hp2030Target: bm.target,
      hp2030Year: bm.year,
      hp2030Description: bm.description,
      currentBlackRate: headline?.black ?? (supplementIsBlackWhite ? supplement.black : undefined),
      currentWhiteRate: headline?.white ?? (supplementIsBlackWhite ? supplement.white : undefined),
      rateRatio:
        headline?.rate_ratio ??
        (supplementIsBlackWhite && supplement.black != null && supplement.white
          ? supplement.black / supplement.white
          : undefined),
      unit: headline?.unit ?? supplement?.unit,
      vintage: headline?.vintage ?? supplement?.vintage,
      supplement: !supplementIsBlackWhite ? supplement : undefined,
    });
  }
  return indicators.sort((a, b) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label));
}

// ============= Helpers ========================================================

const DOMAIN_COLORS: Record<string, string> = {
  Economics: '#005EA2',
  Health: '#4CAF50',
  Education: '#FF9800',
  'Workforce Development': '#9C27B0',
  Infrastructure: '#607D8B',
  'Social Justice': '#D54309',
  'Civic Engagement': '#1976D2',
};

function domainColor(domain: string) {
  return DOMAIN_COLORS[domain] ?? '#3D4551';
}

function formatRate(v: number | undefined, unit?: string): string {
  if (v == null) return '—';
  if (unit === 'percent_0_100' || (!unit && v <= 100)) return `${v.toFixed(1)}%`;
  if (unit === 'per_100k') return `${v.toFixed(0)} per 100k`;
  if (unit === 'years') return `${v.toFixed(1)} years`;
  if (v > 1000) return `$${(v / 1000).toFixed(0)}K`;
  return v.toFixed(1);
}

// Plain-text summary of a non-Black/White-pair indicator's statewide value, for the BPRS card,
// the export report, and the Logic Model auto-fill -- one function so all three say the same
// thing about the same indicator, instead of three independent renderings drifting apart.
function supplementSummary(s: StatewideSupplement, fLabel: string): string {
  switch (s.displayMode) {
    case 'black_vs_national':
      return `${fLabel} (NE): ${formatRate(s.black, s.unit)} · National benchmark: ${formatRate(s.nationalBenchmark, s.unit)}`;
    case 'overall':
      return `Nebraska overall (no race breakdown available): ${formatRate(s.overall, s.unit)}`;
    case 'ratio_only':
      return `${fLabel} share of jail population: ${s.blackJailShare}% vs ${s.blackPopulationShare}% of state population — ${s.overRepresentationRatio}× over-representation`;
    case 'geographic':
      return `Nebraska minimum-tract value (geographic variation, not a race comparison): ${formatRate(s.value, s.unit)}`;
    default:
      return '';
  }
}

const STEPS: { key: StepKey; label: string; short: string }[] = [
  { key: 'setup', label: '1. Community Setup', short: 'Setup' },
  { key: 'prioritize', label: '2. BPRS Prioritization', short: 'BPRS' },
  { key: 'pearl', label: '3. PEARL Screening', short: 'PEARL' },
  { key: 'logic', label: '4. Logic Model', short: 'Logic Model' },
  { key: 'export', label: '5. Export CNA', short: 'Export' },
];

const PEARL_LABELS: { key: keyof PEARLRow; label: string; desc: string }[] = [
  { key: 'P', label: 'Propriety', desc: 'Is it appropriate for the organization to address this problem?' },
  { key: 'E', label: 'Economics', desc: 'Is there economic feasibility or return on investment?' },
  { key: 'A', label: 'Acceptability', desc: 'Will the community accept this intervention?' },
  { key: 'R', label: 'Resources', desc: 'Are adequate resources (staff, funding, partners) available?' },
  { key: 'L', label: 'Legality', desc: 'Are there any legal constraints or opportunities?' },
];

type PearlStatus = 'proceed' | 'review' | 'incomplete';

function pearlStatus(row: PEARLRow): PearlStatus {
  const values = [row.P, row.E, row.A, row.R, row.L];
  if (values.some((v) => v === null)) return 'incomplete';
  return values.every((v) => v === true) ? 'proceed' : 'review';
}

// ============= Main component =================================================

export default function CNAClient({ homeStats, hp2030, geoOptions, domainsMeta, statewideSupplement }: CNAPageProps) {
  const [step, setStep] = useState<StepKey>('setup');

  // Setup
  const [orgName, setOrgName] = useState('');
  const [orgMission, setOrgMission] = useState('');
  const [selectedGeoId, setSelectedGeoId] = useState('');
  const [assessmentYear] = useState(new Date().getFullYear());
  const [contactName, setContactName] = useState('');

  // BPRS scores: indicatorId → { magnitude: 1–10, concern: 1–10 }
  const [bprs, setBprs] = useState<Record<string, { magnitude: number; concern: number }>>({});

  // Top 5 selected priorities for PEARL
  const [selectedPriorities, setSelectedPriorities] = useState<string[]>([]);

  // PEARL data: indicatorId → PEARLRow
  const [pearl, setPearl] = useState<Record<string, PEARLRow>>({});

  // Domain filter chips on the BPRS step were rendered as plain <span>s with a comment calling
  // them "Domain filter chips" but no onClick ever existed -- confirmed live (clicking produced
  // no change) and in source (buildIndicatorList/renderPrioritize never read a filter value). This
  // state + the chips' onClick below make them do what the comment always said they should.
  const [domainFilter, setDomainFilter] = useState<string | null>(null);

  // Logic model (for top priority)
  const [logicProblem, setLogicProblem] = useState('');
  const [logicInputs, setLogicInputs] = useState('');
  const [logicActivities, setLogicActivities] = useState('');
  const [logicOutputs, setLogicOutputs] = useState('');
  const [logicOutcomes, setLogicOutcomes] = useState('');
  const [logicLongTerm, setLogicLongTerm] = useState('');

  const indicators = useMemo(
    () => buildIndicatorList(hp2030, homeStats, domainsMeta, statewideSupplement),
    [hp2030, homeStats, domainsMeta, statewideSupplement],
  );

  const selectedGeo = useMemo(
    () => geoOptions.find((g) => g.geography_id === selectedGeoId),
    [geoOptions, selectedGeoId],
  );

  // 'active' alone under-reports what BPRS Prioritization already shows: e.g. economics is
  // status 'partial' with 19 real indicators, 8 of which already appear in the BPRS list below,
  // yet the old filter hid "Economics" from this very summary. Exclude only domains with
  // genuinely zero data ('coming_soon'), not domains mid-rollout that already have real indicators.
  //
  // indicator_count is read live from getDomainCatalog() (downloads_meta.json's real,
  // actively-maintained catalog — already the source home-stats.tsx/topic-pills.tsx use for this
  // same number), not domainsMeta's own `indicator_count` field, which was found stale across 10
  // of 14 domains (e.g. health: domainsMeta said 9, the real catalog has 177; social_justice:
  // domainsMeta said 5, real catalog has 114) -- domainsMeta's field appears to have been set once
  // and never kept in sync as downloads_meta.json's catalog grew. display_label/status/url_slug
  // still come from domainsMeta, since getDomainCatalog()'s own label is a cruder auto-title-cased
  // fallback (e.g. "Child Family Welfare" without the "&", "Civic" without "Engagement").
  const domainCatalog = useMemo(() => {
    const byslug = new Map(getDomainCatalog().map((c) => [c.slug, c.indicatorCount]));
    return byslug;
  }, []);

  const activeDomains = useMemo(
    () =>
      domainsMeta
        .filter((d) => d.status !== 'coming_soon')
        .map((d) => ({ ...d, indicator_count: domainCatalog.get(d.domain) ?? d.indicator_count })),
    [domainsMeta, domainCatalog],
  );

  // Live total for the Export footer, replacing home_stats.json's static `totalIndicators` (112)
  // -- the same stale-static-count pattern home-stats.tsx was already fixed to stop using
  // site-wide. Uses the FULL getDomainCatalog() output and excludes only 'zcta' -- the exact
  // NON_SUBJECT_DOMAIN_SLUGS filter home-stats.tsx applies -- so this matches Home/Search's own
  // stated indicator count instead of silently being a different, stricter one. (This fix's first
  // version summed only over domainsMeta's named domains, which also dropped the
  // population/other/geographic buckets -- 24 indicators home-stats.tsx does count -- for no
  // CNA-specific reason; caught and corrected per home-audit's root-cause trace, 2026-12-17: 603
  // live vs. the 579 that version produced, gap = population(4) + other(19) + geographic(1).)
  const totalIndicatorsLive = useMemo(
    () =>
      getDomainCatalog()
        .filter((d) => d.indicatorCount > 0 && d.slug !== 'zcta')
        .reduce((sum, d) => sum + d.indicatorCount, 0),
    [],
  );

  // Fixed Black/White comparison. NOTE: the premise the Tier-1 fix (commit 9788d32) was written
  // under is false and was corrected 2026-12-17 -- home_stats.json's headline_indicators rows
  // (confirmed live, e.g. "acs_poverty_rate") already carry a `rates_by_race` map with all 7
  // race/ethnicity groups (white, black, hispanic, asian, aian, nhpi, multiracial) plus the NE
  // state average; it's the HeadlineIndicator/EquityGapItem *type declarations* below that narrow
  // every row down to just `black`/`white`/`rate_ratio`, discarding the richer field that was
  // already there. currentBlackRate/currentWhiteRate are read from exactly those two narrowed
  // fields. A user-selectable focal/reference race was previously offered here but had no effect
  // on which data was shown — it only changed this label text while the numbers underneath stayed
  // Black/White regardless of selection. Keep the labels tied to the data that's actually
  // displayed until the real fix is built: thread rates_by_race through HeadlineIndicator and
  // BPRSIndicator, re-enable the selectors keyed off its 7 groups, and update the 4 downstream
  // consumers (this card, the .txt export, the .docx export, and autoFillLogic's narrative
  // generation) to read the selected pair instead of hardcoded black/white. Only 4 of CNA's 20
  // indicators have any home_stats.json match at all (poverty/uninsured/homeownership/income), so
  // every other race pair would still show "no data" for the remaining 16 -- same gap as today,
  // not a new one. See cna-data-completeness-audit.md UPDATE 5 for the full root-cause writeup and
  // cna-universal-framework-gap-analysis.md for the longer-term plug-in framing.
  const fLabel = getRaceLabel('black');
  const cLabel = getRaceLabel('white');

  // Compute BPRS score for an indicator
  function getBPRS(ind: BPRSIndicator): number {
    const score = bprs[ind.id];
    if (!score) return 0;
    return score.magnitude * score.concern;
  }

  // Ranked list by BPRS score
  const rankedIndicators = useMemo(() => {
    return [...indicators].sort((a, b) => getBPRS(b) - getBPRS(a));
  }, [indicators, bprs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Top 5 that have been scored
  const scoredIndicators = useMemo(
    () => rankedIndicators.filter((ind) => getBPRS(ind) > 0).slice(0, 10),
    [rankedIndicators, bprs], // eslint-disable-line react-hooks/exhaustive-deps
  );

  function updateBPRS(id: string, field: 'magnitude' | 'concern', val: number) {
    setBprs((prev) => {
      const existing = prev[id] ?? { magnitude: 5, concern: 5 };
      return { ...prev, [id]: { ...existing, [field]: val } };
    });
  }

  function togglePriority(id: string) {
    setSelectedPriorities((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 5 ? [...prev, id] : prev,
    );
  }

  function updatePEARL(id: string, key: keyof PEARLRow, val: boolean) {
    setPearl((prev) => {
      const existing = prev[id] ?? { P: null, E: null, A: null, R: null, L: null };
      return { ...prev, [id]: { ...existing, [key]: val } };
    });
  }

  function getPEARL(id: string): PEARLRow {
    return pearl[id] ?? { P: null, E: null, A: null, R: null, L: null };
  }

  // Maps a rate ratio to a strength adjective using the same tier boundaries as
  // lib/equity-gap.ts's interpretEquityGapScore() (minimal/moderate/substantial/
  // severe/extreme), expressed here in symmetric rate-ratio terms since that's
  // what this tool has on hand — so the auto-drafted claim's wording actually
  // scales with the evidence instead of always asserting the same "significant"
  // regardless of whether the ratio is 1.05× or 5×.
  function disparityStrength(rateRatio: number): string {
    const r = rateRatio > 0 ? Math.max(rateRatio, 1 / rateRatio) : Infinity;
    if (r < 1.2) return 'a modest';
    if (r < 1.5) return 'a moderate';
    if (r < 2.0) return 'a substantial';
    if (r < 3.0) return 'a severe';
    return 'an extreme';
  }

  // Auto-fill logic model from top priority
  function autoFillLogic() {
    const topId = selectedPriorities[0] ?? scoredIndicators[0]?.id;
    const ind = indicators.find((x) => x.id === topId);
    if (!ind) return;
    const geo = selectedGeo?.name ?? 'Nebraska';
    setLogicProblem(
      (ind.rateRatio != null
        ? `${ind.label} in ${geo} shows ${disparityStrength(ind.rateRatio)} racial disparity affecting ${fLabel} residents. ` +
          `The rate ratio between ${fLabel} and ${cLabel} residents is ${ind.rateRatio.toFixed(2)}×. `
        : ind.supplement
          ? `${ind.label} in ${geo} is a locally identified priority for ${fLabel} residents. ` +
            `${supplementSummary(ind.supplement, fLabel)}. `
          : `${ind.label} in ${geo} is a locally identified priority for ${fLabel} residents. ` +
            `[Black/White comparison data is not yet available for this indicator in the Atlas — cite local data or another source for this claim before submission.] `) +
        `HP2030 objective ${ind.hp2030ObjectiveId}: ${ind.hp2030Description.slice(0, 120)}…`,
    );
    // Name the domains of the indicators actually scored, not an arbitrary fixed slice of
    // the statewide "Available Data" catalog -- that always named the same 3 domains
    // (Civic Engagement / Economics / Education, domains_meta.json's own file order)
    // regardless of the real top priority's domain, so e.g. a Health or Workforce
    // Development priority still got Economics/Education stakeholders named and never
    // its own. scoredIndicators is already sorted by BPRS score descending.
    const priorityDomains = Array.from(new Set(scoredIndicators.map((i) => i.domain)));
    setLogicInputs(
      `Funding, trained staff, community health workers, data from Nebraska Equity Atlas, partnerships with ${(priorityDomains.length > 0 ? priorityDomains : [ind.domain]).slice(0, 3).join(' / ')} stakeholders`,
    );
    setLogicActivities(
      `Community outreach and education; screening and referral services; policy advocacy; coalition building; data-driven program evaluation using Atlas ${ind.domain} indicators`,
    );
    setLogicOutputs(
      `Number of residents served; referrals completed; educational sessions delivered; policy briefs produced; community partners engaged`,
    );
    setLogicOutcomes(
      `Reduced ${ind.label} disparity; increased community awareness; improved access to services for ${fLabel} residents in ${geo}; measurable progress toward HP2030 ${ind.hp2030ObjectiveId} target`,
    );
    setLogicLongTerm(
      `Elimination of racial disparity in ${ind.label}; equitable health outcomes across all racial groups in ${geo}; sustained community capacity for data-driven health equity work`,
    );
  }

  // Export report as plain text
  function exportReport() {
    const geo = selectedGeo?.name ?? 'Nebraska';
    const lines: string[] = [
      `COMMUNITY NEEDS ASSESSMENT — ${orgName.toUpperCase() || '[ORGANIZATION NAME]'}`,
      `Assessment Year: ${assessmentYear}  |  Geography: ${geo}`,
      contactName ? `Prepared by: ${contactName}` : '',
      '',
      'ORGANIZATION MISSION',
      orgMission || '[Not specified]',
      '',
      'NOTE: The Problem Statement and Logic Model text below was auto-drafted from Nebraska ' +
        'Equity Atlas data and HP2030 benchmarks. Verify all claims, rates, and ratios before ' +
        'submitting this assessment to a funder or regulator.',
      '',
      '═══════════════════════════════════════',
      'SECTION 1 — BPRS PRIORITY INDICATORS',
      '═══════════════════════════════════════',
    ];
    scoredIndicators.slice(0, 5).forEach((ind, i) => {
      const score = getBPRS(ind);
      lines.push(
        `${i + 1}. ${ind.label} [${ind.domain}]`,
        `   BPRS Score: ${score} (Magnitude × Community Concern)`,
        ind.currentBlackRate != null
          ? `   ${fLabel} rate: ${formatRate(ind.currentBlackRate, ind.unit)} | ${cLabel} rate: ${formatRate(ind.currentWhiteRate, ind.unit)}`
          : ind.supplement
            ? `   ${supplementSummary(ind.supplement, fLabel)}`
            : '',
        `   HP2030 Target (${ind.hp2030ObjectiveId}): ${ind.hp2030Target} by ${ind.hp2030Year}`,
        '',
      );
    });
    lines.push(
      '═══════════════════════════════════════',
      'SECTION 2 — PEARL SCREENING',
      '═══════════════════════════════════════',
    );
    const yesNo = (v: boolean | null) => (v === null ? 'Not answered' : v ? 'Yes' : 'No');
    const statusLabel = (s: PearlStatus) =>
      s === 'proceed' ? 'PROCEED' : s === 'review' ? 'REVIEW REQUIRED' : 'NOT YET SCREENED';
    selectedPriorities.forEach((id) => {
      const ind = indicators.find((x) => x.id === id);
      const p = getPEARL(id);
      if (!ind) return;
      lines.push(
        `${ind.label}`,
        `  P-Propriety: ${yesNo(p.P)}  E-Economics: ${yesNo(p.E)}  A-Acceptability: ${yesNo(p.A)}  R-Resources: ${yesNo(p.R)}  L-Legality: ${yesNo(p.L)}`,
        `  → ${statusLabel(pearlStatus(p))}`,
        '',
      );
    });
    lines.push(
      '═══════════════════════════════════════',
      'SECTION 3 — LOGIC MODEL',
      '═══════════════════════════════════════',
      'Problem Statement:',
      logicProblem || '[Not completed]',
      '',
      'Inputs:',
      logicInputs || '[Not completed]',
      '',
      'Activities:',
      logicActivities || '[Not completed]',
      '',
      'Short-Term Outputs:',
      logicOutputs || '[Not completed]',
      '',
      'Short-Term Outcomes:',
      logicOutcomes || '[Not completed]',
      '',
      'Long-Term Outcomes:',
      logicLongTerm || '[Not completed]',
      '',
      '═══════════════════════════════════════',
      'DATA SOURCE: Nebraska Equity Atlas · neequityatlas.com',
      `Generated: ${new Date().toLocaleDateString()}`,
    );
    const blob = new Blob([lines.filter((l) => l !== undefined).join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CNA_${(orgName || 'Report').replace(/\s+/g, '_')}_${assessmentYear}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportDocx() {
    const geo = selectedGeo?.name ?? 'Nebraska';
    const narrativeLines: string[] = [
      orgMission ? `Mission: ${orgMission}\n` : '',
      'NOTE: The Problem Statement and Logic Model text below was auto-drafted from Nebraska ' +
        'Equity Atlas data and HP2030 benchmarks. Verify all claims, rates, and ratios before ' +
        'submitting this assessment to a funder or regulator.\n',
      'SECTION 1 — BPRS PRIORITY INDICATORS',
      ...scoredIndicators.slice(0, 5).map((ind, i) => {
        const score = getBPRS(ind);
        return `${i + 1}. ${ind.label} [${ind.domain}]\n   BPRS Score: ${score}\n   HP2030 Target (${ind.hp2030ObjectiveId}): ${ind.hp2030Target} by ${ind.hp2030Year}`;
      }),
      '\nSECTION 2 — PEARL SCREENING',
      ...selectedPriorities.map((id) => {
        const ind = indicators.find((x) => x.id === id);
        const p = getPEARL(id);
        if (!ind) return '';
        const s = pearlStatus(p);
        return `${ind.label}: ${s === 'proceed' ? 'PROCEED' : s === 'review' ? 'REVIEW REQUIRED' : 'NOT YET SCREENED'}`;
      }),
      '\nSECTION 3 — LOGIC MODEL',
      `Problem Statement: ${logicProblem || '[Not completed]'}`,
      `Long-Term Outcomes: ${logicLongTerm || '[Not completed]'}`,
      '\nData Source: Nebraska Equity Atlas · neequityatlas.com',
    ];
    const docBlob = await buildGrantDoc({
      title: `Community Needs Assessment — ${orgName || '[Organization Name]'}`,
      organization: orgName || '[Organization Name]',
      amount: 0,
      narrative: narrativeLines.filter(Boolean).join('\n'),
    });
    const docUrl = URL.createObjectURL(docBlob);
    const link = document.createElement('a');
    link.href = docUrl;
    link.download = `CNA_${(orgName || 'Report').replace(/\s+/g, '_')}_${assessmentYear}.docx`;
    link.click();
    URL.revokeObjectURL(docUrl);
  }

  // ============= Render helpers =================================================

  const stepStyle: React.CSSProperties = {
    background: '#fff',
    border: '1px solid #DFE1E2',
    borderRadius: '8px',
    padding: '24px',
    marginTop: '16px',
  };

  const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '13px',
    fontWeight: 600,
    color: '#3D4551',
    marginBottom: '4px',
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    border: '1px solid #A9AEB1',
    borderRadius: '4px',
    padding: '8px 10px',
    fontSize: '14px',
    color: '#1B1B1B',
    background: '#fff',
    boxSizing: 'border-box',
  };

  const textareaStyle: React.CSSProperties = {
    ...inputStyle,
    minHeight: '80px',
    resize: 'vertical',
    fontFamily: 'inherit',
  };

  const btnPrimary: React.CSSProperties = {
    background: '#005EA2',
    color: '#fff',
    border: 'none',
    borderRadius: '4px',
    padding: '10px 20px',
    fontSize: '14px',
    fontWeight: 700,
    cursor: 'pointer',
  };

  const btnSecondary: React.CSSProperties = {
    background: '#fff',
    color: '#005EA2',
    border: '1px solid #005EA2',
    borderRadius: '4px',
    padding: '8px 16px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  // ============= Step renders ===================================================

  function renderSetup() {
    const counties = geoOptions.filter((g) => g.geography_type === 'county');
    const places = geoOptions.filter((g) => g.geography_type === 'place');
    return (
      <div style={stepStyle}>
        <h2 style={{ margin: '0 0 20px', fontSize: '20px', color: '#1B1B1B' }}>
          Community &amp; Organization Setup
        </h2>
        <div className="cna-2col-grid" style={{ display: 'grid', gap: '16px' }}>
          <div>
            <label style={labelStyle}>Organization Name *</label>
            <input
              style={inputStyle}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="e.g., Douglas County Health Department"
            />
          </div>
          <div>
            <label style={labelStyle}>Prepared by (optional)</label>
            <input
              style={inputStyle}
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Name and title"
            />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={labelStyle}>Organization Mission Statement</label>
            <textarea
              style={textareaStyle}
              value={orgMission}
              onChange={(e) => setOrgMission(e.target.value)}
              placeholder="Describe your organization's mission and the population you serve…"
            />
          </div>
          <div>
            <label style={labelStyle}>Assessment Geography *</label>
            <select
              style={inputStyle}
              value={selectedGeoId}
              onChange={(e) => setSelectedGeoId(e.target.value)}
            >
              <option value="">— Select geography —</option>
              <optgroup label="Cities / Places">
                {places.map((g) => (
                  <option key={g.geography_id} value={g.geography_id}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Counties (93)">
                {counties.map((g) => (
                  <option key={g.geography_id} value={g.geography_id}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            </select>
            <p style={{ fontSize: '11px', color: '#71767A', margin: '4px 0 0' }}>
              Sets the geography named in your exported report, but doesn&apos;t change any BPRS
              indicator value below — all 20 are Nebraska statewide figures. Their sources (HMDA,
              Vera Institute, CPS, Eviction Lab, HUD, USDA, NDE, and state-level ACS tables) never
              published a county- or place-level race breakdown for these specific measures.
            </p>
          </div>
          <div>
            <label style={labelStyle}>Assessment Year</label>
            <input style={{ ...inputStyle, background: '#F0F0F0' }} value={assessmentYear} readOnly />
          </div>
        </div>

        {/* Race Comparison — fixed to Black/White, the only pair the underlying
            data actually supports (see note at fLabel/cLabel above). */}
        <div className="cna-2col-grid" style={{ marginTop: '16px', display: 'grid', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Focal Population</label>
            <select style={inputStyle} value="black" disabled>
              <option value="black">{fLabel}</option>
            </select>
            <p style={{ fontSize: '11px', color: '#71767A', margin: '4px 0 0' }}>
              <GlossaryTerm glossaryKey="bprs">BPRS</GlossaryTerm> Prioritization currently scores
              Black and White rates only, even though the Atlas tracks all seven race/ethnicity
              groups — that fuller comparison just isn&apos;t wired in here yet.
            </p>
          </div>
          <div>
            <label style={labelStyle}>Reference Population</label>
            <select style={inputStyle} value="white" disabled>
              <option value="white">{cLabel}</option>
            </select>
          </div>
        </div>

        {/* Data Summary */}
        <div
          style={{
            marginTop: '24px',
            padding: '16px',
            background: '#F8F9FA',
            borderRadius: '6px',
            borderLeft: '4px solid #005EA2',
          }}
        >
          <div style={{ fontSize: '13px', fontWeight: 700, color: '#005EA2', marginBottom: '8px' }}>
            Nebraska Equity Atlas — Available Data
          </div>
          <p style={{ fontSize: '11px', color: '#71767A', margin: '0 0 10px' }}>
            These counts reflect the Atlas&apos;s statewide catalog, not confirmed coverage for the
            geography you picked above — smaller places often have less data than the state or
            county level does. The next step,{' '}
            <GlossaryTerm glossaryKey="bprs">BPRS</GlossaryTerm> Prioritization, draws from a fixed
            set of 20 Healthy People 2030-aligned indicators spanning only 7 of these domains —
            Economics, Health, Education, Workforce Development, Infrastructure, Social Justice,
            and Civic Engagement — so indicators in the remaining domains shown above aren&apos;t
            scored there.
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
              gap: '8px',
            }}
          >
            {activeDomains.map((d) => (
              <div
                key={d.domain}
                style={{
                  background: '#fff',
                  border: '1px solid #DFE1E2',
                  borderRadius: '4px',
                  padding: '8px 10px',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#3D4551' }}>
                  {d.display_label}
                </div>
                <div style={{ fontSize: '11px', color: '#71767A' }}>
                  {d.indicator_count} indicators
                </div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'flex-end' }}>
          <button
            style={btnPrimary}
            onClick={() => setStep('prioritize')}
            disabled={!orgName || !selectedGeoId}
          >
            Next: Prioritize →
          </button>
        </div>
      </div>
    );
  }

  function renderPrioritize() {
    return (
      <div style={stepStyle}>
        <h2 style={{ margin: '0 0 6px', fontSize: '20px', color: '#1B1B1B' }}>
          <GlossaryTerm glossaryKey="bprs">BPRS</GlossaryTerm> Priority Scoring
        </h2>
        <div style={{ margin: '0 0 20px', fontSize: '13px', color: '#71767A' }}>
          Rate each indicator on <strong>Magnitude</strong> (1 = low impact, 10 = high impact in
          your community) and <strong>Community Concern</strong> (1 = low, 10 = high).{' '}
          <GlossaryTerm glossaryKey="bprs">BPRS</GlossaryTerm> Score =
          Magnitude × Community Concern (max 100). Score the indicators most relevant to your CNA.
        </div>

        {/* Domain filter chips -- click to show only that domain, click again (or "All") to clear */}
        <div style={{ marginBottom: '12px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {domainFilter && (
            <button
              type="button"
              onClick={() => setDomainFilter(null)}
              style={{
                fontSize: '11px',
                fontWeight: 700,
                padding: '3px 10px',
                borderRadius: '12px',
                background: '#fff',
                color: '#3D4551',
                border: '1px solid #DFE1E2',
                cursor: 'pointer',
              }}
            >
              × All
            </button>
          )}
          {Object.keys(DOMAIN_COLORS).map((dom) => {
            const count = indicators.filter((i) => i.domain === dom).length;
            if (count === 0) return null;
            const active = domainFilter === dom;
            return (
              <button
                key={dom}
                type="button"
                onClick={() => setDomainFilter(active ? null : dom)}
                aria-pressed={active}
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: '12px',
                  background: active ? domainColor(dom) : `${domainColor(dom)}22`,
                  color: active ? '#fff' : domainColor(dom),
                  border: `1px solid ${domainColor(dom)}55`,
                  cursor: 'pointer',
                }}
              >
                {dom} ({count})
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {indicators.filter((ind) => !domainFilter || ind.domain === domainFilter).map((ind) => {
            const scores = bprs[ind.id] ?? { magnitude: 0, concern: 0 };
            const bprsScore = scores.magnitude * scores.concern;
            const hasData = ind.currentBlackRate != null;
            return (
              <div
                key={ind.id}
                style={{
                  border: `1px solid ${bprsScore > 0 ? domainColor(ind.domain) : '#DFE1E2'}`,
                  borderRadius: '6px',
                  padding: '14px 16px',
                  background: bprsScore >= 50 ? `${domainColor(ind.domain)}08` : '#fff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: domainColor(ind.domain),
                          background: `${domainColor(ind.domain)}18`,
                          padding: '2px 8px',
                          borderRadius: '10px',
                        }}
                      >
                        {ind.domain}
                      </span>
                      <span style={{ fontSize: '11px', color: '#71767A' }}>
                        <GlossaryTerm glossaryKey="hp2030">HP2030</GlossaryTerm> {ind.hp2030ObjectiveId}
                      </span>
                    </div>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#1B1B1B', marginTop: '4px' }}>
                      {ind.label}
                    </div>
                    {hasData && (
                      <div style={{ fontSize: '12px', color: '#3D4551', marginTop: '2px' }}>
                        {fLabel}: <strong>{formatRate(ind.currentBlackRate, ind.unit)}</strong> · {cLabel}:{' '}
                        {formatRate(ind.currentWhiteRate, ind.unit)} ·{' '}
                        {ind.rateRatio != null && (
                          <span
                            style={{ color: ind.rateRatio > 2 ? '#D54309' : '#3D4551', fontWeight: 700 }}
                          >
                            {ind.rateRatio.toFixed(2)}× ratio
                          </span>
                        )}{' '}
                        · HP2030 target: {ind.hp2030Target} by {ind.hp2030Year}
                      </div>
                    )}
                    {!hasData && ind.supplement && (
                      <div style={{ fontSize: '12px', color: '#3D4551', marginTop: '2px' }}>
                        <strong>{supplementSummary(ind.supplement, fLabel)}</strong> · HP2030 target:{' '}
                        {ind.hp2030Target} by {ind.hp2030Year}
                        {ind.supplement.note && (
                          <div style={{ fontSize: '11px', color: '#71767A', fontStyle: 'italic', marginTop: '2px' }}>
                            {ind.supplement.note}
                          </div>
                        )}
                      </div>
                    )}
                    {!hasData && !ind.supplement && (
                      <div style={{ fontSize: '12px', color: '#71767A', marginTop: '2px', fontStyle: 'italic' }}>
                        {ind.hp2030Description.slice(0, 100)}…
                      </div>
                    )}
                  </div>
                  {bprsScore > 0 && (
                    <div style={{ textAlign: 'center', flexShrink: 0 }}>
                      <div
                        style={{
                          fontSize: '22px',
                          fontWeight: 900,
                          color: bprsScore >= 50 ? '#D54309' : bprsScore >= 25 ? '#FF9800' : '#005EA2',
                          lineHeight: 1,
                        }}
                      >
                        {bprsScore}
                      </div>
                      <div style={{ fontSize: '10px', color: '#71767A' }}>BPRS</div>
                    </div>
                  )}
                </div>
                <div
                  className="cna-2col-grid"
                  style={{
                    display: 'grid',
                    gap: '12px',
                    marginTop: '12px',
                  }}
                >
                  <div>
                    <label style={{ ...labelStyle, fontSize: '12px' }}>
                      Magnitude: {scores.magnitude || '—'}/10
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={1}
                      value={scores.magnitude}
                      onChange={(e) => updateBPRS(ind.id, 'magnitude', +e.target.value)}
                      style={{ width: '100%', accentColor: domainColor(ind.domain) }}
                    />
                  </div>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '12px' }}>
                      Community Concern: {scores.concern || '—'}/10
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={1}
                      value={scores.concern}
                      onChange={(e) => updateBPRS(ind.id, 'concern', +e.target.value)}
                      style={{ width: '100%', accentColor: domainColor(ind.domain) }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {scoredIndicators.length > 0 && (
          <div
            style={{
              marginTop: '20px',
              padding: '16px',
              background: '#F0F8FF',
              borderRadius: '6px',
              border: '1px solid #BDD7F5',
            }}
          >
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#005EA2', marginBottom: '8px' }}>
              Top {scoredIndicators.length} Priorities by BPRS Score
            </div>
            {scoredIndicators.map((ind, i) => (
              <div
                key={ind.id}
                style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '4px 0', borderBottom: '1px solid #DFE1E2' }}
              >
                <span>
                  {i + 1}. {ind.label}
                </span>
                <strong style={{ color: domainColor(ind.domain) }}>{getBPRS(ind)}</strong>
              </div>
            ))}
          </div>
        )}

        <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'space-between' }}>
          <button style={btnSecondary} onClick={() => setStep('setup')}>
            ← Back
          </button>
          <button style={btnPrimary} onClick={() => { setSelectedPriorities(scoredIndicators.slice(0,5).map(i=>i.id)); setStep('pearl'); }}>
            Next: PEARL Screening →
          </button>
        </div>
      </div>
    );
  }

  function renderPEARL() {
    const toScreen = scoredIndicators.slice(0, 5);
    if (toScreen.length === 0) {
      return (
        <div style={stepStyle}>
          <p style={{ color: '#D54309' }}>
            No indicators scored yet. Go back to BPRS Prioritization and score at least one
            indicator before proceeding.
          </p>
          <button style={btnSecondary} onClick={() => setStep('prioritize')}>
            ← Back to BPRS
          </button>
        </div>
      );
    }
    return (
      <div style={stepStyle}>
        <h2 style={{ margin: '0 0 6px', fontSize: '20px', color: '#1B1B1B' }}>
          <GlossaryTerm glossaryKey="pearl">PEARL</GlossaryTerm> Screening
        </h2>
        <div style={{ margin: '0 0 20px', fontSize: '13px', color: '#71767A' }}>
          Screen your top priorities using <GlossaryTerm glossaryKey="pearl">PEARL</GlossaryTerm>{' '}
          criteria. All five criteria must be met (Yes) for
          a priority to advance; leaving any criterion unanswered marks the priority as not yet
          screened, not as rejected.
        </div>
        {toScreen.map((ind) => {
          const row = getPEARL(ind.id);
          const status = pearlStatus(row);
          const borderColor = status === 'proceed' ? '#4CAF50' : status === 'review' ? '#D54309' : '#A9AEB1';
          const bannerBg = status === 'proceed' ? '#E8F5E9' : status === 'review' ? '#FEF0EB' : '#F0F0F0';
          const badgeColor = status === 'proceed' ? '#1B6B2B' : status === 'review' ? '#D54309' : '#71767A';
          const badgeBg = status === 'proceed' ? '#C8E6C9' : status === 'review' ? '#FFD6C9' : '#E0E0E0';
          const badgeText = status === 'proceed' ? '✓ PROCEED' : status === 'review' ? '⚠ REVIEW' : '○ NOT YET SCREENED';
          return (
            <div
              key={ind.id}
              style={{
                marginBottom: '16px',
                border: `1px solid ${borderColor}`,
                borderRadius: '6px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '10px 16px',
                  background: bannerBg,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontWeight: 700, color: '#1B1B1B', fontSize: '14px' }}>
                  {ind.label}
                </span>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 800,
                    color: badgeColor,
                    padding: '2px 10px',
                    borderRadius: '4px',
                    background: badgeBg,
                  }}
                >
                  {badgeText}
                </span>
              </div>
              <div style={{ padding: '12px 16px' }}>
                {PEARL_LABELS.map(({ key, label, desc }) => (
                  <div
                    key={key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '6px 0',
                      borderBottom: '1px solid #F0F0F0',
                    }}
                  >
                    <strong
                      style={{
                        width: '20px',
                        textAlign: 'center',
                        color: row[key] === true ? '#1B6B2B' : row[key] === false ? '#D54309' : '#71767A',
                        fontSize: '15px',
                      }}
                    >
                      {key}
                    </strong>
                    <span style={{ flex: 1, fontSize: '13px', color: '#3D4551' }}>
                      <strong>{label}</strong> — {desc}
                    </span>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '13px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name={`${ind.id}-${key}`}
                        value="yes"
                        checked={row[key] === true}
                        onChange={() => updatePEARL(ind.id, key, true)}
                      />{' '}
                      Yes
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '13px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name={`${ind.id}-${key}`}
                        value="no"
                        checked={row[key] === false}
                        onChange={() => updatePEARL(ind.id, key, false)}
                      />{' '}
                      No
                    </label>
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'space-between' }}>
          <button style={btnSecondary} onClick={() => setStep('prioritize')}>
            ← Back
          </button>
          <button
            style={btnPrimary}
            onClick={() => {
              autoFillLogic();
              setStep('logic');
            }}
          >
            Next: Logic Model →
          </button>
        </div>
      </div>
    );
  }

  function renderLogic() {
    const topInd = indicators.find((x) => x.id === (selectedPriorities[0] ?? scoredIndicators[0]?.id));
    return (
      <div style={stepStyle}>
        <h2 style={{ margin: '0 0 6px', fontSize: '20px', color: '#1B1B1B' }}>Logic Model</h2>
        <p style={{ margin: '0 0 4px', fontSize: '13px', color: '#71767A' }}>
          Complete the logic model for your top priority
          {topInd ? (
            <>
              :{' '}
              <strong style={{ color: domainColor(topInd.domain) }}>
                {topInd.label}
              </strong>
            </>
          ) : ''}.{' '}
          <button
            style={{ ...btnSecondary, padding: '3px 10px', fontSize: '12px' }}
            onClick={autoFillLogic}
          >
            ✦ Auto-fill from data
          </button>
        </p>
        <p style={{ margin: '0 0 16px', fontSize: '12px', color: '#D54309', fontWeight: 600 }}>
          ⚠ Auto-filled text is a drafting aid, not a verified finding. Review every claim —
          especially disparity language and rate figures — against your own sources before
          submitting this assessment.
        </p>

        {/* 2026-12-18 (urban-planning-informed feature): a logic model is a fully worked-out
            causal chain from inputs to long-term outcomes -- in Hopkins's planning-mechanism
            terms, that's a "strategy" document (a phased, contingent path), not a "vision"
            (persuasive framing). Labeled here so the user knows what kind of document this
            pairs best with when choosing which funder/report to submit it to. */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.5rem',
            padding: '0.625rem 0.875rem',
            marginBottom: '16px',
            backgroundColor: '#F0F6FB',
            border: '1px solid #B6D4EC',
            borderRadius: '4px',
            fontSize: '12px',
            color: '#162E51',
            lineHeight: 1.5,
          }}
        >
          <span aria-hidden="true" style={{ fontWeight: 700 }}>🧭</span>
          <span>
            <strong>This reads as a strategy document</strong> — a phased, causal plan from
            inputs to long-term outcomes. Pairs best with a multi-year, milestone-based grant or
            report, not a short persuasive pitch.
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '16px' }}>
          {[
            { label: 'Problem Statement', help: 'Define the equity gap using data', value: logicProblem, set: setLogicProblem },
            { label: 'Inputs', help: 'Resources, funding, staff, partnerships needed', value: logicInputs, set: setLogicInputs },
            { label: 'Activities', help: 'What your organization will do', value: logicActivities, set: setLogicActivities },
            { label: 'Short-Term Outputs', help: 'Direct products of your activities', value: logicOutputs, set: setLogicOutputs },
            { label: 'Short-Term Outcomes', help: 'Changes in knowledge, attitudes, behavior', value: logicOutcomes, set: setLogicOutcomes },
            { label: 'Long-Term Outcomes / Impact', help: 'Systemic change and equity goals', value: logicLongTerm, set: setLogicLongTerm },
          ].map(({ label, help, value, set }) => (
            <div key={label}>
              <label style={labelStyle}>
                {label} <span style={{ fontSize: '11px', color: '#71767A', fontWeight: 400 }}>— {help}</span>
              </label>
              <textarea
                style={textareaStyle}
                value={value}
                onChange={(e) => set(e.target.value)}
                placeholder={help + '…'}
              />
            </div>
          ))}
        </div>

        <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'space-between' }}>
          <button style={btnSecondary} onClick={() => setStep('pearl')}>
            ← Back
          </button>
          <button style={btnPrimary} onClick={() => setStep('export')}>
            Next: Export →
          </button>
        </div>
      </div>
    );
  }

  function renderExport() {
    const geo = selectedGeo?.name ?? 'Nebraska';
    const topPriorities = scoredIndicators.slice(0, 5);
    const passing = topPriorities.filter((ind) => pearlStatus(getPEARL(ind.id)) === 'proceed');
    return (
      <div style={stepStyle}>
        <h2 style={{ margin: '0 0 6px', fontSize: '20px', color: '#1B1B1B' }}>Export CNA Report</h2>
        <p style={{ margin: '0 0 20px', fontSize: '13px', color: '#71767A' }}>
          Review your Community Needs Assessment summary and download the report.
        </p>

        <div
          style={{
            border: '2px solid #005EA2',
            borderRadius: '8px',
            padding: '20px',
            background: '#F0F8FF',
            marginBottom: '20px',
          }}
        >
          <div style={{ fontSize: '18px', fontWeight: 900, color: '#005EA2' }}>
            {orgName || '[Organization Name]'}
          </div>
          <div style={{ fontSize: '13px', color: '#3D4551', marginTop: '4px' }}>
            Community Needs Assessment · {geo} · {assessmentYear}
          </div>
          {orgMission && (
            <div
              style={{
                marginTop: '10px',
                fontSize: '13px',
                color: '#3D4551',
                fontStyle: 'italic',
                borderTop: '1px solid #BDD7F5',
                paddingTop: '10px',
              }}
            >
              {orgMission}
            </div>
          )}
        </div>

        <div
          className="cna-2col-grid"
          style={{
            display: 'grid',
            gap: '16px',
            marginBottom: '20px',
          }}
        >
          <div
            style={{
              border: '1px solid #DFE1E2',
              borderRadius: '6px',
              padding: '16px',
            }}
          >
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#3D4551', marginBottom: '8px' }}>
              Top BPRS Priorities
            </div>
            {topPriorities.length === 0 ? (
              <p style={{ fontSize: '13px', color: '#71767A' }}>None scored</p>
            ) : (
              topPriorities.map((ind, i) => (
                <div
                  key={ind.id}
                  style={{ fontSize: '13px', padding: '4px 0', borderBottom: '1px solid #F0F0F0', display: 'flex', justifyContent: 'space-between' }}
                >
                  <span>
                    {i + 1}. {ind.label}
                  </span>
                  <strong style={{ color: domainColor(ind.domain) }}>{getBPRS(ind)}</strong>
                </div>
              ))
            )}
          </div>
          <div
            style={{
              border: '1px solid #DFE1E2',
              borderRadius: '6px',
              padding: '16px',
            }}
          >
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#3D4551', marginBottom: '8px' }}>
              PEARL Results
            </div>
            {topPriorities.length === 0 ? (
              <p style={{ fontSize: '13px', color: '#71767A' }}>None screened</p>
            ) : (
              topPriorities.map((ind) => {
                const status = pearlStatus(getPEARL(ind.id));
                return (
                  <div
                    key={ind.id}
                    style={{ fontSize: '13px', padding: '4px 0', borderBottom: '1px solid #F0F0F0', display: 'flex', justifyContent: 'space-between' }}
                  >
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>{ind.label}</span>
                    <span
                      style={{
                        fontWeight: 700,
                        fontSize: '11px',
                        color: status === 'proceed' ? '#1B6B2B' : status === 'review' ? '#D54309' : '#71767A',
                      }}
                    >
                      {status === 'proceed' ? '✓ PROCEED' : status === 'review' ? '⚠ REVIEW' : '○ NOT SCREENED'}
                    </span>
                  </div>
                );
              })
            )}
            {passing.length > 0 && (
              <div style={{ marginTop: '8px', fontSize: '12px', color: '#1B6B2B', fontWeight: 700 }}>
                {passing.length} of {topPriorities.length} priorities cleared PEARL
              </div>
            )}
          </div>
        </div>

        {(logicProblem || logicOutcomes) && (
          <div
            style={{
              border: '1px solid #DFE1E2',
              borderRadius: '6px',
              padding: '16px',
              marginBottom: '20px',
            }}
          >
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#3D4551', marginBottom: '8px' }}>
              Logic Model Preview
            </div>
            {logicProblem && (
              <div style={{ fontSize: '13px', color: '#3D4551', marginBottom: '6px' }}>
                <strong>Problem:</strong> {logicProblem.slice(0, 200)}{logicProblem.length > 200 ? '…' : ''}
              </div>
            )}
            {logicLongTerm && (
              <div style={{ fontSize: '13px', color: '#3D4551' }}>
                <strong>Long-Term Impact:</strong> {logicLongTerm.slice(0, 200)}{logicLongTerm.length > 200 ? '…' : ''}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button style={{ ...btnPrimary, fontSize: '15px', padding: '12px 28px' }} onClick={exportReport}>
            ⬇ Download CNA Report (.txt)
          </button>
          <button
            style={{ ...btnPrimary, fontSize: '15px', padding: '12px 28px', background: '#1B6B2B' }}
            onClick={exportDocx}
          >
            ⬇ Download Word Doc (.docx)
          </button>
          <button style={btnSecondary} onClick={() => setStep('logic')}>
            ← Back to Logic Model
          </button>
          <button
            style={{ ...btnSecondary, color: '#3D4551', borderColor: '#DFE1E2' }}
            onClick={() => {
              if (window.print) window.print();
            }}
          >
            🖨 Print
          </button>
        </div>

        <div
          style={{
            marginTop: '20px',
            padding: '12px',
            background: '#F8F9FA',
            borderRadius: '4px',
            fontSize: '12px',
            color: '#71767A',
            textAlign: 'center',
          }}
        >
          Data powered by the Nebraska Equity Atlas · neequityatlas.com ·{' '}
          {totalIndicatorsLive}+ indicators ·{' '}
          {Object.keys(RACE_LABELS).filter((r) => r !== 'all').length} race groups
        </div>
      </div>
    );
  }

  // ============= Main render ===================================================

  const currentStepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div style={{ maxWidth: '900px', margin: '0 auto', padding: '0 16px 48px' }}>
      {/* Step navigation */}
      <div
        style={{
          display: 'flex',
          borderBottom: '2px solid #DFE1E2',
          marginTop: '8px',
          overflowX: 'auto',
        }}
      >
        {STEPS.map((s, i) => {
          const active = s.key === step;
          const done = i < currentStepIndex;
          return (
            <button
              key={s.key}
              onClick={() => setStep(s.key)}
              style={{
                padding: '10px 16px',
                fontSize: '13px',
                fontWeight: active ? 800 : 600,
                color: active ? '#005EA2' : done ? '#1B6B2B' : '#71767A',
                background: 'none',
                border: 'none',
                borderBottom: active ? '3px solid #005EA2' : '3px solid transparent',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {done && !active ? '✓ ' : ''}{s.short}
            </button>
          );
        })}
      </div>

      {step === 'setup' && renderSetup()}
      {step === 'prioritize' && renderPrioritize()}
      {step === 'pearl' && renderPEARL()}
      {step === 'logic' && renderLogic()}
      {step === 'export' && renderExport()}
    </div>
  );
}
