'use client';

import { useState, useMemo, useEffect, useCallback } from 'react';
import { buildGrantDoc } from '@/lib/grant-doc';
import { cleanHp2030Label, fullLabel, isKeyDerivedLabel } from '@/lib/indicator-display';
import {
  NEBRASKA_STATEWIDE_ID,
  formatHp2030Target,
  geoScopePhrase,
  hp2030ObjectiveText,
  isStatewideGeo,
} from '@/lib/cna-display';
import { getRaceLabel } from '@/lib/canonical/race';
import { GlossaryTerm } from '@/components/glossary-term';
import { Check, Circle, Compass, Download, Printer, Sparkles, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Icon } from '@/components/icon';
import RaceBasisNote from '@/components/race-basis-note';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { fetchData } from '@/lib/fetch-data';
import { loadGeoRows, type ShardFetcher } from '@/lib/geo-shard';
import {
  CNA_RACE_GROUPS,
  SHARD_LEVEL_LABEL,
  type ShardLevel,
  blocksForCurated,
  buildCoverage,
  catalogBlocks,
  coverageExportLines,
  focalReading,
  NO_RELIABLE_MESSAGE,
  RELIABILITY_LEGEND,
  raceLabel,
  shardRefFor,
  type CoverageRow,
  type IndicatorCoverage,
} from '@/lib/cna-coverage';
import CnaCoveragePanel, { type CoverageLoad } from '@/components/cna-coverage-panel';
import { thinDataSentence } from '@/lib/reliability-display';
import { canonicalDomain, domainLabel, indicatorCount, raceBasisCaption } from '@/lib/data-guards';
import {
  benchmarkLine,
  buildAtlasIndicators,
  buildIndicatorList,
  localProblemStatement,
  domainFilterFromSearch,
  domainIndicatorCounts,
  formatRate,
  formatRatio,
  pairSummary,
  problemStatement,
  unverifiedCaveat,
  supplementSummary,
  NOT_AVAILABLE,
  type BPRSIndicator,
  type RaceSuppressionFlags,
} from '@/components/cna-guards';

// ============= Exported types (used by page.tsx server component) =============

export interface HeadlineIndicator extends RaceSuppressionFlags {
  indicator_id: string;
  domain: string;
  label: string;
  unit: string;
  black: number;
  white: number;
  rate_ratio: number;
  vintage: string;
}

export interface EquityGapItem extends RaceSuppressionFlags {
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
  /** per-domain counts written by the build from the indicator registry */
  domains?: { domain: string; url_slug?: string; display_label?: string; indicator_count: number }[];
}

export interface HP2030Benchmark {
  target: number | null;
  year: number | null;
  objective_id: string;
  description: string;
  /** 'hp2030' = a direct HP2030 objective; 'evidence_based' = another published benchmark (never labelled an HP2030 target) */
  benchmark_type?: string;
  /** 'decrease' = lower is better, 'increase' = higher is better */
  direction?: 'increase' | 'decrease';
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
export interface StatewideSupplement extends RaceSuppressionFlags {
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
  /** 'census_api' (recomputed from the Census API) or 'unverified' (typed from the named source, flagged) */
  verification?: string;
  verification_note?: string;
  /** the benchmark record of an indicator that has no numeric target (so it is not in hp2030_benchmarks.json) */
  benchmark?: HP2030Benchmark;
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

// Each criterion is boolean|null: null means "not yet answered," distinct from an
// explicit "No" — previously getPEARL() defaulted every unscreened priority to all-true,
// which pearlPasses() read as a genuine "PROCEED" determination indistinguishable from
// one a user actually screened. See pearlStatus() below.
interface PEARLRow {
  P: boolean | null;
  E: boolean | null;
  A: boolean | null;
  R: boolean | null;
  L: boolean | null;
}

// ============= Helpers ========================================================

// keyed by canonical domain slug (lib/data-guards.ts canonicalDomain), not by display label
const DOMAIN_COLORS: Record<string, string> = {
  economics: '#005EA2',
  health: '#4CAF50',
  education: '#FF9800',
  workforce_development: '#9C27B0',
  infrastructure: '#607D8B',
  social_justice: '#D54309',
  civic: '#1976D2',
  demographics: '#00838F',
  housing: '#8D6E63',
  health_insurance: '#2E7D32',
  criminal_justice: '#B71C1C',
  social_services: '#5E35B1',
  child_family_welfare: '#C2185B',
  environmental_health: '#558B2F',
};

function domainColor(slug: string) {
  return DOMAIN_COLORS[canonicalDomain(slug)] ?? '#3D4551';
}

// ZIP code areas and census tracts (1,300 entries) are not shipped in the page: the search box loads the crosswalk the first time it is used.
let crosswalkPromise: Promise<GeoEntry[]> | null = null;
function loadFineGeographies(): Promise<GeoEntry[]> {
  if (!crosswalkPromise) {
    crosswalkPromise = (async () => {
      const res = await fetchData('/data/geo_crosswalk.json');
      if (!res.ok) throw new Error(`crosswalk: HTTP ${res.status}`);
      const all = (await res.json()) as GeoEntry[];
      return all
        .filter((g) => g.geography_type === 'zcta' || g.geography_type === 'tract')
        .map((g) => ({ ...g, name: g.geography_type === 'zcta' ? `ZIP ${g.geography_id.slice(-5)}` : g.name }));
    })();
    crosswalkPromise.catch(() => { crosswalkPromise = null; });
  }
  return crosswalkPromise;
}

// One fetch per geography shard per page load. null = the Atlas has no shard for that geography (404); a network or parse failure throws and is not cached.
// Any geography's shard may be split into a core and domain parts (lib/geo-shard.ts loadGeoRows; manifest geo_shards/<level>-parts.json, 404 = not split):
// loadGeoRows rejects (GeoPartUnavailableError) when a part is missing, so a missing part shows as a load error ("could not be loaded"), never as an empty or
// partial data set read as "no data". A 404 on the core is the one rejection read as "the Atlas has no shard for that geography" (null). The loader decodes v1 and v2 files.
const shardRowCache = new Map<string, Promise<CoverageRow[] | null>>();
function loadShardRows(level: string, id: string): Promise<CoverageRow[] | null> {
  const key = `${level}/${id}`;
  let pending = shardRowCache.get(key);
  if (!pending) {
    pending = loadGeoRows(fetchData as unknown as ShardFetcher, level, id).then(
      (rows) => rows as unknown as CoverageRow[],
      (e: unknown) => {
        if (e instanceof Error && /HTTP 404$/.test(e.message)) return null;
        throw e;
      },
    );
    shardRowCache.set(key, pending);
    pending.catch(() => shardRowCache.delete(key));
  }
  return pending;
}

const DIRECTION_OF: Record<string, 'increase' | 'decrease' | undefined> = { higher_better: 'increase', lower_better: 'decrease', neutral: undefined };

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

/** An indicator's HP2030 / benchmark target with its unit ("7.5%", "$229,300", "83.7 years"). */
function targetText(ind: BPRSIndicator): string {
  const unit = ind.unit ?? (ind.supplement?.displayMode === 'ratio_only' ? 'ratio_only' : undefined);
  return formatHp2030Target(ind.hp2030Target, unit);
}

/** The statewide option added to the geography list: every figure on this page is statewide, so it is always valid. */
const STATEWIDE_GEO: GeoEntry = {
  geography_id: NEBRASKA_STATEWIDE_ID,
  geography_type: 'state',
  name: 'Nebraska',
  parent_county: '',
  parent_cbsa: '',
};

// ============= Main component =================================================

export default function CNAClient({ homeStats, hp2030, geoOptions, domainsMeta, statewideSupplement }: CNAPageProps) {
  const [step, setStep] = useState<StepKey>('setup');

  // Setup
  const [orgName, setOrgName] = useState('');
  const [orgMission, setOrgMission] = useState('');
  const [selectedGeoId, setSelectedGeoId] = useState('');
  // ZIP code areas and census tracts found through the search box (loaded on first use), and the one the user picked
  const [fineGeos, setFineGeos] = useState<GeoEntry[] | null>(null);
  const [fineGeoState, setFineGeoState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [fineGeoQuery, setFineGeoQuery] = useState('');
  const allGeos = useMemo(() => (fineGeos ? [...geoOptions, ...fineGeos] : geoOptions), [geoOptions, fineGeos]);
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

  // The indicator registry says which indicators may be compared across races and what race/ethnicity basis
  // each series uses. Until it has loaded, no rate ratio is shown (it would be a guess); if it cannot be
  // loaded, ratios still go through the other guards (suppression, zero reference, mixed units).
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [registryFailed, setRegistryFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadIndicatorRegistry()
      .then((r) => { if (live) setRegistry(r); })
      .catch(() => { if (live) setRegistryFailed(true); });
    return () => { live = false; };
  }, []);

  // Focal and reference race groups for every all-race comparison (the statewide typed pairs stay Black vs White: that is all their sources hold).
  const [focalRace, setFocalRace] = useState<string>('black');
  const [referenceRace, setReferenceRace] = useState<string>('white');

  // The assessed geography's own shard: every indicator x race group x year the Atlas publishes there.
  const [geoRows, setGeoRows] = useState<CoverageRow[] | null>(null);
  const [geoLevel, setGeoLevel] = useState<ShardLevel>('state');
  // the Nebraska rows: the estimate offered where a local value is too thin or unreliable (standard section 6), and the whole data set at state level
  const [stateRows, setStateRows] = useState<CoverageRow[] | null>(null);
  const [geoLoad, setGeoLoad] = useState<CoverageLoad>('idle');
  const [catalogLimit, setCatalogLimit] = useState(25);
  const [indicatorQuery, setIndicatorQuery] = useState('');
  useEffect(() => {
    if (!selectedGeoId) { setGeoRows(null); setGeoLoad('idle'); return; }
    const geo = isStatewideGeo(selectedGeoId) ? STATEWIDE_GEO : allGeos.find((g) => g.geography_id === selectedGeoId);
    const ref = shardRefFor(geo);
    if (!ref) { setGeoRows(null); setGeoLoad('missing'); return; }
    let live = true;
    setGeoLoad('loading');
    setGeoRows(null);
    setGeoLevel(ref.level);
    setCatalogLimit(25);
    loadShardRows(ref.level, ref.id)
      .then((rows) => { if (!live) return; if (rows) { setGeoRows(rows); setGeoLoad('ready'); } else { setGeoRows(null); setGeoLoad('missing'); } })
      .catch(() => { if (live) { setGeoRows(null); setGeoLoad('error'); } });
    // the Nebraska shard (cached after the first fetch); a failure only removes the fallback estimate, never the local data
    if (ref.level !== 'state') {
      loadShardRows('state', '31').then((rows) => { if (live) setStateRows(rows); }).catch(() => { if (live) setStateRows(null); });
    } else {
      setStateRows(null);
    }
    return () => { live = false; };
  }, [selectedGeoId, allGeos]);

  // Coverage waits for the registry (it says which indicators may be compared across races); if the registry cannot load, values are still
  // listed but nothing is compared.
  const coverage = useMemo(
    () => (geoRows && (registry || registryFailed) ? buildCoverage(geoRows, registry, { level: geoLevel }) : null),
    [geoRows, registry, registryFailed, geoLevel],
  );
  const stateCoverage = useMemo(
    () => (stateRows && geoLevel !== 'state' && (registry || registryFailed) ? buildCoverage(stateRows, registry, { level: 'state' }) : null),
    [stateRows, registry, registryFailed, geoLevel],
  );
  /** the Nebraska series of the same indicator and measure, or null */
  const fallbackFor = useCallback((cov: IndicatorCoverage): IndicatorCoverage | null => stateCoverage?.entries[cov.key] ?? null, [stateCoverage]);

  // R1: every indicator shows a clean, complete title (no raw keys such as "Acs Ne Poverty Rate Black Vs White").
  const indicators = useMemo(() => {
    const curated = buildIndicatorList(hp2030, homeStats, domainsMeta, statewideSupplement, registry, registryFailed).map((ind) => ({
      ...ind,
      origin: 'curated' as const,
      // a curated registry / home-stats label is kept; a label that is only the raw key gets the clean title
      label: isKeyDerivedLabel(ind.label, ind.id) ? (cleanHp2030Label(ind.id) ?? fullLabel(ind.label, ind.id)) : fullLabel(ind.label, ind.id),
    }));
    // every other indicator of the assessed geography (no whitelist): scorable like the curated ones, with its race groups and years
    const atlas = coverage ? buildAtlasIndicators(catalogBlocks(coverage), domainsMeta) : [];
    return [...curated, ...atlas];
  }, [hp2030, homeStats, domainsMeta, statewideSupplement, registry, registryFailed, coverage]);

  const curatedCount = useMemo(() => indicators.filter((i) => i.origin !== 'atlas').length, [indicators]);

  // coverage blocks (one per series) of every indicator at the assessed geography, computed once per geography: the cards re-render on
  // every keystroke of the search box and every slider move, and these arrays are the props of their memoized tables
  const blocksIndex = useMemo(() => {
    const m = new Map<string, { blocks: IndicatorCoverage[]; missing: string[] }>();
    if (!coverage) return m;
    for (const ind of indicators) {
      if (ind.origin === 'atlas') {
        const e = ind.coverageKey ? coverage.entries[ind.coverageKey] : undefined;
        m.set(ind.id, { blocks: e ? [e] : [], missing: [] });
      } else {
        m.set(ind.id, blocksForCurated(coverage, ind.id));
      }
    }
    return m;
  }, [coverage, indicators]);
  const NO_BLOCKS = useMemo(() => ({ blocks: [] as IndicatorCoverage[], missing: [] as string[] }), []);
  /** coverage blocks of an indicator at the assessed geography; empty when the geography's shard does not carry it */
  function blocksFor(ind: BPRSIndicator): { blocks: IndicatorCoverage[]; missing: string[] } {
    return blocksIndex.get(ind.id) ?? NO_BLOCKS;
  }

  // Legacy / alternate domain slugs in the URL (?domain=justice, ?domains=workforce) resolve through canonicalDomain.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const slugs = Array.from(new Set(indicators.map((i) => i.domainSlug)));
    const wanted = domainFilterFromSearch(window.location.search, slugs);
    if (wanted) setDomainFilter(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedGeo = useMemo(
    () => (isStatewideGeo(selectedGeoId) ? STATEWIDE_GEO : allGeos.find((g) => g.geography_id === selectedGeoId)),
    [allGeos, selectedGeoId],
  );
  const hasFineGeosInProps = useMemo(() => geoOptions.some((g) => g.geography_type === 'zcta' || g.geography_type === 'tract'), [geoOptions]);
  function openFineSearch() {
    if (hasFineGeosInProps || fineGeos || fineGeoState === 'loading') return;
    setFineGeoState('loading');
    loadFineGeographies().then((g) => { setFineGeos(g); setFineGeoState('idle'); }).catch(() => setFineGeoState('error'));
  }
  const fineMatches = useMemo(() => {
    const q = fineGeoQuery.trim().toLowerCase();
    if (!fineGeos || q.length < 2) return [];
    return fineGeos.filter((g) => g.name.toLowerCase().includes(q) || g.geography_id.includes(q)).slice(0, 12);
  }, [fineGeos, fineGeoQuery]);

  // Exclude only domains with genuinely zero data ('coming_soon'); domains mid-rollout ('partial') already have
  // real indicators. Per-domain counts come from home_stats.json `domains` (written by the build from the
  // indicator registry), keyed by canonical domain, not from domainsMeta's own stale `indicator_count`.
  const domainCounts = useMemo(() => domainIndicatorCounts(homeStats), [homeStats]);
  const activeDomains = useMemo(
    () =>
      domainsMeta
        .filter((d) => d.status !== 'coming_soon')
        .map((d) => ({ ...d, indicator_count: domainCounts.get(canonicalDomain(d.domain)) ?? d.indicator_count })),
    [domainsMeta, domainCounts],
  );

  // Site-wide totals for copy: the registry count once loaded (lib/data-guards.ts indicatorCount), else the
  // build-time figure in home_stats.json. Never a typed-in number.
  const totalIndicators = registry ? indicatorCount(registry) : homeStats.totalIndicators;
  const totalRaceGroups = homeStats.totalRaceGroups;
  const matchingIndicators = useMemo(() => {
    const q = indicatorQuery.trim().toLowerCase();
    return indicators.filter(
      (ind) => (!domainFilter || ind.domainSlug === domainFilter) && (!q || `${ind.label} ${ind.domain}`.toLowerCase().includes(q)),
    );
  }, [indicators, domainFilter, indicatorQuery]);
  // the curated indicators always show; the Atlas catalog opens in pages so a thousand cards are never mounted at once
  const visibleIndicators = useMemo(() => {
    const curated = matchingIndicators.filter((i) => i.origin !== 'atlas');
    const atlas = matchingIndicators.filter((i) => i.origin === 'atlas');
    return [...curated, ...atlas.slice(0, catalogLimit)];
  }, [matchingIndicators, catalogLimit]);
  const hiddenCatalogCount = matchingIndicators.length - visibleIndicators.length;
  // a score given to an Atlas indicator that the current geography does not carry is not lost silently: it is counted and named here
  const orphanedScores = useMemo(
    () => Object.entries(bprs).filter(([id, sc]) => sc.magnitude * sc.concern > 0 && !indicators.some((i) => i.id === id)).map(([id]) => id.replace(/^atlas:/, '').replace(/::.*$/, '')),
    [bprs, indicators],
  );
  const domainSlugs = useMemo(() => Array.from(new Set(indicators.map((i) => i.domainSlug))), [indicators]);
  const bprsDomainLabels = useMemo(() => Array.from(new Set(indicators.map((i) => i.domain))), [indicators]);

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
  // the all-race comparisons use the chosen pair; the statewide typed pairs above stay Black vs White
  const focalLabel = raceLabel(focalRace);
  const referenceLabel = raceLabel(referenceRace);
  const geoLabel = selectedGeo?.name ?? 'Nebraska';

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
      // an unrated slider stays unrated (0) until the person rates it; rating one never rates the other
      const existing = prev[id] ?? { magnitude: 0, concern: 0 };
      return { ...prev, [id]: { ...existing, [field]: val } };
    });
  }

  // The slider thumb rests at 1 (the bottom of the 1-10 scale) while a score is unrated. A person who means "1"
  // does not move the thumb, so releasing the pointer on it, or pressing a low-end key, records the 1.
  function commitIfUnrated(id: string, field: 'magnitude' | 'concern', current: number) {
    if (!(bprs[id]?.[field])) updateBPRS(id, field, current);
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

  // Auto-fill logic model from top priority
  function autoFillLogic() {
    const topId = selectedPriorities[0] ?? scoredIndicators[0]?.id;
    const ind = indicators.find((x) => x.id === topId);
    if (!ind) return;
    const geo = selectedGeo?.name ?? 'Nebraska';
    // from the assessed geography's own data when a series has a published focal AND reference value in one year; otherwise the
    // statewide statement (scoped as statewide) plus an honest line about why no local figure is used
    let problem: string | null = null;
    let localNote = '';
    let nebraskaStatement: string | null = null;
    for (const cov of blocksFor(ind).blocks) {
      const fb = fallbackFor(cov);
      const reading = focalReading(cov, focalRace, referenceRace, registry, null, { fallback: fb, areaName: geo });
      if (reading?.complete) { problem = localProblemStatement(ind, geo, cov, reading, registry); break; }
      if (reading) {
        const blockedRow = !reading.focal.derivable ? reading.focal : reading.reference;
        const blockedLabel = !reading.focal.derivable ? focalLabel : referenceLabel;
        if (!localNote) localNote = ` [${geo}: no usable ${blockedLabel} figure for ${cov.label} in ${reading.vintage} (${blockedRow.reason ?? 'no value'}); the figures above are not a ${geo} measurement. ${fb ? '' : NO_RELIABLE_MESSAGE}]`;
        // the standard's remedy for a thin or unreliable local value: the Nebraska estimate, named as such (never presented as the local value)
        if (!nebraskaStatement && fb && (reading.focal.fallback || reading.reference.fallback)) {
          const sr = focalReading(fb, focalRace, referenceRace, registry);
          if (sr?.complete) nebraskaStatement = `${thinDataSentence(blockedLabel, geo, 'Nebraska')} ${localProblemStatement(ind, 'Nebraska', fb, sr, registry)} These are Nebraska figures, not a ${geo} measurement.`;
        }
      }
    }
    if (!problem && nebraskaStatement) problem = nebraskaStatement;
    // the statewide typed pairs are Black vs White only: for any other focal / reference pair they cannot back a statement
    const statewideBW = focalRace === 'black' && referenceRace === 'white';
    setLogicProblem(
      problem ??
        (statewideBW
          ? `${problemStatement(ind, geo, fLabel, cLabel)}${localNote}`
          : `${ind.label} in ${geo} is a locally identified priority for ${focalLabel} residents. [The Atlas has no published ${focalLabel} and ${referenceLabel} pair for this indicator${geo === 'Nebraska' ? '' : ` in ${geo}`} in one year, and its statewide typed figures cover only Black and White residents, so no comparison is stated; cite local data or another source for any disparity claim before submission.]${localNote}`),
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
      `Reduced ${ind.label} disparity; increased community awareness; improved access to services for ${focalLabel} residents in ${geo}; ${ind.benchmarkType === 'hp2030' ? `measurable progress toward the HP2030 ${ind.hp2030ObjectiveId} target` : ind.hp2030Target != null ? 'measurable progress toward the benchmark shown for this indicator (not an HP2030 objective)' : 'measurable improvement from the current Nebraska value (no numeric target is published)'}`,
    );
    setLogicLongTerm(
      `Elimination of racial disparity in ${ind.label}; equitable health outcomes across all racial groups in ${geo}; sustained community capacity for data-driven health equity work`,
    );
  }

  // The race and ethnicity basis captions for the indicators in the export (same text as <RaceBasisNote />).
  function raceBasisLines(): string[] {
    if (!registry) return [];
    const ids = scoredIndicators.slice(0, 5).flatMap((i) => [i.raceId, ...blocksFor(i).blocks.map((b) => b.id)]).filter((x): x is string => !!x);
    const caps = raceBasisCaption(ids, registry);
    if (caps.length === 0) return [];
    return ['RACE AND ETHNICITY BASIS', ...caps.map((c) => c.caption), `Statewide Black/White pairs give Black ÷ White rate ratios; the all-group tables compare each group with ${referenceLabel}. "n/a" means the value was suppressed, unreliable, not published or not comparable.`, ''];
  }

  /** the all-group, all-year lines of an indicator at the assessed geography (or the stated reason there are none) */
  function coverageLines(ind: BPRSIndicator): string[] {
    const geo = selectedGeo?.name ?? 'Nebraska';
    if (geoLoad === 'error') return [`   ${geo}: the geography data could not be loaded, so no race-group or year figures are included.`];
    if (geoLoad === 'missing') return [`   ${geo}: the Atlas has no data file for this geography, so no race-group or year figures are included.`];
    if (!coverage) return [`   ${geo}: the race-group and year figures were not loaded.`];
    const { blocks } = blocksFor(ind);
    if (blocks.length === 0) return [`   ${geo}: the Atlas holds no series for this indicator at this geography; only the statewide figure above applies.`];
    return coverageExportLines(blocks, geo, referenceRace, registry, '   ', fallbackFor);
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
        'submitting this assessment to a funder or regulator. ' + geoScopePhrase(geo) + '.',
      '',
      ...raceBasisLines(),
      'RELIABILITY OF THE FIGURES',
      RELIABILITY_LEGEND,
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
        ind.pair
          ? `   Nebraska statewide, Black vs White: ${pairSummary(ind.pair, ind.unit, fLabel, cLabel, unverifiedCaveat(ind))}`
          : ind.supplement
            ? `   Nebraska statewide: ${supplementSummary(ind.supplement, fLabel, blocksFor(ind).blocks.some((b) => b.races.some((r) => r !== 'all')))}`
            : '',
        ...coverageLines(ind),
        ind.origin === 'atlas' ? '' : `   ${benchmarkLine(ind, targetText(ind))}`,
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
        'submitting this assessment to a funder or regulator. ' + geoScopePhrase(geo) + '.\n',
      ...raceBasisLines(),
      `RELIABILITY OF THE FIGURES\n${RELIABILITY_LEGEND}\n`,
      'SECTION 1 — BPRS PRIORITY INDICATORS',
      ...scoredIndicators.slice(0, 5).map((ind, i) => {
        const score = getBPRS(ind);
        const rates = ind.pair ? `\n   Nebraska statewide, Black vs White: ${pairSummary(ind.pair, ind.unit, fLabel, cLabel, unverifiedCaveat(ind))}` : ind.supplement ? `\n   Nebraska statewide: ${supplementSummary(ind.supplement, fLabel, blocksFor(ind).blocks.some((b) => b.races.some((r) => r !== 'all')))}` : '';
        const all = coverageLines(ind).join('\n');
        return `${i + 1}. ${ind.label} [${ind.domain}]\n   BPRS Score: ${score}${rates}${all ? `\n${all}` : ''}${ind.origin === 'atlas' ? '' : `\n   ${benchmarkLine(ind, targetText(ind))}`}`;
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
    minHeight: '44px',
  };

  // fixed values shown as plain text (not a disabled one-option select): nothing here can be changed
  const readOnlyStyle: React.CSSProperties = {
    padding: '10px 0',
    fontSize: '14px',
    fontWeight: 600,
    color: '#1B1B1B',
    borderBottom: '1px solid #DFE1E2',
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
    minHeight: '44px',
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
    minHeight: '44px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  // ============= Step renders ===================================================

  // ~2,000 <option>s: built once per geography list so typing in the other fields never re-diffs them
  const geoSelectGroups = useMemo(() => {
    const counties = geoOptions.filter((g) => g.geography_type === 'county');
    const places = geoOptions.filter((g) => g.geography_type === 'place');
    const zips = geoOptions.filter((g) => g.geography_type === 'zcta');
    const tracts = geoOptions.filter((g) => g.geography_type === 'tract');
    const group = (label: string, list: GeoEntry[]) => (
      <optgroup label={label}>
        {list.map((g) => (
          <option key={g.geography_id} value={g.geography_id}>
            {g.name}
          </option>
        ))}
      </optgroup>
    );
    return {
      counties,
      geoOptionGroups: (
        <>
          {group('Cities / Places', places)}
          {group(`Counties (${counties.length})`, counties)}
          {zips.length > 0 && group(`ZIP code areas (${zips.length})`, zips)}
          {tracts.length > 0 && group(`Census tracts (${tracts.length})`, tracts)}
        </>
      ),
    };
  }, [geoOptions]);

  function renderSetup() {
    const { counties, geoOptionGroups } = geoSelectGroups;
    return (
      <div style={stepStyle}>
        <h2 style={{ margin: '0 0 20px', fontSize: '20px', color: '#1B1B1B' }}>
          Community &amp; Organization Setup
        </h2>
        <div className="cna-2col-grid" style={{ display: 'grid', gap: '16px' }}>
          <div>
            <label htmlFor="cna-org-name" style={labelStyle}>Organization Name *</label>
            <input
              id="cna-org-name"
              style={inputStyle}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="e.g., Douglas County Health Department"
            />
          </div>
          <div>
            <label htmlFor="cna-prepared-by" style={labelStyle}>Prepared by (optional)</label>
            <input
              id="cna-prepared-by"
              style={inputStyle}
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Name and title"
            />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="cna-mission" style={labelStyle}>Organization Mission Statement</label>
            <textarea
              id="cna-mission"
              style={textareaStyle}
              value={orgMission}
              onChange={(e) => setOrgMission(e.target.value)}
              placeholder="Describe your organization's mission and the population you serve…"
            />
          </div>
          <div>
            <label htmlFor="cna-geography" style={labelStyle}>Assessment Geography *</label>
            <select
              id="cna-geography"
              aria-describedby="cna-geography-note"
              style={inputStyle}
              value={selectedGeoId}
              onChange={(e) => setSelectedGeoId(e.target.value)}
            >
              <option value="">— Select geography —</option>
              <option value={NEBRASKA_STATEWIDE_ID}>Nebraska (statewide)</option>
              {selectedGeo && fineGeos?.some((g) => g.geography_id === selectedGeo.geography_id) && (
                <option value={selectedGeo.geography_id}>{selectedGeo.name}</option>
              )}
              {geoOptionGroups}
            </select>
            {!hasFineGeosInProps && (
              <div style={{ marginTop: '8px' }}>
                <label htmlFor="cna-geo-search" style={{ ...labelStyle, fontSize: '12px' }}>Or find a ZIP code area or census tract</label>
                <input
                  id="cna-geo-search"
                  type="search"
                  style={inputStyle}
                  value={fineGeoQuery}
                  onFocus={openFineSearch}
                  onChange={(e) => { openFineSearch(); setFineGeoQuery(e.target.value); }}
                  placeholder="Type a ZIP code (68104) or part of a tract name"
                  aria-describedby="cna-geo-search-status"
                />
                <p id="cna-geo-search-status" role="status" style={{ fontSize: '11px', color: '#71767A', margin: '4px 0 0' }}>
                  {fineGeoState === 'loading' ? 'Loading ZIP codes and census tracts…' : fineGeoState === 'error' ? 'The ZIP code and tract list could not be loaded; reload the page to try again.' : fineGeoQuery.trim().length >= 2 && fineGeos ? `${fineMatches.length === 12 ? '12 or more' : fineMatches.length} match${fineMatches.length === 1 ? '' : 'es'}` : ''}
                </p>
                {fineMatches.length > 0 && (
                  <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }} data-testid="cna-geo-matches">
                    {fineMatches.map((g) => (
                      <li key={g.geography_id}>
                        <button
                          type="button"
                          style={{ ...btnSecondary, width: '100%', textAlign: 'left', marginBottom: '4px' }}
                          aria-pressed={selectedGeoId === g.geography_id}
                          onClick={() => { setSelectedGeoId(g.geography_id); setFineGeoQuery(''); }}
                        >
                          {g.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <p id="cna-geography-note" style={{ fontSize: '11px', color: '#71767A', margin: '4px 0 0' }}>
              The geography you pick sets the data: every indicator the Atlas publishes for it, with every race group and every year, is
              loaded from that geography&apos;s own data file{selectedGeo ? ` (${SHARD_LEVEL_LABEL[shardRefFor(selectedGeo)?.level ?? 'state']})` : ''}.
              {geoLoad === 'loading' ? ' Loading…' : ''}
              {geoLoad === 'error' ? ' The data for this geography could not be loaded; reload the page to try again.' : ''}
              {geoLoad === 'missing' ? ' The Atlas has no data file for this geography.' : ''}
              {' '}A few indicators exist only as Nebraska statewide figures (their sources never published them by place or race); those are
              labelled &ldquo;Nebraska statewide&rdquo; and are never presented as a local measurement.
            </p>
          </div>
          <div>
            <label htmlFor="cna-assessment-year" style={labelStyle}>Assessment Year</label>
            <input id="cna-assessment-year" style={{ ...inputStyle, background: '#F0F0F0' }} value={assessmentYear} readOnly />
          </div>
        </div>

        {/* Race comparison: any of the Atlas race groups against any other (default Black vs White). */}
        <div className="cna-2col-grid" style={{ marginTop: '16px', display: 'grid', gap: '12px' }}>
          <div>
            <label htmlFor="cna-focal" style={labelStyle}>Focal Population</label>
            <select id="cna-focal" style={inputStyle} value={focalRace} onChange={(e) => setFocalRace(e.target.value)}>
              {CNA_RACE_GROUPS.map((g) => <option key={g} value={g}>{raceLabel(g)}</option>)}
            </select>
            <p style={{ fontSize: '11px', color: '#71767A', margin: '4px 0 0' }}>
              <GlossaryTerm glossaryKey="bprs">BPRS</GlossaryTerm> Prioritization shows every race group the Atlas tracks
              {totalRaceGroups != null ? ` (${totalRaceGroups} groups)` : ''} for the geography you pick, and compares the focal group with the
              reference group wherever both have a published value in the same year.
            </p>
          </div>
          <div>
            <label htmlFor="cna-reference" style={labelStyle}>Reference Population</label>
            <select id="cna-reference" style={inputStyle} value={referenceRace} onChange={(e) => setReferenceRace(e.target.value)}>
              {CNA_RACE_GROUPS.map((g) => <option key={g} value={g}>{raceLabel(g)}</option>)}
            </select>
            {focalRace === referenceRace && (
              <p role="alert" style={{ fontSize: '11px', color: '#D54309', margin: '4px 0 0' }}>The focal and reference groups are the same, so no comparison can be made. Pick two different groups.</p>
            )}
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
            <GlossaryTerm glossaryKey="bprs">BPRS</GlossaryTerm> Prioritization, lists the {curatedCount} Healthy
            People 2030-aligned indicators first
            {indicators.length > curatedCount ? `, then the other ${(indicators.length - curatedCount).toLocaleString('en-US')} indicators the Atlas publishes for ${selectedGeo?.name ?? 'the geography you pick'}` : ''}
            {' '}(searchable, across {bprsDomainLabels.length} domains), so every domain above can be scored.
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
                  {d.indicator_count.toLocaleString('en-US')} indicators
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
          {domainSlugs.map((dom) => {
            const count = indicators.filter((i) => i.domainSlug === dom).length;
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
                {domainsMeta.find((d) => d.domain === dom)?.display_label ?? domainLabel(dom)} ({count})
              </button>
            );
          })}
        </div>

        {orphanedScores.length > 0 && geoLoad === 'ready' && (
          <p role="status" style={{ margin: '0 0 12px', fontSize: '12px', color: '#D54309', fontWeight: 600 }} data-testid="cna-orphaned-scores">
            {orphanedScores.length} indicator{orphanedScores.length === 1 ? '' : 's'} you scored for another geography {orphanedScores.length === 1 ? 'is' : 'are'} not published for {geoLabel}, so {orphanedScores.length === 1 ? 'its score is' : 'their scores are'} not counted here ({orphanedScores.slice(0, 5).join(', ')}{orphanedScores.length > 5 ? ', …' : ''}). The scores return if you switch back.
          </p>
        )}

        <div style={{ marginBottom: '12px' }}>
          <label htmlFor="cna-indicator-search" style={{ ...labelStyle, fontSize: '12px' }}>Search indicators</label>
          <input
            id="cna-indicator-search"
            type="search"
            style={inputStyle}
            value={indicatorQuery}
            onChange={(e) => { setIndicatorQuery(e.target.value); setCatalogLimit(25); }}
            placeholder={`Search ${indicators.length.toLocaleString('en-US')} indicators by name or domain`}
          />
          <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#71767A' }} aria-live="polite">
            {geoLoad === 'loading' ? `Loading every indicator for ${geoLabel}…` : `${matchingIndicators.length.toLocaleString('en-US')} indicator${matchingIndicators.length === 1 ? '' : 's'} match; ${visibleIndicators.length.toLocaleString('en-US')} shown.`}
          </p>
        </div>

        <div style={{ marginBottom: '12px' }}>
          <RaceBasisNote registry={registry} ids={visibleIndicators.flatMap((i) => [i.raceId, ...blocksFor(i).blocks.map((b) => b.id)]).filter((x): x is string => !!x)} />
          <p style={{ margin: '6px 0 0', fontSize: '11px', color: '#71767A' }}>
            The statewide typed pairs give {fLabel} ÷ {cLabel} rate ratios; the all-group tables compare each group with {referenceLabel}.
            &ldquo;{NOT_AVAILABLE}&rdquo; means the value was suppressed, unreliable, not published or not comparable across race groups.
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {visibleIndicators.map((ind) => {
            const scores = bprs[ind.id] ?? { magnitude: 0, concern: 0 };
            const bprsScore = scores.magnitude * scores.concern;
            const pair = ind.pair;
            return (
              <div
                key={ind.id}
                style={{
                  border: `1px solid ${bprsScore > 0 ? domainColor(ind.domainSlug) : '#DFE1E2'}`,
                  borderRadius: '6px',
                  padding: '14px 16px',
                  background: bprsScore >= 50 ? `${domainColor(ind.domainSlug)}08` : '#fff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: domainColor(ind.domainSlug),
                          background: `${domainColor(ind.domainSlug)}18`,
                          padding: '2px 8px',
                          borderRadius: '10px',
                        }}
                      >
                        {ind.domain}
                      </span>
                      <span style={{ fontSize: '11px', color: '#71767A' }}>
                        {ind.origin === 'atlas' ? 'Atlas indicator' : ind.benchmarkType === 'hp2030' ? <><GlossaryTerm glossaryKey="hp2030">HP2030</GlossaryTerm> {ind.hp2030ObjectiveId}</> : 'Benchmark'}
                      </span>
                    </div>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#1B1B1B', marginTop: '4px' }}>
                      {ind.label}
                    </div>
                    {pair && (
                      <div style={{ fontSize: '12px', color: '#3D4551', marginTop: '2px' }}>
                        <span style={{ color: '#71767A' }}>Nebraska statewide: </span>{fLabel}: <strong>{formatRate(pair.black, ind.unit)}</strong> · {cLabel}:{' '}
                        {formatRate(pair.white, ind.unit)}
                        {pair.ratio !== undefined && (
                          <>
                            {' '}·{' '}
                            <span
                              data-testid="cna-ratio"
                              style={{ color: pair.ratio != null && pair.ratio > 2 ? '#D54309' : '#3D4551', fontWeight: 700 }}
                            >
                              {pair.ratio != null ? `${formatRatio(pair.ratio)} ratio` : `ratio ${NOT_AVAILABLE}`}
                            </span>
                          </>
                        )}
                        {' '}· {benchmarkLine(ind, targetText(ind), false)}
                        {ind.verification === 'unverified' && (
                          <div style={{ fontSize: '11px', color: '#71767A', fontStyle: 'italic', marginTop: '2px' }} data-testid="cna-unverified">
                            {ind.note ?? 'Not independently verified against its source.'}
                          </div>
                        )}
                        {pair.withheld && (
                          <div style={{ fontSize: '11px', color: '#71767A', fontStyle: 'italic', marginTop: '2px' }}>
                            A value for this indicator is withheld because the estimate is suppressed or unreliable.
                          </div>
                        )}
                      </div>
                    )}
                    {!pair && ind.supplement && (
                      <div style={{ fontSize: '12px', color: '#3D4551', marginTop: '2px' }}>
                        <span style={{ color: '#71767A' }}>Nebraska statewide: </span><strong>{supplementSummary(ind.supplement, fLabel, blocksFor(ind).blocks.some((b) => b.races.some((r) => r !== 'all')))}</strong> ·{' '}
                        {benchmarkLine(ind, targetText(ind), false)}
                        {ind.supplement.note && (
                          <div style={{ fontSize: '11px', color: '#71767A', fontStyle: 'italic', marginTop: '2px' }}>
                            {ind.supplement.note}
                          </div>
                        )}
                      </div>
                    )}
                    {!pair && !ind.supplement && ind.origin !== 'atlas' && (
                      <div style={{ fontSize: '12px', color: '#71767A', marginTop: '2px', fontStyle: 'italic' }}>
                        {hp2030ObjectiveText(ind.hp2030Description)}
                      </div>
                    )}
                    {selectedGeoId && (
                      <CnaCoveragePanel
                        blocks={blocksFor(ind).blocks}
                        missingIds={blocksFor(ind).missing}
                        geoName={geoLabel}
                        focal={focalRace}
                        reference={referenceRace}
                        registry={registry}
                        load={coverage ? 'ready' : geoLoad === 'ready' ? 'loading' : geoLoad}
                        idPrefix={`cna-cov-${ind.id.replace(/[^a-z0-9]+/gi, '-')}`}
                        fallbackFor={fallbackFor}
                      />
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
                    <label htmlFor={`cna-mag-${ind.id}`} style={{ ...labelStyle, fontSize: '12px' }}>
                      Magnitude: {scores.magnitude ? `${scores.magnitude}/10` : 'not rated'}
                    </label>
                    <input
                      id={`cna-mag-${ind.id}`}
                      aria-label={`Magnitude for ${ind.label}`}
                      aria-valuetext={scores.magnitude ? `${scores.magnitude} of 10` : 'not rated yet'}
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={scores.magnitude || 1}
                      onChange={(e) => updateBPRS(ind.id, 'magnitude', +e.target.value)}
                      onPointerUp={(e) => commitIfUnrated(ind.id, 'magnitude', +e.currentTarget.value)}
                      onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'Home') commitIfUnrated(ind.id, 'magnitude', 1); }}
                      style={{ width: '100%', height: '44px', accentColor: domainColor(ind.domainSlug) }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`cna-concern-${ind.id}`} style={{ ...labelStyle, fontSize: '12px' }}>
                      Community Concern: {scores.concern ? `${scores.concern}/10` : 'not rated'}
                    </label>
                    <input
                      id={`cna-concern-${ind.id}`}
                      aria-label={`Community concern for ${ind.label}`}
                      aria-valuetext={scores.concern ? `${scores.concern} of 10` : 'not rated yet'}
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={scores.concern || 1}
                      onChange={(e) => updateBPRS(ind.id, 'concern', +e.target.value)}
                      onPointerUp={(e) => commitIfUnrated(ind.id, 'concern', +e.currentTarget.value)}
                      onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'Home') commitIfUnrated(ind.id, 'concern', 1); }}
                      style={{ width: '100%', height: '44px', accentColor: domainColor(ind.domainSlug) }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {hiddenCatalogCount > 0 && (
          <div style={{ marginTop: '12px', textAlign: 'center' }}>
            <button type="button" style={btnSecondary} onClick={() => setCatalogLimit((n) => n + 25)}>
              Show 25 more of {hiddenCatalogCount.toLocaleString('en-US')} remaining indicators
            </button>
          </div>
        )}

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
                <strong style={{ color: domainColor(ind.domainSlug) }}>{getBPRS(ind)}</strong>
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
          const badgeText = status === 'proceed' ? 'PROCEED' : status === 'review' ? 'REVIEW' : 'NOT YET SCREENED';
          const badgeIcon: LucideIcon = status === 'proceed' ? Check : status === 'review' ? TriangleAlert : Circle;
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
                  <Icon icon={badgeIcon} /> {badgeText}
                </span>
              </div>
              <div style={{ padding: '12px 16px' }}>
                {PEARL_LABELS.map(({ key, label, desc }) => (
                  <div
                    key={key}
                    role="group"
                    aria-label={`${label}: ${desc}`}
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
                        aria-label={`${label} for ${ind.label}: Yes`}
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
                        aria-label={`${label} for ${ind.label}: No`}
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
              <strong style={{ color: domainColor(topInd.domainSlug) }}>
                {topInd.label}
              </strong>
            </>
          ) : ''}.{' '}
          <button
            style={{ ...btnSecondary, padding: '3px 10px', fontSize: '12px' }}
            onClick={autoFillLogic}
          >
            <Icon icon={Sparkles} /> Auto-fill from data
          </button>
        </p>
        <p style={{ margin: '0 0 16px', fontSize: '12px', color: '#D54309', fontWeight: 600 }}>
          <Icon icon={TriangleAlert} /> Auto-filled text is a drafting aid, not a verified finding. Review every claim —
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
          <Icon icon={Compass} size={16} style={{ marginTop: 1 }} />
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
              <label htmlFor={`cna-logic-${label.replace(/[^a-z]+/gi, '-').toLowerCase()}`} style={labelStyle}>
                {label} <span style={{ fontSize: '11px', color: '#71767A', fontWeight: 400 }}>— {help}</span>
              </label>
              <textarea
                id={`cna-logic-${label.replace(/[^a-z]+/gi, '-').toLowerCase()}`}
                // tall enough for the whole text: an auto-filled statement used to sit behind a 80px scroll box
                rows={Math.min(18, Math.max(3, Math.ceil(value.length / 32)))}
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

        <div style={{ marginBottom: '16px' }}>
          <RaceBasisNote registry={registry} ids={topPriorities.flatMap((i) => [i.raceId, ...blocksFor(i).blocks.map((b) => b.id)]).filter((x): x is string => !!x)} />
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
                  <strong style={{ color: domainColor(ind.domainSlug) }}>{getBPRS(ind)}</strong>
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
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', marginRight: 8 }}>{ind.label}</span>
                    <span
                      style={{
                        fontWeight: 700,
                        fontSize: '11px',
                        color: status === 'proceed' ? '#1B6B2B' : status === 'review' ? '#D54309' : '#71767A',
                      }}
                    >
                      <Icon icon={status === 'proceed' ? Check : status === 'review' ? TriangleAlert : Circle} />{' '}
                      {status === 'proceed' ? 'PROCEED' : status === 'review' ? 'REVIEW' : 'NOT SCREENED'}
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
                <strong>Problem:</strong> {logicProblem}
              </div>
            )}
            {logicLongTerm && (
              <div style={{ fontSize: '13px', color: '#3D4551' }}>
                <strong>Long-Term Impact:</strong> {logicLongTerm}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button style={{ ...btnPrimary, fontSize: '15px', padding: '12px 28px' }} onClick={exportReport}>
            <Icon icon={Download} /> Download CNA Report (.txt)
          </button>
          <button
            style={{ ...btnPrimary, fontSize: '15px', padding: '12px 28px', background: '#1B6B2B' }}
            onClick={exportDocx}
          >
            <Icon icon={Download} /> Download Word Doc (.docx)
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
            <Icon icon={Printer} /> Print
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
          {totalIndicators != null ? `${totalIndicators.toLocaleString('en-US')} indicators` : 'indicators'}
          {totalRaceGroups != null ? ` · ${totalRaceGroups} race groups` : ''}
        </div>
      </div>
    );
  }

  // ============= Main render ===================================================

  const currentStepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="cna-root" style={{ maxWidth: 'var(--cna-max-w, 900px)', margin: '0 auto', padding: '0 16px 48px' }}>
      {/* Step navigation */}
      <div
        role="tablist"
        aria-label="Community needs assessment steps"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          borderBottom: '2px solid #DFE1E2',
          marginTop: '8px',
        }}
      >
        {STEPS.map((s, i) => {
          const active = s.key === step;
          const done = i < currentStepIndex;
          return (
            <button
              key={s.key}
              id={`cna-tab-${s.key}`}
              role="tab"
              aria-selected={active}
              aria-controls="cna-step-panel"
              tabIndex={active ? 0 : -1}
              onClick={() => setStep(s.key)}
              onKeyDown={(e) => {
                const move = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -STEPS.length : e.key === 'End' ? STEPS.length : 0;
                if (!move) return;
                e.preventDefault();
                const next = STEPS[Math.min(STEPS.length - 1, Math.max(0, i + move))];
                setStep(next.key);
                setTimeout(() => document.getElementById(`cna-tab-${next.key}`)?.focus(), 0);
              }}
              style={{
                padding: '10px 16px',
                minHeight: '44px',
                fontSize: '13px',
                fontWeight: active ? 800 : 600,
                color: active ? '#005EA2' : done ? '#1B6B2B' : '#71767A',
                background: 'none',
                border: 'none',
                borderBottom: active ? '3px solid #005EA2' : '3px solid transparent',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              {done && !active ? <><Icon icon={Check} />{' '}</> : null}{s.short}
            </button>
          );
        })}
      </div>

      <div id="cna-step-panel" role="tabpanel" aria-labelledby={`cna-tab-${step}`}>
        {step === 'setup' && renderSetup()}
        {step === 'prioritize' && renderPrioritize()}
        {step === 'pearl' && renderPEARL()}
        {step === 'logic' && renderLogic()}
        {step === 'export' && renderExport()}
      </div>
    </div>
  );
}
