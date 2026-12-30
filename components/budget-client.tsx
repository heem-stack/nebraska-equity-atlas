'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  LineChart, Line, ResponsiveContainer, Legend, Cell, ReferenceLine,
} from 'recharts';
import { ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react';
import { Icon } from '@/components/icon';
import MapLegend, { type MapLegendStop } from '@/components/map-legend';
import { GlossaryTerm } from '@/components/glossary-term';
import { getRaceLabel } from '@/lib/canonical/race';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL } from '@/lib/race-label-constants';
import { safeRateRatio, canonicalDomain, domainLabel as guardDomainLabel } from '@/lib/data-guards';
import { publishedPerCapita, guardedRatio } from '@/lib/budget-guards';
import RaceBasisNote from '@/components/race-basis-note';
import { fetchData } from '@/lib/fetch-data';
import { BURDEN_DOMAINS, formatDisparity, formatShare, formatUsd, groupToHighlight, isPlaceholderData } from '@/lib/budget-display';

// ─── Types ───────────────────────────────────────────────────────────────────

interface BudgetRecord {
  geo_fips: string;
  geo_name: string;
  geo_type: 'county' | 'state';
  domain: string;
  fiscal_year: number;
  amount_usd: number;
  award_count: number;
}

interface StateRecord {
  geo_fips: string;
  geo_name: string;
  geo_type: string;
  domain: string;
  fiscal_year: number;
  appropriated_usd: number;
  actual_usd: number;
  amount_usd: number;
  award_count: number;
}

interface EquityEstimate {
  race: string;
  domain: string;
  fiscal_year: number;
  per_capita_usd: number;
  /** shared suppression flags (lib/data-guards.ts): a flagged estimate keeps its raw value but is never shown or compared */
  suppressed?: boolean | number | string | null;
  suppression_reason?: string | null;
  moe?: number | null;
}

interface StateData {
  metadata: { source: string; note: string };
  appropriations: StateRecord[];
  equity_estimates: EquityEstimate[];
}

interface ContractRecord {
  fiscal_year: number;
  domain: string;
  owner_race: string;
  amount_usd: number;
  vendor_count: number;
}

interface CountyFeature {
  type: 'Feature';
  properties: { FIPS: string; NAME?: string; [k: string]: unknown };
  geometry: unknown;
}
interface CountyGeoJSON {
  type: 'FeatureCollection';
  features: CountyFeature[];
}

// ─── Constants ───────────────────────────────────────────────────────────────

// Labels come from lib/canonical/race.ts's RACE_LABELS (the site-wide source
// of truth also used by Results/Downloads) rather than a second hand-typed
// copy, so the same race group reads identically everywhere. 'poc' has no
// canonical equivalent — it's Budget's own aggregate concept (see the
// toCanonicalRace note below) — so it keeps its own literal label.
const RACE_GROUPS = [
  { value: 'white',    label: getRaceLabel('white') },
  { value: 'black',    label: getRaceLabel('black') },
  { value: 'hispanic', label: getRaceLabel('hispanic') },
  { value: 'aian',     label: getRaceLabel('aian') },
  { value: 'asian',    label: getRaceLabel('asian') },
  { value: 'nhpi',     label: getRaceLabel('nhpi') },
  { value: 'multiracial', label: getRaceLabel('multiracial') },
  { value: 'other',    label: getRaceLabel('other') },
  { value: 'poc',      label: PEOPLE_OF_COLOR_COMPOSITE_LABEL },
] as const;

type RaceValue = typeof RACE_GROUPS[number]['value'];

// Domain labels come from the shared guard (lib/data-guards.ts domainLabel): one list for the whole site, with
// 'workforce' resolving to the canonical workforce_development slug (label "Workforce").
function resolveDomainLabel(d: string): string {
  return guardDomainLabel(d);
}

const DOMAINS = [
  { value: 'health',              label: resolveDomainLabel('health') },
  { value: 'education',           label: resolveDomainLabel('education') },
  { value: 'infrastructure',      label: resolveDomainLabel('infrastructure') },
  { value: 'criminal_justice',    label: resolveDomainLabel('criminal_justice') },
  { value: 'social_services',     label: resolveDomainLabel('social_services') },
  { value: 'child_family_welfare',label: resolveDomainLabel('child_family_welfare') },
  { value: 'workforce_development', label: resolveDomainLabel('workforce_development') },
  { value: 'housing',             label: resolveDomainLabel('housing') },
  { value: 'other',               label: resolveDomainLabel('other') },
];

const DOMAIN_COLORS: Record<string, string> = {
  health:               '#1a4971',
  education:            '#2b6a99',
  infrastructure:       '#3d8abf',
  criminal_justice:     '#c0392b',
  social_services:      '#e67e22',
  child_family_welfare: '#8e44ad',
  workforce_development: '#27ae60',
  housing:              '#16a085',
  other:                '#7f8c8d',
};

// USASpending.gov's search API serves real data back to FY2008 (its own hard
// floor: a FY2007 query is rejected outright) and fetch_budget_data.py pulls
// that full range. Real federal data now reaches FY2025 (verified directly
// against USASpending.gov on 2026-12-17 -- FY2025 returns a complete
// 93/93-county breakdown; FY2026, though calendar-complete, comes back under
// half of FY2024/2025's totals, consistent with USASpending.gov's own
// reporting lag rather than a real spending drop, so it's left out until a
// later refresh).
//
// The equity-estimates (per-race per-capita) and state-contracting datasets
// are modeled/illustrative (see their own disclosures) and only cover through
// FY2024, so STATE_DATA_MAX_YEAR keeps every snapshot-year table that reads
// them pinned there even as the slider's real federal ceiling moves to 2025.
// State appropriations (budgeted vs. actual) had no such floor/ceiling
// question to begin with: a real alternative source was searched for and not
// found (Census's Annual Survey of State Government Finances API exposes
// Nebraska's revenue detail but not its expenditure-by-function detail; the
// Census govs/state FTP archive of real per-state finance files stops at
// FY2015), so that entire synthetic appropriations/"Budget vs. Actual" feature
// was removed from this page on 2026-12-17 rather than left presenting
// fabricated budget figures as real ones.
const MIN_YEAR = 2008;
const MAX_YEAR = 2025;
const STATE_DATA_MAX_YEAR = 2024;
const ALL_YEARS = Array.from({ length: MAX_YEAR - MIN_YEAR + 1 }, (_, i) => MIN_YEAR + i);

// Nebraska county populations (2020 Decennial Census, table P1_001N) —
// [name, population]. Verified/corrected directly against
// api.census.gov/data/2020/dec/pl: the previous hardcoded values here were
// wrong for 92 of 93 counties (Douglas +13,199/2.3%, Lincoln -1,744/-5%, etc.)
// while the statewide sum was off by only 0.2% — every per-capita figure on
// this page (Least-Served County, the per-capita choropleth and rankings)
// divides real spending by this table, so the error was real, not cosmetic.
const NE_COUNTY_POPS: Record<string, [string, number]> = {
  "31001":["Adams",31205],"31003":["Antelope",6295],"31005":["Arthur",434],"31007":["Banner",674],
  "31009":["Blaine",431],"31011":["Boone",5379],"31013":["Box Butte",10842],"31015":["Boyd",1810],
  "31017":["Brown",2903],"31019":["Buffalo",50084],"31021":["Burt",6722],"31023":["Butler",8369],
  "31025":["Cass",26598],"31027":["Cedar",8380],"31029":["Chase",3893],"31031":["Cherry",5455],
  "31033":["Cheyenne",9468],"31035":["Clay",6104],"31037":["Colfax",10582],"31039":["Cuming",9013],
  "31041":["Custer",10545],"31043":["Dakota",21582],"31045":["Dawes",8199],"31047":["Dawson",24111],
  "31049":["Deuel",1838],"31051":["Dixon",5606],"31053":["Dodge",37167],"31055":["Douglas",584526],
  "31057":["Dundy",1654],"31059":["Fillmore",5551],"31061":["Franklin",2889],"31063":["Frontier",2519],
  "31065":["Furnas",4636],"31067":["Gage",21704],"31069":["Garden",1874],"31071":["Garfield",1813],
  "31073":["Gosper",1893],"31075":["Grant",611],"31077":["Greeley",2188],"31079":["Hall",62895],
  "31081":["Hamilton",9429],"31083":["Harlan",3073],"31085":["Hayes",856],"31087":["Hitchcock",2616],
  "31089":["Holt",10127],"31091":["Hooker",711],"31093":["Howard",6475],"31095":["Jefferson",7240],
  "31097":["Johnson",5290],"31099":["Kearney",6688],"31101":["Keith",8335],"31103":["Keya Paha",769],
  "31105":["Kimball",3434],"31107":["Knox",8391],"31109":["Lancaster",322608],"31111":["Lincoln",34676],
  "31113":["Logan",716],"31115":["Loup",607],"31117":["McPherson",399],"31119":["Madison",35585],
  "31121":["Merrick",7668],"31123":["Morrill",4555],"31125":["Nance",3380],"31127":["Nemaha",7074],
  "31129":["Nuckolls",4095],"31131":["Otoe",15912],"31133":["Pawnee",2544],"31135":["Perkins",2858],
  "31137":["Phelps",8968],"31139":["Pierce",7317],"31141":["Platte",34296],"31143":["Polk",5214],
  "31145":["Red Willow",10702],"31147":["Richardson",7871],"31149":["Rock",1262],"31151":["Saline",14292],
  "31153":["Sarpy",190604],"31155":["Saunders",22278],"31157":["Scotts Bluff",36084],"31159":["Seward",17609],
  "31161":["Sheridan",5127],"31163":["Sherman",2959],"31165":["Sioux",1135],"31167":["Stanton",5842],
  "31169":["Thayer",5034],"31171":["Thomas",669],"31173":["Thurston",6773],"31175":["Valley",4059],
  "31177":["Washington",20865],"31179":["Wayne",9697],"31181":["Webster",3395],"31183":["Wheeler",774],
  "31185":["York",14125],
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmt(n: number): string {
  // Magnitude thresholds must compare the absolute value, not n itself --
  // n >= 1e6 is false for any negative number no matter how large its
  // magnitude, so a negative variance (Budget vs. Actual's "Variance" column)
  // always fell through to the last branch and printed as a raw, unscaled,
  // uncomma'd number (e.g. "$-18700997"). Sign is pulled out and placed
  // before the "$" (matching the "+" this function's callers already prepend
  // for positive variances) rather than left inside toFixed()'s own output,
  // which would read as "$-18.7M" -- dollar sign before the minus.
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

// The page's race-group comparisons (modeled per-capita estimates, contract shares by vendor ownership race) are not registry
// indicators, so the shared race-basis note reports their basis as unverified rather than guessing.
const BUDGET_RACE_BASIS_IDS = ['budget.equity_estimates.per_capita_usd', 'budget.contracting.owner_race_share'];

// Domains where a HIGHER focal/reference ratio reflects worse system contact
// or cost, not greater benefit — the page's own text already says so (see the
// "About equity estimates" disclaimer and inline captions). A ratio BELOW 1.0
// in these domains means LESS system contact, which is a good outcome, not a
// "deficit" — the generic investment-domain label set below would say the
// opposite if reused here unmodified.
const REVERSED_RR_DOMAINS = BURDEN_DOMAINS;

/**
 * Classifies a focal/reference-style ratio (rr > 1 = more for the focal group
 * than the reference group). Pass `domain` so domains in REVERSED_RR_DOMAINS
 * get direction-correct wording and coloring instead of the investment-domain
 * "DEFICIT" framing, which reads backwards for them (see REVERSED_RR_DOMAINS).
 * Omit `domain` for ratios that are never direction-reversed regardless of
 * domain, such as the contracting-equity disparity ratio.
 */
function classifyRR(rr: number, domain?: string): { label: string; color: string } {
  if (domain && REVERSED_RR_DOMAINS.has(domain)) {
    if (rr >= 2.0)   return { label: 'MUCH HIGHER',    color: '#c0392b' };
    if (rr >= 1.5)   return { label: 'HIGHER',         color: '#e67e22' };
    if (rr >= 1.2)   return { label: 'ELEVATED',       color: '#d4ac0d' };
    if (rr >= 1.05)  return { label: 'SLIGHTLY HIGHER',color: '#2ecc71' };
    if (rr >= 0.95)  return { label: 'NEAR PARITY',    color: '#27ae60' };
    if (rr >= 0.80)  return { label: 'SLIGHTLY LOWER', color: '#2ecc71' };
    if (rr >= 0.60)  return { label: 'LOWER',          color: '#27ae60' };
    return               { label: 'MUCH LOWER',     color: '#1e8449' };
  }
  if (rr >= 2.0)   return { label: 'HIGH',              color: '#c0392b' };
  if (rr >= 1.5)   return { label: 'MODERATE',          color: '#e67e22' };
  if (rr >= 1.2)   return { label: 'ELEVATED',          color: '#d4ac0d' };
  if (rr >= 1.05)  return { label: 'SLIGHTLY ELEVATED', color: '#2ecc71' };
  if (rr >= 0.95)  return { label: 'NEAR PARITY',       color: '#27ae60' };
  if (rr >= 0.80)  return { label: 'SLIGHT DEFICIT',    color: '#d4ac0d' };
  if (rr >= 0.60)  return { label: 'MODERATE DEFICIT',  color: '#e67e22' };
  return               { label: 'SEVERE DEFICIT',    color: '#c0392b' };
}

function domainLabel(d: string): string {
  return resolveDomainLabel(d);
}

/**
 * A table that may be wider than its card. It is a named, keyboard-focusable region (so arrow keys can
 * scroll it without a mouse) and, on narrow screens, says so out loud instead of silently hiding columns.
 */
function ScrollRegion({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <p className="budget-scroll-hint" aria-hidden="true">Scroll sideways to see all columns →</p>
      <div className="budget-scroll" role="region" aria-label={label} tabIndex={0} style={{ overflowX: 'auto' }}>
        {children}
      </div>
    </>
  );
}

// ─── Choropleth Sub-Component ─────────────────────────────────────────────────

/** 2026-12-19 (user-requested feature): per-county breakdown so a map click can show real
 *  figures, not just drive the choropleth color. Built once in BudgetClient from the same
 *  filtered `federal` rows spendingByFips already uses, so a click's total always agrees with
 *  the color the user clicked on. */
interface CountyBreakdown {
  total: number;
  byDomain: { domain: string; amount: number }[];
}

interface ChoroplethProps {
  spendingByFips: Map<string, number>;
  breakdownByFips?: Map<string, CountyBreakdown>;
  colors?: string[];
  legendTitle?: string;
}

function BudgetChoropleth({ spendingByFips, breakdownByFips, colors: colorsProp, legendTitle }: ChoroplethProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('maplibre-gl').Map | null>(null);
  const geojsonRef = useRef<CountyGeoJSON | null>(null);
  // The ramp is fixed for the life of a map instance (each choropleth passes a constant). Holding it in a ref keeps
  // applySpending's identity stable; listing the prop instead would re-run the map effect on every parent render.
  const colorsRef = useRef(colorsProp);
  const [legendStops, setLegendStops] = useState<MapLegendStop[]>([]);
  const [mapReady, setMapReady] = useState(false);
  // 2026-12-19 (user-requested feature, root-caused via systematic-debugging): this map had no
  // mousemove/click handlers at all, unlike the Atlas's other two choropleth maps
  // (nebraska-map.tsx, results-choropleth-map.tsx), which both ship a hover tooltip -- not a
  // regression, the interaction was simply never built for this one. hoveredCounty is the quick
  // glance (name + current displayed metric, dismissed on mouseleave); selectedCounty is the
  // persistent click-to-inspect panel (name + total + domain breakdown, stays open until closed
  // or a different county is clicked) -- hover alone can't hold enough detail to read comfortably.
  const [hoveredCounty, setHoveredCounty] = useState<{ name: string; value: number | null } | null>(null);
  const [selectedCounty, setSelectedCounty] = useState<{ fips: string; name: string } | null>(null);
  // Same satellite-view feature as the other two Atlas maps (nebraska-map.tsx, results-choropleth-
  // map.tsx) -- Esri World Imagery, free, no API key, off by default.
  const [satelliteOn, setSatelliteOn] = useState(false);

  function toggleSatellite() {
    const map = mapRef.current;
    if (!map) return;
    const next = !satelliteOn;
    setSatelliteOn(next);
    map.setLayoutProperty('bcm-satellite', 'visibility', next ? 'visible' : 'none');
    map.setPaintProperty('bcm-fill', 'fill-opacity', next ? 0.92 : 0.78);
    map.setPaintProperty('bcm-outline', 'line-width', next ? 0.9 : 0.5);
  }

  const applySpending = useCallback((spending: Map<string, number>) => {
    const map = mapRef.current;
    const geojson = geojsonRef.current;
    if (!map || !geojson) return;

    const vals = [...spending.values()].sort((a, b) => a - b);
    const q = (pct: number) =>
      vals.length === 0 ? 0 : vals[Math.min(Math.floor(vals.length * pct), vals.length - 1)];

    const colors = colorsRef.current ?? ['#dbeafe', '#93c5fd', '#3b82f6', '#1d4ed8'];
    const stepExpr: unknown[] = ['step', ['to-number', ['get', 'spend'], 0], '#e5e7eb'];
    let prev = -Infinity;
    const breaks: number[] = [];
    [q(0.25), q(0.5), q(0.75), q(0.9)].forEach((v, i) => {
      if (v > prev) { stepExpr.push(v, colors[i]); prev = v; breaks.push(v); }
    });

    // Surface the same breakpoints the fill-color expression above was computing
    // internally so MapLegend can render real numeric ranges instead of nothing
    // at all — previously the quantile breaks drove only the map colors. Mirrors
    // the `step` expression's own bucketing exactly: values below breaks[0] get
    // its base color '#e5e7eb', and breaks[i] <= value < breaks[i+1] gets colors[i]
    // (the stop at index i was pushed right after breaks[i] above).
    const stops: MapLegendStop[] = [{ color: '#d4d4d4', label: 'No data' }];
    if (breaks.length > 0) {
      stops.push({ color: '#e5e7eb', max: breaks[0] });
      breaks.forEach((b, i) => {
        stops.push({ color: colors[i], min: b, max: breaks[i + 1] });
      });
    } else {
      stops.push({ color: '#e5e7eb', label: 'All counties' });
    }
    setLegendStops(stops);

    const enriched: CountyGeoJSON = {
      ...geojson,
      features: geojson.features.map(f => ({
        ...f,
        properties: {
          ...f.properties,
          spend: spending.get(String(f.properties.FIPS).padStart(5, '0')) ?? null,
        },
      })),
    };

    function doUpdate() {
      const src = map!.getSource('bcm-counties') as { setData?: (d: unknown) => void } | undefined;
      src?.setData?.(enriched as never);
      if (map!.getLayer('bcm-fill')) {
        map!.setPaintProperty('bcm-fill', 'fill-color',
          ['case', ['!=', ['get', 'spend'], null], stepExpr, '#d4d4d4'] as never);
      }
    }
    if (map.isStyleLoaded()) doUpdate();
    else map.once('load', doUpdate);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !containerRef.current) return;
    let map: import('maplibre-gl').Map | null = null;
    // Whether this map instance has a real domain breakdown to show on click (Federal Spending
    // does; Per-Capita doesn't, since per-capita isn't additive across domains) -- a fixed
    // capability of which map this is, not something that changes after mount.
    const hasBreakdown = !!breakdownByFips;

    async function init() {
      try {
        const maplibre = await import('maplibre-gl');
        // @ts-ignore — already in globals.css; swallow errors from edge env
        await import('maplibre-gl/dist/maplibre-gl.css').catch(() => {});
        if (typeof maplibre.setWorkerUrl === 'function') {
          maplibre.setWorkerUrl('/maplibre-gl-csp-worker.js');
        } else {
          (maplibre as unknown as { workerUrl: string }).workerUrl = '/maplibre-gl-csp-worker.js';
        }
        const geojsonRes = await fetchData('/data/nebraska-counties.geojson');
        const geojson: CountyGeoJSON = await geojsonRes.json();
        geojsonRef.current = geojson;

        map = new maplibre.Map({
          container: containerRef.current!,
          style: {
            version: 8,
            sources: {},
            layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f0f4f8' } }],
          },
          bounds: [-104.05, 39.99, -95.3, 43.0],
          fitBoundsOptions: { padding: 16 },
          // Esri's terms require visible attribution whenever the satellite layer can be shown.
          attributionControl: { compact: true },
          scrollZoom: false,
        });
        mapRef.current = map;

        map.on('load', () => {
          if (!map) return;
          setMapReady(true);
          // Satellite imagery, added first so it's the bottom-most layer.
          map.addSource('bcm-satellite', {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            attribution: 'Esri, Maxar, Earthstar Geographics',
          });
          map.addLayer({ id: 'bcm-satellite', type: 'raster', source: 'bcm-satellite', layout: { visibility: 'none' } });

          map.addSource('bcm-counties', {
            type: 'geojson',
            // geometry: unknown in CountyFeature → cast to satisfy maplibre's GeoJSON type
            data: { ...geojson, features: geojson.features.map(f => ({ ...f, properties: { ...f.properties, spend: null } })) } as never,
            promoteId: 'FIPS',
          });
          map.addLayer({ id: 'bcm-fill', type: 'fill', source: 'bcm-counties',
            paint: {
              'fill-color': '#d4d4d4',
              'fill-opacity': ['case', ['boolean', ['feature-state', 'hovered'], false], 0.95, 0.78],
            } });
          map.addLayer({ id: 'bcm-outline', type: 'line', source: 'bcm-counties',
            paint: {
              'line-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#162E51', '#94a3b8'],
              'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2, 0.5],
            } });

          // 2026-12-19 (user-requested feature): hover tooltip + click-to-inspect panel --
          // this map previously had no interaction at all. Mirrors results-choropleth-map.tsx's
          // hover pattern (feature-state via promoteId: 'FIPS', already set above).
          let hoveredFips: string | null = null;
          map.on('mousemove', 'bcm-fill', e => {
            if (!map || !e.features?.length) return;
            const feat = e.features[0];
            const fips = feat.properties?.FIPS;
            if (hoveredFips && hoveredFips !== fips)
              map.setFeatureState({ source: 'bcm-counties', id: hoveredFips }, { hovered: false });
            hoveredFips = fips ?? null;
            if (hoveredFips) map.setFeatureState({ source: 'bcm-counties', id: hoveredFips }, { hovered: true });
            setHoveredCounty({
              name: feat.properties?.NAMELSAD ?? feat.properties?.NAME ?? '',
              value: feat.properties?.spend != null ? Number(feat.properties.spend) : null,
            });
            map.getCanvas().style.cursor = hasBreakdown ? 'pointer' : '';
          });
          map.on('mouseleave', 'bcm-fill', () => {
            if (!map) return;
            if (hoveredFips) map.setFeatureState({ source: 'bcm-counties', id: hoveredFips }, { hovered: false });
            hoveredFips = null;
            setHoveredCounty(null);
            map.getCanvas().style.cursor = '';
          });
          // Click-to-inspect only makes sense where there's a real domain breakdown to show --
          // without breakdownByFips (the Per-Capita map), a click would only ever open a panel
          // saying "not available", which is worse than not offering the interaction at all. See
          // the matching guards on the hover hint and cursor style below.
          if (hasBreakdown) {
            let selectedFips: string | null = null;
            map.on('click', 'bcm-fill', e => {
              if (!map || !e.features?.length) return;
              const feat = e.features[0];
              const fips = feat.properties?.FIPS;
              if (!fips) return;
              if (selectedFips && selectedFips !== fips)
                map.setFeatureState({ source: 'bcm-counties', id: selectedFips }, { selected: false });
              selectedFips = fips;
              map.setFeatureState({ source: 'bcm-counties', id: fips }, { selected: true });
              setSelectedCounty({ fips, name: feat.properties?.NAMELSAD ?? feat.properties?.NAME ?? '' });
            });
          }

          applySpending(spendingByFips);
        });
      } catch (err) {
        console.error('Map init error:', err);
      }
    }

    init();
    return () => { map?.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    applySpending(spendingByFips);
  }, [spendingByFips, applySpending]);

  return (
    <div style={{ position: 'relative' }}>
      <div ref={containerRef} style={{ width: '100%', height: 340, borderRadius: 8 }} />
      {mapReady && (
        <button
          type="button"
          onClick={toggleSatellite}
          aria-pressed={satelliteOn}
          aria-label={satelliteOn ? 'Switch to map view' : 'Switch to satellite view'}
          style={{
            position: 'absolute',
            top: '0.625rem',
            left: '0.625rem',
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: '0.375rem',
            padding: '0.375rem 0.625rem',
            borderRadius: '4px',
            border: '2px solid rgba(0,0,0,0.1)',
            backgroundColor: satelliteOn ? '#162E51' : '#FFFFFF',
            color: satelliteOn ? '#FFFFFF' : '#1B1B1B',
            fontSize: '0.75rem',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="M1.5 5.5L8 1.5l6.5 4-6.5 4-6.5-4z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M1.5 10.5L8 14.5l6.5-4" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
          {satelliteOn ? 'Map' : 'Satellite'}
        </button>
      )}
      {legendStops.length > 0 && (
        // Below the map, not over it: the default legend is absolutely positioned on the map, where it hid the
        // south-east counties on desktop and most of the state at 375 px.
        <MapLegend
          title={legendTitle ?? 'Spending'}
          unit="usd"
          stops={legendStops}
          style={{ position: 'static', display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: '1rem', marginTop: '0.5rem', boxShadow: 'none', background: '#f8fafc' }}
        />
      )}
      {/* Hover tooltip -- quick glance, dismissed on mouseleave. Hidden while the click panel
          for the SAME county is open, so the two don't visually collide. */}
      {hoveredCounty && selectedCounty?.name !== hoveredCounty.name && (
        <div
          style={{
            position: 'absolute',
            bottom: '0.75rem',
            left: '0.75rem',
            background: 'rgba(255,255,255,0.95)',
            padding: '0.3rem 0.6rem',
            borderRadius: '3px',
            fontSize: '0.8125rem',
            fontWeight: 600,
            border: '1px solid #c9d2dc',
            pointerEvents: 'none',
          }}
        >
          {hoveredCounty.name}
          {hoveredCounty.value != null && (
            <span style={{ fontWeight: 400, marginLeft: '0.4rem', color: '#565C65' }}>
              {fmt(hoveredCounty.value)}
            </span>
          )}
          {breakdownByFips && (
            <span style={{ fontWeight: 400, marginLeft: '0.4rem', color: '#005EA2' }}>· click for details</span>
          )}
        </div>
      )}
      {/* Click-to-inspect panel -- persistent until closed or a different county is clicked,
          since a hover tooltip alone can't hold a domain breakdown comfortably. */}
      {selectedCounty && (
        <div
          role="dialog"
          aria-label={`${selectedCounty.name} spending detail`}
          style={{
            position: 'absolute',
            top: '0.625rem',
            right: '0.625rem',
            width: '230px',
            maxHeight: 'calc(100% - 1.25rem)',
            overflowY: 'auto',
            background: '#FFFFFF',
            border: '1px solid #DFE1E2',
            borderRadius: '6px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
            zIndex: 2,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              padding: '0.625rem 0.75rem',
              borderBottom: '1px solid #DFE1E2',
              backgroundColor: '#162E51',
              borderTopLeftRadius: '6px',
              borderTopRightRadius: '6px',
            }}
          >
            <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#FFFFFF' }}>
              {selectedCounty.name}
            </span>
            <button
              type="button"
              onClick={() => {
                const map = mapRef.current;
                if (map) map.setFeatureState({ source: 'bcm-counties', id: selectedCounty.fips }, { selected: false });
                setSelectedCounty(null);
              }}
              aria-label="Close county detail"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#FFFFFF',
                fontSize: '0.9375rem',
                lineHeight: 1,
                cursor: 'pointer',
                padding: '0 0 0 0.5rem',
              }}
            >
              ×
            </button>
          </div>
          <div style={{ padding: '0.625rem 0.75rem' }}>
            {(() => {
              // The click handler that sets selectedCounty is only wired up when breakdownByFips
              // is provided (see hasBreakdown in the map-init effect above), so this panel never
              // opens on a map without one.
              const breakdown = breakdownByFips?.get(selectedCounty.fips);
              if (!breakdown || breakdown.total === 0) {
                return (
                  <p style={{ margin: 0, fontSize: '0.75rem', color: '#71767A' }}>
                    No spending data for the current filters.
                  </p>
                );
              }
              const sortedDomains = breakdown.byDomain.slice().sort((a, b) => b.amount - a.amount);
              return (
                <>
                  <div style={{ marginBottom: '0.5rem' }}>
                    <div style={{ fontSize: '0.6875rem', color: '#71767A', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      Total (current filters)
                    </div>
                    <div style={{ fontSize: '1.125rem', fontWeight: 700, color: '#162E51' }}>
                      {fmt(breakdown.total)}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.6875rem', color: '#71767A', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '0.25rem' }}>
                    By domain
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    {sortedDomains.map(({ domain, amount }) => (
                      <div key={domain} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.75rem', color: '#1B1B1B', minWidth: 0 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: DOMAIN_COLORS[domain] ?? '#7f8c8d', flexShrink: 0 }} />
                          <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{domainLabel(domain)}</span>
                        </span>
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#1B1B1B', flexShrink: 0 }}>{fmt(amount)}</span>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function BudgetClient() {
  // Data state
  const [federal, setFederal] = useState<BudgetRecord[] | null>(null);
  const [stateData, setStateData] = useState<StateData | null>(null);
  const [contracting, setContracting] = useState<{ contracts: ContractRecord[]; metadata?: { is_synthetic?: boolean; source?: string } } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Controls
  const [source, setSource] = useState<'federal' | 'state' | 'combined'>('federal');
  const [yearMin, setYearMin] = useState(MIN_YEAR);
  const [yearMax, setYearMax] = useState(MAX_YEAR);
  const [selectedDomains, setSelectedDomains] = useState<string[]>(DOMAINS.map(d => d.value));
  const [geoLevel, setGeoLevel] = useState<'state' | 'county'>('county');
  const [focalRace, setFocalRace] = useState<RaceValue>('black');
  const [referenceRace, setReferenceRace] = useState<RaceValue>('white');
  const [viewMode, setViewMode] = useState<'spending' | 'contracting'>('spending');
  const [domainOpen, setDomainOpen] = useState(false);
  // True when budget_federal_spending.json's own metadata says it was produced
  // by the synthetic fallback (the real USASpending.gov pull returned too few
  // rows), not an actual USASpending.gov API response. Drives the Federal
  // Spending sourcing captions below instead of unconditionally citing
  // USASpending.gov regardless of where the numbers actually came from.
  const [federalIsSynthetic, setFederalIsSynthetic] = useState(false);

  // ?domains=... / ?domain=... (old slugs such as justice or workforce included) pre-selects the matching spending domains
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const raw = qs.get('domains') ?? qs.get('domain');
    if (!raw) return;
    const wanted = raw.split(',').map(x => canonicalDomain(x));
    const picked = DOMAINS.filter(d => wanted.includes(d.value)).map(d => d.value);
    if (picked.length > 0) setSelectedDomains(picked);
  }, []);

  // Fetch data
  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetchData('/data/budget_federal_spending.json').then(r => r.json()),
      fetchData('/data/budget_state_appropriations.json').then(r => r.json()),
      fetchData('/data/budget_state_contracting.json').then(r => r.json()),
    ])
      .then(([fed, state, ctg]) => {
        // budget_federal_spending.json is { metadata, records } once generated by
        // the current fetch_budget_data.py; fall back to treating it as a bare
        // array for an older/unregenerated copy of the file.
        const fedPayload = fed as
          | { metadata?: { is_synthetic?: boolean }; records?: BudgetRecord[] }
          | BudgetRecord[];
        const fedRecords: BudgetRecord[] = Array.isArray(fedPayload) ? fedPayload : (fedPayload.records ?? []);
        const fedMeta = Array.isArray(fedPayload) ? undefined : fedPayload.metadata;
        setFederal(fedRecords.map(r => ({ ...r, domain: canonicalDomain(r.domain) })));
        setFederalIsSynthetic(Boolean(fedMeta?.is_synthetic));
        // Normalize the data files' 'multi' race code to the canonical
        // 'multiracial' slug RACE_GROUPS now uses, so `e.race === focalRace`
        // comparisons agree. Deliberately narrow (not a full raceSlug() pass):
        // 'poc' here is budget's own aggregate concept and must stay 'poc' to
        // keep matching RACE_GROUPS' own 'poc' entry — raceSlug() would
        // otherwise rewrite it to the canonical 'people_of_color' and silently
        // break every POC comparison in this file.
        const toCanonicalRace = (r: string) => (r === 'multi' ? 'multiracial' : r);
        const normState = state as StateData;
        setStateData({
          ...normState,
          equity_estimates: normState.equity_estimates.map(e => ({ ...e, race: toCanonicalRace(e.race), domain: canonicalDomain(e.domain) })),
        });
        const normCtg = ctg as { contracts: ContractRecord[]; metadata?: { is_synthetic?: boolean; source?: string } };
        setContracting({
          metadata: normCtg.metadata,
          contracts: normCtg.contracts.map(c => ({ ...c, owner_race: toCanonicalRace(c.owner_race), domain: canonicalDomain(c.domain) })),
        });
        setLoading(false);
      })
      .catch(err => {
        setError(String(err));
        setLoading(false);
      });
  }, []);

  // ── Derived: active records (filtered by source, year, domain) ──────────────
  const federalFiltered = useMemo<BudgetRecord[]>(() => {
    if (!federal) return [];
    return federal.filter(r =>
      r.fiscal_year >= yearMin &&
      r.fiscal_year <= yearMax &&
      selectedDomains.includes(r.domain) &&
      (geoLevel === 'state' ? r.geo_type === 'state' : true)
    );
  }, [federal, yearMin, yearMax, selectedDomains, geoLevel]);

  // No real source for state appropriations was found (see MAX_YEAR's comment
  // above), so the "State"/"Combined" spending source and the Budget vs.
  // Actual view were removed entirely rather than built from stateFiltered's
  // fabricated appropriated/actual figures -- the Source toggle below only
  // ever sets 'federal', so the `source !== 'federal'` / `source === 'state'`
  // branches left elsewhere in this file are dead but harmless.

  // ── Derived: domain totals for bar chart ────────────────────────────────────
  const domainTotals = useMemo<{ domain: string; label: string; amount: number }[]>(() => {
    const totals = new Map<string, number>();
    if (source !== 'state') {
      for (const r of federalFiltered.filter(x => x.geo_type === 'state')) {
        totals.set(r.domain, (totals.get(r.domain) ?? 0) + r.amount_usd);
      }
    }
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([domain, amount]) => ({ domain, label: domainLabel(domain), amount }));
  }, [federalFiltered, source]);

  // ── Derived: year trend data ─────────────────────────────────────────────────
  const trendData = useMemo<{ year: number; federal: number; state: number; combined: number }[]>(() => {
    const byYear = new Map<number, { federal: number; state: number }>();
    for (const yr of ALL_YEARS.filter(y => y >= yearMin && y <= yearMax)) {
      byYear.set(yr, { federal: 0, state: 0 });
    }
    for (const r of federalFiltered.filter(x => x.geo_type === 'state')) {
      const yr = byYear.get(r.fiscal_year);
      if (yr) yr.federal += r.amount_usd;
    }
    return [...byYear.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([year, { federal: fed, state: st }]) => ({
        year,
        federal: fed,
        state: st,
        combined: fed + st,
      }));
  }, [federalFiltered, yearMin, yearMax]);

  // ── Derived: county spending for choropleth ──────────────────────────────────
  const spendingByFips = useMemo<Map<string, number>>(() => {
    const m = new Map<string, number>();
    if (source === 'state') return m;
    for (const r of federal ?? []) {
      if (r.geo_type !== 'county') continue;
      if (!selectedDomains.includes(r.domain)) continue;
      if (r.fiscal_year < yearMin || r.fiscal_year > yearMax) continue;
      m.set(r.geo_fips, (m.get(r.geo_fips) ?? 0) + r.amount_usd);
    }
    return m;
  }, [federal, selectedDomains, yearMin, yearMax, source]);

  /** 2026-12-19 (user-requested feature): per-county, per-domain breakdown for the map's new
   *  click-to-inspect panel. Built with the EXACT same filters as spendingByFips (county/domain/
   *  year-range), one pass over `federal`, so the panel's total always agrees with the color the
   *  user clicked on -- a second, differently-filtered pass here would silently drift from what
   *  the choropleth shows. */
  const countyBreakdownByFips = useMemo<Map<string, CountyBreakdown>>(() => {
    const m = new Map<string, CountyBreakdown>();
    if (source === 'state') return m;
    for (const r of federal ?? []) {
      if (r.geo_type !== 'county') continue;
      if (!selectedDomains.includes(r.domain)) continue;
      if (r.fiscal_year < yearMin || r.fiscal_year > yearMax) continue;
      let entry = m.get(r.geo_fips);
      if (!entry) { entry = { total: 0, byDomain: [] }; m.set(r.geo_fips, entry); }
      entry.total += r.amount_usd;
      const domainEntry = entry.byDomain.find(d => d.domain === r.domain);
      if (domainEntry) domainEntry.amount += r.amount_usd;
      else entry.byDomain.push({ domain: r.domain, amount: r.amount_usd });
    }
    return m;
  }, [federal, selectedDomains, yearMin, yearMax, source]);

  // ── Derived: equity estimates for table (2-race comparison) ─────────────────
  const equityRows = useMemo(() => {
    if (!stateData) return [];
    const latestYear = Math.min(yearMax, STATE_DATA_MAX_YEAR);
    return DOMAINS.filter(d => selectedDomains.includes(d.value)).map(domainDef => {
      const focalEst = stateData.equity_estimates.find(
        e => e.race === focalRace && e.domain === domainDef.value && e.fiscal_year === latestYear
      );
      const refEst = stateData.equity_estimates.find(
        e => e.race === referenceRace && e.domain === domainDef.value && e.fiscal_year === latestYear
      );
      const focalPc = publishedPerCapita(focalEst);
      const refPc   = publishedPerCapita(refEst);
      const rr = guardedRatio(focalPc, refPc, 'usd', 2);
      return { ...domainDef, focalPc, refPc, rr };
    });
  }, [stateData, selectedDomains, focalRace, referenceRace, yearMax]);

  // ── Derived: all-race per-capita matrix (all 9 races × all selected domains) ─
  const allRaceMatrix = useMemo(() => {
    if (!stateData) return [];
    const latestYear = Math.min(yearMax, STATE_DATA_MAX_YEAR);
    return DOMAINS.filter(d => selectedDomains.includes(d.value)).map(domainDef => {
      const raceData = RACE_GROUPS.map(rg => {
        const est = stateData.equity_estimates.find(
          e => e.race === rg.value && e.domain === domainDef.value && e.fiscal_year === latestYear
        );
        return { race: rg.value, label: rg.label, perCapita: publishedPerCapita(est) };
      });
      const vals = raceData.map(r => r.perCapita).filter((v): v is number => v !== null);
      const maxPc = vals.length ? Math.max(...vals) : 0;
      const minPc = vals.length ? Math.min(...vals) : 0;
      return { ...domainDef, raceData, maxPc, minPc, gapRatio: guardedRatio(maxPc, minPc, 'usd', 2) };
    });
  }, [stateData, selectedDomains, yearMax]);

  // ── Derived: per-domain trend (each domain separately for stacked view) ──────
  const domainTrendData = useMemo(() => {
    if (!federal) return [];
    const byYearDomain = new Map<string, number>();
    for (const r of federal) {
      if (r.geo_type !== 'state') continue;
      if (!selectedDomains.includes(r.domain)) continue;
      if (r.fiscal_year < yearMin || r.fiscal_year > yearMax) continue;
      const key = `${r.fiscal_year}|${r.domain}`;
      byYearDomain.set(key, (byYearDomain.get(key) ?? 0) + r.amount_usd);
    }
    return ALL_YEARS.filter(y => y >= yearMin && y <= yearMax).map(year => {
      const row: Record<string, number | string> = { year };
      for (const d of DOMAINS) {
        if (selectedDomains.includes(d.value)) {
          row[d.value] = byYearDomain.get(`${year}|${d.value}`) ?? 0;
        }
      }
      return row;
    });
  }, [federal, selectedDomains, yearMin, yearMax]);

  // ── Derived: domain impact scorecard (Section 1) ─────────────────────────────
  const domainImpactScores = useMemo(() => {
    if (!stateData) return [];
    const latestYear = Math.min(yearMax, STATE_DATA_MAX_YEAR);
    const totalBudget = domainTotals.reduce((s, d) => s + d.amount, 0) || 1;

    return DOMAINS.filter(d => selectedDomains.includes(d.value)).map(domainDef => {
      const raceEstimates = RACE_GROUPS
        .map(rg => {
          const est = stateData.equity_estimates.find(
            e => e.race === rg.value && e.domain === domainDef.value && e.fiscal_year === latestYear
          );
          return { race: rg.value, label: rg.label, perCapita: est?.per_capita_usd ?? 0 };
        })
        .filter(r => r.perCapita > 0);

      const perCapitaVals = raceEstimates.map(r => r.perCapita);
      const maxPc = perCapitaVals.length > 0 ? Math.max(...perCapitaVals) : 0;
      const minPc = perCapitaVals.length > 0 ? Math.min(...perCapitaVals) : 0;
      const equityGapRatio = minPc > 0 ? +(maxPc / minPc).toFixed(2) : 1;
      const highestRace = raceEstimates.find(r => r.perCapita === maxPc);
      const lowestRace  = raceEstimates.find(r => r.perCapita === minPc);

      const totalSpending = domainTotals.find(d => d.domain === domainDef.value)?.amount ?? 0;

      return { ...domainDef, totalSpending, spendShare: totalSpending / totalBudget,
               equityGapRatio, highestRace, lowestRace,
               highlight: groupToHighlight(domainDef.value, raceEstimates) };
      // Ranked by equityGapRatio alone (below), not by totalSpending × equityGapRatio.
      // That composite multiplied a dollar figure spanning ~45x across domains by a
      // ratio spanning ~4x, so it was really just ranking by budget size: Health/
      // Education (largest budgets, below-average equity gaps) always took #1/#2,
      // while Housing (smaller budget, a genuinely elevated gap) always ranked last
      // — the opposite of what "biggest domains of spending impact" claims to show.
    })
      // A year range entirely outside the equity estimates' real FY2015-FY2024
      // coverage (e.g. FY2008-2012) leaves raceEstimates empty for every domain --
      // but minPc > 0 ? ... : 1 silently defaulted equityGapRatio to a confident-
      // looking "1.00x NEAR PARITY" instead of signaling no data, even though
      // highestRace/lowestRace correctly fell through to undefined ("--" in the
      // MOST UNDERSERVED column right next to it). The result was a fully-populated,
      // ranked 9-row table mixing real dollar totals (from real federal spending
      // data, which does cover FY2008) with a fabricated equity metric for a period
      // that has no equity data at all. Dropping domains with no real raceEstimates
      // here -- the same pattern already used for contractingEquity's
      // `domainTotal > 0` filter -- lets the existing domainImpactScores.length===0
      // guard below correctly render "No data for selected filters." instead.
      .filter(d => d.highestRace !== undefined)
      .sort((a, b) => b.equityGapRatio - a.equityGapRatio);
  }, [stateData, selectedDomains, domainTotals, yearMax]);

  // ── Derived: per-capita county spending (Section 2) ─────────────────────────
  const perCapitaByFips = useMemo<Map<string, number>>(() => {
    const raw = new Map<string, number>();
    if (source === 'state' || !federal) return raw;
    for (const r of federal) {
      if (r.geo_type !== 'county') continue;
      if (!selectedDomains.includes(r.domain)) continue;
      if (r.fiscal_year < yearMin || r.fiscal_year > yearMax) continue;
      raw.set(r.geo_fips, (raw.get(r.geo_fips) ?? 0) + r.amount_usd);
    }
    const result = new Map<string, number>();
    for (const [fips, total] of raw) {
      const pop = NE_COUNTY_POPS[fips]?.[1] ?? 1;
      result.set(fips, Math.round(total / pop));
    }
    return result;
  }, [federal, selectedDomains, yearMin, yearMax, source]);

  const countyRankings = useMemo<{ fips: string; name: string; total: number; pop: number; perCapita: number }[]>(() => {
    if (!federal || source === 'state') return [];
    const totals = new Map<string, { name: string; total: number }>();
    for (const r of federal) {
      if (r.geo_type !== 'county') continue;
      if (!selectedDomains.includes(r.domain)) continue;
      if (r.fiscal_year < yearMin || r.fiscal_year > yearMax) continue;
      const ex = totals.get(r.geo_fips);
      if (ex) ex.total += r.amount_usd;
      else totals.set(r.geo_fips, { name: r.geo_name, total: r.amount_usd });
    }
    return [...totals.entries()].map(([fips, { name, total }]) => {
      const pop = NE_COUNTY_POPS[fips]?.[1] ?? 1;
      return { fips, name, total, pop, perCapita: Math.round(total / pop) };
    }).sort((a, b) => b.perCapita - a.perCapita);
  }, [federal, selectedDomains, yearMin, yearMax, source]);

  // ── Derived: contracting by domain (all years, filtered) ────────────────────
  const contractingByDomain = useMemo(() => {
    if (!contracting) return [];
    const totals = new Map<string, number>();
    for (const c of contracting.contracts) {
      if (c.fiscal_year < yearMin || c.fiscal_year > yearMax) continue;
      if (!selectedDomains.includes(c.domain)) continue;
      totals.set(c.domain, (totals.get(c.domain) ?? 0) + c.amount_usd);
    }
    return DOMAINS.filter(d => totals.has(d.value)).map(d => ({
      domain: d.value, label: d.label, amount: totals.get(d.value) ?? 0,
    })).sort((a, b) => b.amount - a.amount);
  }, [contracting, yearMin, yearMax, selectedDomains]);

  // ── Derived: contracting by race (all races, filtered) ──────────────────────
  const contractingByRace = useMemo(() => {
    if (!contracting) return [];
    const totals = new Map<string, number>();
    let grandTotal = 0;
    for (const c of contracting.contracts) {
      if (c.fiscal_year < yearMin || c.fiscal_year > yearMax) continue;
      if (!selectedDomains.includes(c.domain)) continue;
      totals.set(c.owner_race, (totals.get(c.owner_race) ?? 0) + c.amount_usd);
      grandTotal += c.amount_usd;
    }
    return RACE_GROUPS.filter(r => r.value !== 'poc' && totals.has(r.value)).map(r => ({
      race: r.value, label: r.label,
      amount: totals.get(r.value) ?? 0,
      share: grandTotal > 0 ? (totals.get(r.value) ?? 0) / grandTotal : 0,
    })).sort((a, b) => b.amount - a.amount);
  }, [contracting, yearMin, yearMax, selectedDomains]);

  // ── Derived: contracting equity — per-domain race breakdown ─────────────────
  const contractingEquity = useMemo(() => {
    if (!contracting) return [];
    const latestYear = Math.min(yearMax, STATE_DATA_MAX_YEAR);
    return DOMAINS.filter(d => selectedDomains.includes(d.value)).map(domainDef => {
      const domainContracts = contracting.contracts.filter(
        c => c.domain === domainDef.value && c.fiscal_year === latestYear
      );
      const domainTotal = domainContracts.reduce((s, c) => s + c.amount_usd, 0);
      const raceBreakdown: { race: RaceValue; label: string; amount: number; share: number }[] =
        RACE_GROUPS.filter(r => r.value !== 'poc').map(rg => {
          const amt = domainContracts
            .filter(c => c.owner_race === rg.value)
            .reduce((s, c) => s + c.amount_usd, 0);
          return { race: rg.value, label: rg.label, amount: amt, share: domainTotal > 0 ? amt / domainTotal : 0 };
        }).sort((a, b) => b.amount - a.amount);
      // 'poc' was excluded above because owner_race is never literally "poc" in
      // the raw contract records -- but RACE_GROUPS (and the Focal/Reference
      // selectors built from it) list "People of Color" as a selectable option
      // on every view, including this one. Without this aggregate, picking it
      // here made refRaceData/focalRaceData below silently resolve to
      // undefined -- every cell in the Contracting Equity table rendered "—"
      // with no explanation, while the caption still confidently stated a
      // disparity ratio formula. Aggregate it the same "all non-white" way the
      // MBE stat tile and contractingTrend's mbe field already define it
      // elsewhere on this page, so selecting it here returns a real number
      // instead of a silent blank.
      const pocAmount = domainContracts
        .filter(c => c.owner_race !== 'white')
        .reduce((s, c) => s + c.amount_usd, 0);
      raceBreakdown.push({
        race: 'poc', label: RACE_GROUPS.find(r => r.value === 'poc')!.label,
        amount: pocAmount, share: domainTotal > 0 ? pocAmount / domainTotal : 0,
      });
      // Equity gap: focal race share ÷ reference race share (dynamic per selector).
      // Kept in the same focal÷reference orientation as the spending-equity Rate
      // Ratio above (rr = focalPc / refPc) so classifyRR's thresholds mean the
      // same thing here as everywhere else: < 1.0 = focal group underrepresented
      // in contract dollars relative to the reference group. Previously this was
      // reference ÷ focal — the opposite orientation — which silently inverted
      // every badge: a focal group with MORE contract share than the reference
      // group showed as "SEVERE DEFICIT" (red) instead of a favorable disparity.
      const refRaceData = raceBreakdown.find(r => r.race === referenceRace);
      const focalRaceData = raceBreakdown.find(r => r.race === focalRace);
      const disparity = refRaceData && focalRaceData
        ? (() => { const r = safeRateRatio({ value: focalRaceData.share, unit: 'proportion' }, { value: refRaceData.share, unit: 'proportion' }); return r == null ? null : r; })()
        : null;
      return { ...domainDef, domainTotal, raceBreakdown, refRaceData, focalRaceData, disparity };
      // Drop domains with no actual contract records for latestYear (e.g. a year
      // range entirely before contracting data's FY2015 start) instead of
      // keeping a $0/0.0%/0.0%/"--" row for every domain -- the sibling
      // contractingByDomain/contractingByRace derivations below already exclude
      // no-data domains/races this same way (via .has() on a totals Map built
      // only from real records), which is what makes their "No data for
      // selected filters." empty state fire correctly; this derivation instead
      // unconditionally mapped every selected domain to a row regardless of
      // whether any record existed, so its own identical "No data..." guard
      // (contractingEquity.length === 0) could only ever fire when zero domains
      // were selected, never when the data was genuinely empty for the year.
    }).filter(d => d.domainTotal > 0);
  }, [contracting, yearMax, selectedDomains, focalRace, referenceRace]);

  // ── Derived: contracting trend by year ───────────────────────────────────────
  const contractingTrend = useMemo(() => {
    if (!contracting) return [];
    const byYear = new Map<number, { total: number; mbe: number }>();
    for (const c of contracting.contracts) {
      if (c.fiscal_year < yearMin || c.fiscal_year > yearMax) continue;
      if (!selectedDomains.includes(c.domain)) continue;
      const ex = byYear.get(c.fiscal_year) ?? { total: 0, mbe: 0 };
      ex.total += c.amount_usd;
      if (c.owner_race !== 'white') ex.mbe += c.amount_usd;
      byYear.set(c.fiscal_year, ex);
    }
    return [...byYear.entries()].sort((a, b) => a[0] - b[0]).map(([year, { total, mbe }]) => ({
      year, total, mbe, mbeShare: total > 0 ? +((mbe / total) * 100).toFixed(1) : 0,
    }));
  }, [contracting, yearMin, yearMax, selectedDomains]);

  // ── Derived: equity rate ratio trend over all years ─────────────────────────
  // 2026-12-18: equity_estimates only covers the years the underlying state data actually has
  // (currently 2015-2024) -- iterating ALL_YEARS (2008-2025) instead padded the chart with 7
  // years of empty x-axis on either side. Only offer/plot years the data covers.
  const equityDataYears = useMemo(() => {
    if (!stateData) return [];
    return [...new Set(stateData.equity_estimates.map(e => e.fiscal_year))].sort((a, b) => a - b);
  }, [stateData]);

  const equityTrendByYear = useMemo<Record<string, number | string>[]>(() => {
    if (!stateData || focalRace === referenceRace) return [];
    return equityDataYears.filter(y => y >= yearMin && y <= yearMax).map(year => {
      const row: Record<string, number | string> = { year };
      for (const domainDef of DOMAINS.filter(d => selectedDomains.includes(d.value))) {
        const focalEst = stateData.equity_estimates.find(
          e => e.race === focalRace && e.domain === domainDef.value && e.fiscal_year === year
        );
        const refEst = stateData.equity_estimates.find(
          e => e.race === referenceRace && e.domain === domainDef.value && e.fiscal_year === year
        );
        const trendRatio = guardedRatio(publishedPerCapita(focalEst), publishedPerCapita(refEst), 'usd', 3);
        if (trendRatio != null) row[domainDef.value] = trendRatio;
      }
      return row;
    });
  }, [stateData, equityDataYears, focalRace, referenceRace, selectedDomains, yearMin, yearMax]);

  // ── Derived: summary stat tiles ──────────────────────────────────────────────
  const stats = useMemo(() => {
    const fedTotal = federalFiltered.filter(r => r.geo_type === 'state').reduce((s, r) => s + r.amount_usd, 0);
    const topDomain = domainTotals[0]?.label ?? '—';
    // Per-capita, not raw totals — a raw-total minimum just finds whichever
    // county has the fewest residents (e.g. McPherson, population 457), not the
    // county that's actually least-served per resident. perCapitaByFips already
    // divides by population for exactly this reason; reuse it instead of
    // re-deriving a second, population-blind minimum from spendingByFips.
    const lowestCounty = (() => {
      if (!perCapitaByFips.size) return '—';
      let minFips = '', minAmt = Infinity;
      for (const [fips, amt] of perCapitaByFips) {
        if (amt < minAmt) { minAmt = amt; minFips = fips; }
      }
      const rec = federal?.find(r => r.geo_fips === minFips && r.geo_type === 'county');
      return rec?.geo_name ?? minFips;
    })();
    return { fedTotal, topDomain, lowestCounty };
  }, [federalFiltered, domainTotals, perCapitaByFips, federal]);

  // ── Render guards ────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="budget-loading" aria-busy="true" aria-label="Loading budget data" style={{ padding: '1.5rem' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Header skeleton */}
          <div style={{ height: 28, background: '#e5e7eb', borderRadius: 6, width: '40%', animation: 'pulse 1.5s ease-in-out infinite' }} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
            {[1, 2, 3, 4].map(i => (
              <div key={i} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8, padding: '1rem' }}>
                <div style={{ height: 12, background: '#e5e7eb', borderRadius: 4, width: '60%', marginBottom: 8, animation: 'pulse 1.5s ease-in-out infinite' }} />
                <div style={{ height: 28, background: '#e5e7eb', borderRadius: 4, width: '40%', animation: 'pulse 1.5s ease-in-out infinite' }} />
              </div>
            ))}
          </div>
          {/* Chart skeleton */}
          <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8, padding: '1rem', height: 220, display: 'flex', alignItems: 'flex-end', gap: 8 }}>
            {[80, 50, 90, 60, 100, 70, 85, 45, 95].map((h, i) => (
              <div key={i} style={{ flex: 1, background: '#e5e7eb', borderRadius: '4px 4px 0 0', height: `${h}%`, animation: 'pulse 1.5s ease-in-out infinite' }} />
            ))}
          </div>
          <style>{`@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }`}</style>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div style={{ padding: '2rem', color: '#c0392b' }}>
        Failed to load budget data. {error}
      </div>
    );
  }

  const focalLabel    = RACE_GROUPS.find(r => r.value === focalRace)?.label    ?? focalRace;
  const referenceLabel = RACE_GROUPS.find(r => r.value === referenceRace)?.label ?? referenceRace;

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <div className="budget-page" style={{ maxWidth: 'var(--max-w-content)', margin: '0 auto', padding: '1.5rem 1rem' }}>
      {/* Two side-by-side `1fr 1fr` panels below (Top 10/Bottom 10 county tables,
          and the contracting race-list + trend-chart pair) don't fit two full-width
          panels in a 375px mobile viewport -- the second panel either gets pushed
          off-screen (no overflow container catches it, so the whole PAGE grows
          wider than the viewport) or gets compressed to a near-zero-width column,
          breaking its chart. Stacking to one column below 640px fixes both without
          touching the desktop layout. */}
      <style>{`@media (max-width: 640px) { .budget-stack-mobile { grid-template-columns: 1fr !important; } }
.budget-scroll-hint { display: none; margin: 0 0 4px; font-size: 11px; color: #4b5563; }
@media (max-width: 760px) { .budget-scroll-hint { display: block; } }
.budget-scroll:focus-visible { outline: 2px solid #1a4971; outline-offset: 2px; }
@media (max-width: 760px) {
  .budget-controls button, .budget-controls select, .budget-controls input[type="range"] { min-height: 44px; }
  .budget-controls button { min-width: 44px; }
}`}</style>

      {/* ── Controls ── */}
      <section className="budget-controls" style={{ background: '#f8fafc', borderRadius: 10, padding: '1rem 1.25rem', marginBottom: '1.5rem', display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'flex-start' }}>

        {/* Year range */}
        <div style={{ minWidth: 200 }}>
          <span id="budget-year-range-label" style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4, color: '#374151' }}>Year Range: FY{yearMin}–FY{yearMax}</span>
          <div role="group" aria-labelledby="budget-year-range-label" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="range" min={MIN_YEAR} max={MAX_YEAR} value={yearMin}
              aria-label="First fiscal year" aria-valuetext={`FY${yearMin}`}
              onChange={e => setYearMin(Math.min(+e.target.value, yearMax))} style={{ width: 90 }} />
            <input type="range" min={MIN_YEAR} max={MAX_YEAR} value={yearMax}
              aria-label="Last fiscal year" aria-valuetext={`FY${yearMax}`}
              onChange={e => setYearMax(Math.max(+e.target.value, yearMin))} style={{ width: 90 }} />
          </div>
          {yearMax > STATE_DATA_MAX_YEAR && (
            <p style={{ fontSize: 10, color: '#9ca3af', margin: '4px 0 0' }}>
              Racial equity estimates and State Contracting data reflect FY{STATE_DATA_MAX_YEAR}; federal spending covers the full range shown.
            </p>
          )}
        </div>

        {/* Domain filter */}
        <div style={{ position: 'relative' }} onKeyDown={e => { if (e.key === 'Escape' && domainOpen) setDomainOpen(false); }}>
          <span style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4, color: '#374151' }}>Domains ({selectedDomains.length}/{DOMAINS.length})</span>
          <button onClick={() => setDomainOpen(o => !o)} aria-expanded={domainOpen} aria-label={`Filter domains, ${selectedDomains.length} of ${DOMAINS.length} selected`}
            style={{ padding: '4px 10px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 }}>
            {domainOpen ? <>Close <Icon icon={ChevronUp} /></> : <>Filter <Icon icon={ChevronDown} /></>}
          </button>
          {domainOpen && (
            <div style={{ position: 'absolute', top: '100%', left: 0, zIndex: 50, background: '#fff', border: '1px solid #d1d5db', borderRadius: 8, padding: '0.5rem', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', minWidth: 210 }}>
              <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                <button onClick={() => setSelectedDomains(DOMAINS.map(d => d.value))} style={{ fontSize: 11, cursor: 'pointer', border: 'none', background: '#e0f2fe', borderRadius: 4, padding: '2px 6px' }}>All</button>
                <button onClick={() => setSelectedDomains([])} style={{ fontSize: 11, cursor: 'pointer', border: 'none', background: '#fee2e2', borderRadius: 4, padding: '2px 6px' }}>None</button>
              </div>
              {DOMAINS.map(d => (
                <label key={d.value} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0', cursor: 'pointer', fontSize: 13 }}>
                  <input type="checkbox" checked={selectedDomains.includes(d.value)}
                    onChange={e => setSelectedDomains(prev => e.target.checked ? [...prev, d.value] : prev.filter(x => x !== d.value))} />
                  <span style={{ width: 10, height: 10, borderRadius: 2, background: DOMAIN_COLORS[d.value] ?? '#ccc', display: 'inline-block' }} />
                  {d.label}
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Geography level */}
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4, color: '#374151' }}>Geography</label>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['county', 'state'] as const).map(g => (
              <button key={g} onClick={() => setGeoLevel(g)}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid', cursor: 'pointer', fontSize: 13, fontWeight: geoLevel === g ? 700 : 400, background: geoLevel === g ? '#1a4971' : '#fff', color: geoLevel === g ? '#fff' : '#374151', borderColor: geoLevel === g ? '#1a4971' : '#d1d5db' }}>
                {g.charAt(0).toUpperCase() + g.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {/* Race equity overlay */}
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4, color: '#374151' }}>Race Equity Overlay</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {/* phones: each select is as wide as the column (max-width 100%) and the chosen group is also printed in full under it, because a closed
                select shows one line and the longest label ("Composite of groups of color (definition not published by the source)") does not fit 343 px */}
            <div className="budget-race-field">
              <label htmlFor="budget-focal-race" style={{ fontSize: 11, color: '#6b7280' }}>Focal</label>
              <select id="budget-focal-race" className="budget-race-select" aria-label="Focal group" value={focalRace} onChange={e => setFocalRace(e.target.value as RaceValue)}
                style={{ marginLeft: 4, padding: '3px 6px', fontSize: 12, border: '1px solid #d1d5db', borderRadius: 4 }}>
                {RACE_GROUPS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <span className="budget-race-full" aria-hidden="true">{RACE_GROUPS.find(r => r.value === focalRace)?.label}</span>
            </div>
            <div className="budget-race-field">
              <label htmlFor="budget-reference-race" style={{ fontSize: 11, color: '#6b7280' }}>Compared with</label>
              <select id="budget-reference-race" className="budget-race-select" aria-label="Compared with (reference group)" value={referenceRace} onChange={e => setReferenceRace(e.target.value as RaceValue)}
                style={{ marginLeft: 4, padding: '3px 6px', fontSize: 12, border: '1px solid #d1d5db', borderRadius: 4 }}>
                {RACE_GROUPS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <span className="budget-race-full" aria-hidden="true">{RACE_GROUPS.find(r => r.value === referenceRace)?.label}</span>
            </div>
          </div>
        </div>

        {/* View mode toggle */}
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4, color: '#374151' }}>View</label>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {([['spending', 'Spending'], ['contracting', 'State Contracting']] as const).map(([v, l]) => (
              <button key={v} onClick={() => setViewMode(v)}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid', cursor: 'pointer', fontSize: 13, fontWeight: viewMode === v ? 700 : 400, background: viewMode === v ? '#1a4971' : '#fff', color: viewMode === v ? '#fff' : '#374151', borderColor: viewMode === v ? '#1a4971' : '#d1d5db' }}>
                {l}
              </button>
            ))}
          </div>
        </div>
      </section>

      <p style={{ fontSize: 12, marginTop: '-0.75rem', marginBottom: '1.25rem' }}>
        <a href="/help#glossary">Glossary &amp; methodology →</a>
      </p>

      {/* ── Stat Tiles (federal spending). The State Contracting view has its own tiles and leads with them. ── */}
      {viewMode === 'spending' && (
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
        {[
          { label: 'Total Federal (filtered)', value: fmt(stats.fedTotal), sub: `FY${yearMin}–FY${yearMax}` },
          { label: 'Top Domain', value: stats.topDomain, sub: 'by spending' },
          { label: 'Least-Served County (estimate)', value: stats.lowestCounty, sub: 'lowest per-capita allocated federal spending (allocated estimate, not a source total)', glossaryKey: 'least-served-county' as const },
        ].map(tile => (
          <div key={tile.label} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1rem 1.25rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
            <div style={{ fontSize: 12, color: '#6b7280', fontWeight: 600, marginBottom: 4 }}>
              {tile.glossaryKey ? <GlossaryTerm glossaryKey={tile.glossaryKey}>{tile.label}</GlossaryTerm> : tile.label}
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#1a4971', letterSpacing: '-0.5px' }}>{tile.value}</div>
            <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{tile.sub}</div>
          </div>
        ))}
      </section>
      )}

      {viewMode === 'spending' ? (
        <>
          {/* ── Domain Spending Bar Chart ── */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: '1rem', color: '#111827' }}>Domain Spending Breakdown</h2>
            {domainTotals.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: 14 }}>No data for selected filters.</p>
            ) : (
              <ResponsiveContainer width="100%" height={Math.max(240, domainTotals.length * 36)}>
                <BarChart layout="vertical" data={domainTotals} margin={{ left: 160, right: 20, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tickFormatter={fmt} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" tick={{ fontSize: 12 }} width={150} />
                  <Tooltip formatter={(v: number) => fmt(v)} />
                  <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
                    {domainTotals.map(entry => (
                      <Cell key={entry.domain} fill={DOMAIN_COLORS[entry.domain] ?? '#94a3b8'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </section>

          {/* ── Domain Spending Impact Scorecard ── */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Domains by Racial Disparity in Per-Capita Spending</h2>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '1rem' }}>
              Ranked by equity gap (highest ÷ lowest per-capita spending across all 9 racial groups, FY{Math.min(yearMax, STATE_DATA_MAX_YEAR)}) —
              the domain with the widest racial disparity in per-capita allocation ranks #1, regardless of total budget size, shown separately alongside it.
            </p>
            {domainImpactScores.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: 14 }}>No data for selected filters.</p>
            ) : (
              // Fixed-px columns (150+90+60+150=450px) don't fit a 375px mobile
              // viewport, and unlike this file's other two tables this grid wasn't
              // wrapped in its own scrollable box -- so at mobile widths it forced
              // the ENTIRE PAGE wider than the screen, leaving RANK and MOST
              // UNDERSERVED invisible with no scroll affordance at all. Wrapping in
              // overflow-x: auto with an explicit minWidth (matching the header row
              // to the data rows so columns stay aligned) scopes the scroll to this
              // section only, the same pattern the All-Race Matrix and Spending
              // Equity tables already use correctly below.
              <ScrollRegion label="Domains ranked by equity gap">
                <div style={{ minWidth: 560 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr 90px 60px 150px', gap: '0 10px', borderBottom: '2px solid #e5e7eb', paddingBottom: 6, marginBottom: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#6b7280' }}>DOMAIN</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#6b7280' }}>TOTAL INVESTMENT</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', textAlign: 'right' as const }}>
                    <GlossaryTerm glossaryKey="equity-gap-ratio">EQUITY GAP</GlossaryTerm>
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', textAlign: 'right' as const }}>RANK</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#6b7280' }}>MOST UNDERSERVED / HIGHEST SYSTEM COST</span>
                </div>
                {domainImpactScores.map((row, i) => {
                  // the bar scale is the largest domain, not whichever domain happens to rank first by equity gap
                  const maxSpend = Math.max(1, ...domainImpactScores.map(d => d.totalSpending));
                  const barPct = maxSpend > 0 ? (row.totalSpending / maxSpend) * 100 : 0;
                  const gapCls = classifyRR(row.equityGapRatio, row.value);
                  return (
                    <div key={row.value} style={{ display: 'grid', gridTemplateColumns: '150px 1fr 90px 60px 150px', gap: '0 10px', alignItems: 'center', padding: '7px 0', borderBottom: '1px solid #f0f0f0' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, lineHeight: 1.3 }}>
                        <span style={{ width: 10, height: 10, borderRadius: 2, background: DOMAIN_COLORS[row.value] ?? '#ccc', flexShrink: 0, display: 'inline-block' }} />
                        {row.label}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 12, background: '#f0f4f8', borderRadius: 3, overflow: 'hidden' }}>
                          <div style={{ width: `${barPct}%`, height: '100%', background: DOMAIN_COLORS[row.value] ?? '#3b82f6', borderRadius: 3 }} />
                        </div>
                        <span style={{ fontSize: 12, color: '#374151', minWidth: 52, textAlign: 'right' as const }}>{fmt(row.totalSpending)}</span>
                      </div>
                      <div style={{ textAlign: 'right' as const }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: gapCls.color }}>{row.equityGapRatio.toFixed(2)}×</span>
                        <div style={{ fontSize: 10, color: '#9ca3af' }}>
                          <span style={{ background: gapCls.color + '22', color: gapCls.color, border: `1px solid ${gapCls.color}44`, borderRadius: 3, padding: '1px 4px', fontSize: 9, fontWeight: 700 }}>{gapCls.label}</span>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' as const, fontWeight: 800, fontSize: 15, color: i < 3 ? '#c0392b' : i < 6 ? '#e67e22' : '#374151' }}>#{i + 1}</div>
                      <div style={{ fontSize: 11, color: '#6b7280', lineHeight: 1.3 }}>
                        {row.highlight
                          ? row.highlight.kind === 'underserved'
                            ? <span title={`${formatUsd(row.highlight.perCapita, 2)}/capita`}>{row.highlight.label}</span>
                            // criminal justice: a higher per-capita figure is more system contact, so the lowest-cost
                            // group is not "underserved"; show who carries the highest system cost instead
                            : <span title={`${formatUsd(row.highlight.perCapita, 2)}/capita`}>Highest system cost: {row.highlight.label}</span>
                          : '—'}
                      </div>
                    </div>
                  );
                })}
                </div>
              </ScrollRegion>
            )}
            <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 10 }}>
              Equity gap = highest ÷ lowest per-capita spending across all 9 racial groups. Rank is by equity gap only; total investment is shown for context, not factored into rank.
              Criminal Justice RR &gt; 1 indicates over-representation in system costs, not higher benefit.
              Race groups follow the 2020 Decennial Census (table P2); the per-race amounts are modeled, and the relative per-race multiplier behind each estimate is an internally modeled approximation, not drawn from a specific published source — see Glossary &amp; methodology above.
            </p>
          </section>

          {/* ── Year-over-Year Trend ── */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: '1rem', color: '#111827' }}>Year-over-Year Trend</h2>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={trendData} margin={{ left: 10, right: 20, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="year" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={fmt} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => fmt(v)} />
                <Legend />
                {(source === 'federal' || source === 'combined') && (
                  <Line type="monotone" dataKey="federal" name="Federal" stroke="#1a4971" strokeWidth={2} dot={{ r: 3 }} />
                )}
                {(source === 'state' || source === 'combined') && (
                  <Line type="monotone" dataKey="state" name="State" stroke="#c0392b" strokeWidth={2} dot={{ r: 3 }} />
                )}
                {source === 'combined' && (
                  <Line type="monotone" dataKey="combined" name="Combined" stroke="#27ae60" strokeWidth={2} strokeDasharray="4 2" dot={{ r: 3 }} />
                )}
              </LineChart>
            </ResponsiveContainer>
          </section>

          {/* ── Per-Domain Trend Breakdown ── */}
          {(source === 'federal' || source === 'combined') && domainTrendData.length > 0 && (
            <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Per-Domain Federal Spending Trends</h2>
              <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
                Year-over-year federal spending broken out by domain, FY{yearMin}–FY{yearMax}. Each line represents one domain.
              </p>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={domainTrendData} margin={{ left: 10, right: 20, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={fmt} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v: number) => fmt(v)} />
                  <Legend iconType="line" wrapperStyle={{ fontSize: 11 }} />
                  {DOMAINS.filter(d => selectedDomains.includes(d.value)).map(d => (
                    <Line key={d.value} type="monotone" dataKey={d.value} name={d.label}
                      stroke={DOMAIN_COLORS[d.value] ?? '#94a3b8'} strokeWidth={1.5} dot={false} />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </section>
          )}

          {/* ── All-Race Per-Capita Matrix ── */}
          {allRaceMatrix.length > 0 && (
            <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>All-Race Per-Capita Spending Matrix</h2>
              <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
                Estimated state per-capita spending by domain and all 9 racial groups (FY{Math.min(yearMax, STATE_DATA_MAX_YEAR)}).
                Cell shading reflects relative per-capita within each domain row.
              </p>
              <ScrollRegion label="Per-capita spending by domain and racial group">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #e5e7eb', background: '#f9fafb' }}>
                      <th scope="col" style={{ textAlign: 'left', padding: '6px 10px', fontWeight: 700, fontSize: 12 }}>Domain</th>
                      {RACE_GROUPS.map(rg => (
                        <th key={rg.value} scope="col" style={{ textAlign: 'right', padding: '6px 8px', fontWeight: 700, fontSize: 10, whiteSpace: 'normal', overflowWrap: 'break-word', verticalAlign: 'bottom', minWidth: 84 }}>
                          {rg.label}
                        </th>
                      ))}
                      <th scope="col" style={{ textAlign: 'right', padding: '6px 8px', fontWeight: 700, fontSize: 10 }}>
                        <GlossaryTerm glossaryKey="equity-gap-ratio">Gap</GlossaryTerm>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {allRaceMatrix.map((row, ri) => (
                      <tr key={row.value} style={{ borderBottom: '1px solid #f0f0f0', background: ri % 2 === 0 ? '#fff' : '#fafafa' }}>
                        <td style={{ padding: '6px 10px', fontWeight: 600, fontSize: 12 }}>
                          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: DOMAIN_COLORS[row.value] ?? '#ccc', marginRight: 5 }} />
                          {row.label}
                        </td>
                        {row.raceData.map(rd => {
                          const intensity = rd.perCapita !== null && row.maxPc > 0 ? rd.perCapita / row.maxPc : 0;
                          const bg = `rgba(26,73,113,${(intensity * 0.6 + 0.05).toFixed(2)})`;
                          return (
                            <td key={rd.race} style={{ padding: '6px 8px', textAlign: 'right', background: bg, color: intensity > 0.5 ? '#fff' : '#374151', fontWeight: rd.perCapita !== null ? 500 : 400 }}>
                              {rd.perCapita !== null ? formatUsd(rd.perCapita) : '—'}
                            </td>
                          );
                        })}
                        <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                          {row.gapRatio !== null ? (() => {
                            const gapCls = classifyRR(row.gapRatio, row.value);
                            return (
                              <span style={{ background: gapCls.color + '22', color: gapCls.color, border: `1px solid ${gapCls.color}44`, borderRadius: 3, padding: '1px 5px', fontSize: 10, fontWeight: 700 }}>
                                {row.gapRatio.toFixed(2)}×
                              </span>
                            );
                          })() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 8 }}>
                Darker = higher per-capita allocation. Gap = max ÷ min per-capita across all 9 groups per domain.
                Race groups follow the 2020 Decennial Census (table P2). Per-race relative estimates are modeled, internally, not from a specific published source — see Glossary &amp; methodology. Criminal Justice reflects system costs, not benefit.
              </p>
            </section>
          )}

          {/* ── County Choropleth ── */}
          {source !== 'state' && (
            <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Federal Spending by County</h2>
              <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
                Total federal awards in selected domains, FY{yearMin}–FY{yearMax}. Darker = higher spending.
              </p>
              <BudgetChoropleth spendingByFips={spendingByFips} breakdownByFips={countyBreakdownByFips} legendTitle="Federal Spending" />
              <p style={{ fontSize: 11, color: federalIsSynthetic ? '#92400e' : '#9ca3af', marginTop: 6, fontWeight: federalIsSynthetic ? 600 : 400 }}>
                {federalIsSynthetic
                  ? 'Source: modeled estimate — the USASpending.gov API was unavailable when this data was last generated, so figures are illustrative, not actual award data.'
                  : 'Source: USASpending.gov.'} Per-capita county analysis available in Downloads.
              </p>
            </section>
          )}

          {/* ── Geographic Spending Impact ── */}
          {source !== 'state' && countyRankings.length > 0 && (
            <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Biggest Areas of Spending Impact — Per-Capita by County</h2>
              <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
                Federal spending per resident, FY{yearMin}–FY{yearMax}. Per-capita equalizes for population size, revealing true geographic resource distribution.
                Range: <strong>{fmt(countyRankings[countyRankings.length - 1]?.perCapita ?? 0)}</strong> (lowest) → <strong>{fmt(countyRankings[0]?.perCapita ?? 0)}</strong> (highest) per person.
              </p>
              <p role="note" data-budget-allocated-note style={{ fontSize: 12, color: '#92400e', fontWeight: 600, margin: '0 0 0.75rem' }}>
                Allocated estimates, not source totals: county dollars on this page are a proportional allocation of the national awards file and run about 1.0 to 2.4 times the amounts USAspending reports for the county
                (Douglas County FY2024: about $1.0 billion here against about $465 million at USAspending). The county ranking, the per-capita map and the least-served county are estimates built on that allocation.
                State-level totals are source totals.
              </p>
              <BudgetChoropleth spendingByFips={perCapitaByFips} colors={['#d1fae5', '#6ee7b7', '#10b981', '#065f46']} legendTitle="Per-Capita Spending" />
              <p style={{ fontSize: 11, color: federalIsSynthetic ? '#92400e' : '#9ca3af', margin: '6px 0 1rem', fontWeight: federalIsSynthetic ? 600 : 400 }}>
                Darker green = higher per-capita federal spending.{' '}
                {federalIsSynthetic
                  ? 'Source: modeled estimate (USASpending.gov unavailable at generation time) + 2020 Census.'
                  : 'Source: USASpending.gov + 2020 Census.'}
              </p>
              <div className="budget-stack-mobile" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div>
                  <h3 style={{ fontSize: 13, fontWeight: 700, color: '#065f46', marginBottom: 8 }}>Top 10 — Highest Per-Capita Federal Spending</h3>
                  <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid #e5e7eb', background: '#f0fdf4' }}>
                        <th scope="col" style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 600 }}>#</th>
                        <th scope="col" style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 600 }}>County</th>
                        <th scope="col" style={{ textAlign: 'right', padding: '5px 8px', fontWeight: 600 }}>$/Person</th>
                        <th scope="col" style={{ textAlign: 'right', padding: '5px 8px', fontWeight: 600 }}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {countyRankings.slice(0, 10).map((c, i) => (
                        <tr key={c.fips} style={{ borderBottom: '1px solid #f4f4f4' }}>
                          <td style={{ padding: '4px 8px', color: '#6b7280' }}>{i + 1}</td>
                          <td style={{ padding: '4px 8px', fontWeight: 500 }}>{c.name.replace(/ County.*/, '')}</td>
                          <td style={{ padding: '4px 8px', textAlign: 'right', fontWeight: 600, color: '#065f46' }}>{fmt(c.perCapita)}</td>
                          <td style={{ padding: '4px 8px', textAlign: 'right', color: '#6b7280' }}>{fmt(c.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h3 style={{ fontSize: 13, fontWeight: 700, color: '#c0392b', marginBottom: 8 }}>Bottom 10 — Lowest Per-Capita Federal Spending</h3>
                  <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid #e5e7eb', background: '#fff5f5' }}>
                        <th scope="col" style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 600 }}>#</th>
                        <th scope="col" style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 600 }}>County</th>
                        <th scope="col" style={{ textAlign: 'right', padding: '5px 8px', fontWeight: 600 }}>$/Person</th>
                        <th scope="col" style={{ textAlign: 'right', padding: '5px 8px', fontWeight: 600 }}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...countyRankings].reverse().slice(0, 10).map((c, i) => (
                        <tr key={c.fips} style={{ borderBottom: '1px solid #f4f4f4' }}>
                          <td style={{ padding: '4px 8px', color: '#6b7280' }}>{countyRankings.length - i}</td>
                          <td style={{ padding: '4px 8px', fontWeight: 500 }}>{c.name.replace(/ County.*/, '')}</td>
                          <td style={{ padding: '4px 8px', textAlign: 'right', fontWeight: 600, color: '#c0392b' }}>{fmt(c.perCapita)}</td>
                          <td style={{ padding: '4px 8px', textAlign: 'right', color: '#6b7280' }}>{fmt(c.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 10 }}>
                Per-capita = total federal awards ÷ 2020 Census county population. High per-capita in some rural counties may reflect federal
                agricultural and infrastructure programs rather than direct social equity investments.
              </p>
            </section>
          )}

          {/* B-4: Prominent equity estimates disclaimer */}
          <div role="note" style={{ background: '#fff8e1', border: '1px solid #f59e0b', borderRadius: 8, padding: '0.875rem 1.1rem', marginBottom: '1.25rem', display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
            <span style={{ fontSize: '1.1rem', flexShrink: 0, marginTop: 1, color: '#92400e' }}><Icon icon={TriangleAlert} size="1.1rem" label="Warning" /></span>
            <div>
              <strong style={{ color: '#92400e', fontSize: '0.875rem' }}>About equity estimates:</strong>
              <span style={{ fontSize: '0.85rem', color: '#78350f', marginLeft: '0.4rem' }}>
                These are a model, not direct program-by-race expenditure records — no Nebraska agency publishes
                budget dollars allocated by recipient race. What IS real: each domain&rsquo;s total FY2024 budget
                (Nebraska Legislature Biennial Budget / NASBO State Expenditure Report). Race groups follow the 2020
                Decennial Census (table P2), but the per-race amounts are modeled. What is modeled, not sourced to a specific report:
                the relative per-race, per-domain multiplier that turns one statewide average into 9 different
                figures, and (for years before FY2024) the year-over-year growth rate used to back-extrapolate the
                budget total. For real, Nebraska-specific measured disparity data — a different quantity (outcomes
                and system contact, not spending), but the closest genuine research to what this model is
                approximating — see the <a className="budget-prose-link" href="https://dhhs.ne.gov/Pages/HDHE-Reports.aspx" target="_blank" rel="noopener noreferrer">DHHS Office of Health Disparities and Health Equity&rsquo;s reports</a> for
                health and <a className="budget-prose-link" href="https://www.unomaha.edu/news/2020/11/img/full-report---racial-and-ethnic-disparity-in-nebraskas-criminal-justice-system.pdf" target="_blank" rel="noopener noreferrer">UNO&rsquo;s racial and ethnic disparity report on Nebraska&rsquo;s criminal justice system</a> for criminal justice.
                Criminal justice Rate Ratios &gt; 1.0 indicate <em>over-representation in system costs</em>, not higher benefit received.
                Figures should be interpreted as estimates with uncertainty; consult source agencies for official expenditure data.
              </span>
            </div>
          </div>

          {/* ── Spending Equity Table ── */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Spending Equity by Domain</h2>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
              Estimated state per-capita spending in FY{Math.min(yearMax, STATE_DATA_MAX_YEAR)}: <strong>{focalLabel}</strong> vs. <strong>{referenceLabel}</strong>.
              Rate Ratio (RR) = focal ÷ reference. For positive domains, RR &lt; 1.0 indicates under-investment.
            </p>
            <RaceBasisNote ids={BUDGET_RACE_BASIS_IDS} />
            {focalRace === referenceRace ? (
              <p style={{ color: '#6b7280', fontSize: 14 }}>Select different focal and reference races to compare.</p>
            ) : (
              <ScrollRegion label="Spending equity by domain, focal group compared with reference group">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #e5e7eb', background: '#f9fafb' }}>
                      <th scope="col" style={{ textAlign: 'left', padding: '8px 12px', fontWeight: 700 }}>Domain</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 12px', fontWeight: 700 }}>{focalLabel} ($/cap)</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 12px', fontWeight: 700 }}>{referenceLabel} ($/cap)</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 12px', fontWeight: 700 }}>
                        <GlossaryTerm glossaryKey="rr">Rate Ratio</GlossaryTerm>
                      </th>
                      <th scope="col" style={{ textAlign: 'center', padding: '8px 12px', fontWeight: 700 }}>Disparity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {equityRows.map((row, i) => {
                      const cls = row.rr !== null ? classifyRR(row.rr, row.value) : null;
                      return (
                        <tr key={row.value} style={{ borderBottom: '1px solid #f0f0f0', background: i % 2 === 0 ? '#fff' : '#fafafa' }}>
                          <td style={{ padding: '8px 12px', fontWeight: 600 }}>
                            <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: DOMAIN_COLORS[row.value] ?? '#ccc', marginRight: 6 }} />
                            {row.label}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                            {row.focalPc !== null ? formatUsd(row.focalPc, 2) : '—'}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                            {row.refPc !== null ? formatUsd(row.refPc, 2) : '—'}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700 }}>
                            {row.rr !== null ? row.rr.toFixed(2) : '—'}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                            {cls ? (
                              <span style={{ background: cls.color + '22', color: cls.color, border: `1px solid ${cls.color}44`, borderRadius: 4, padding: '2px 8px', fontSize: 11, fontWeight: 700 }}>
                                {cls.label}
                              </span>
                            ) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
          </section>

          {/* ── Equity Rate Ratio Trend (all years, all selected domains) ── */}
          {equityTrendByYear.length > 1 && focalRace !== referenceRace && (
            <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>
                Rate Ratio Trend: {focalLabel} vs. {referenceLabel}
              </h2>
              <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
                Year-over-year Rate Ratio (RR = {focalLabel} ÷ {referenceLabel} per-capita spending) across all selected domains, FY{yearMin}–FY{yearMax}.
                RR = 1.0 is equity parity. For investment domains, RR &lt; 1.0 indicates under-investment in the focal group.
                For Criminal Justice, RR &gt; 1.0 indicates over-representation in system costs.
              </p>
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={equityTrendByYear} margin={{ left: 10, right: 20, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={v => `${Number(v).toFixed(2)}×`} tick={{ fontSize: 10 }} domain={['auto', 'auto']} />
                  <Tooltip formatter={(v: number) => `${Number(v).toFixed(2)}×`} labelFormatter={l => `FY${l}`} />
                  <Legend iconType="line" wrapperStyle={{ fontSize: 11 }} />
                  <ReferenceLine y={1} stroke="#374151" strokeDasharray="4 2" label={{ value: 'Parity', position: 'insideRight', fontSize: 10, fill: '#374151' }} />
                  {DOMAINS.filter(d => selectedDomains.includes(d.value)).map(d => (
                    <Line key={d.value} type="monotone" dataKey={d.value} name={d.label}
                      stroke={DOMAIN_COLORS[d.value] ?? '#94a3b8'} strokeWidth={1.5} dot={{ r: 2 }} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 8 }}>
                Race groups follow the 2020 Decennial Census (table P2). Per-race estimates are modeled, internally, not from a specific published source — see Glossary &amp; methodology.
                Estimates for smaller racial groups carry higher uncertainty. Criminal Justice RR reflects system cost distribution, not benefit.
              </p>
            </section>
          )}
        </>
      ) : viewMode === 'contracting' ? (
        /* ── State Contracting View ── */
        <>
          {/* Contracting stat tiles */}
          {(() => {
            const ctgTotal = contractingTrend.reduce((s, r) => s + r.total, 0);
            const ctgMbe = contractingTrend.reduce((s, r) => s + r.mbe, 0);
            const mbeShare = ctgTotal > 0 ? (ctgMbe / ctgTotal * 100).toFixed(1) : '—';
            const topDomain = contractingByDomain[0]?.label ?? '—';
            const topMinorityRace = contractingByRace.filter(r => r.race !== 'white')[0]?.label ?? '—';
            // The contracting file's own metadata says it is illustrative, not real NDAS award records. The
            // label of each headline figure says so, so no tile can be read (or screenshotted) as real data.
            const ph = isPlaceholderData(contracting?.metadata);
            const tag = ph ? ' · illustrative' : '';
            return (
              <>
              {ph && (
                <div data-testid="contracting-placeholder-banner" role="note"
                  style={{ background: '#fffbeb', border: '1px solid #f59e0b', borderRadius: 8, padding: '0.75rem 1rem', marginBottom: '1rem', fontSize: 13, color: '#78350f', lineHeight: 1.45 }}>
                  <strong>Illustrative placeholder data — not actual contract awards.</strong>{' '}
                  No verified Nebraska Department of Administrative Services procurement data was available, so every contracting
                  figure on this view is a model-based estimate. Do not cite it as a record of real contracts.
                </div>
              )}
              <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                {[
                  { label: ph ? 'Total Contracts (illustrative)' : 'Total Contracts (filtered)', value: fmt(ctgTotal), sub: `FY${yearMin}–FY${yearMax}${ph ? ' · placeholder, not actual awards' : ''}` },
                  { label: ph ? 'MBE / Non-White Share (illustrative)' : 'MBE / Non-White Share', value: `${mbeShare}%`, sub: `of contract dollars${tag}`, glossaryKey: 'mbe' as const },
                  { label: 'Top Domain', value: topDomain, sub: `by contract value${tag}` },
                  { label: 'Top Minority Vendor Group', value: topMinorityRace, sub: `by contract dollars${tag}` },
                ].map(tile => (
                  <div key={tile.label} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1rem 1.25rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                    <div style={{ fontSize: 12, color: '#6b7280', fontWeight: 600, marginBottom: 4 }}>
                      {tile.glossaryKey ? <GlossaryTerm glossaryKey={tile.glossaryKey}>{tile.label}</GlossaryTerm> : tile.label}
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: '#1a4971', letterSpacing: '-0.5px' }}>{tile.value}</div>
                    <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{tile.sub}</div>
                  </div>
                ))}
              </section>
              </>
            );
          })()}

          {/* Contracting by Domain */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>State Contracts by Domain</h2>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>Total contract value awarded by state agencies, FY{yearMin}–FY{yearMax}.</p>
            {contractingByDomain.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: 14 }}>No data for selected filters.</p>
            ) : (
              <ResponsiveContainer width="100%" height={Math.max(240, contractingByDomain.length * 36)}>
                <BarChart layout="vertical" data={contractingByDomain} margin={{ left: 160, right: 20, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tickFormatter={fmt} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" tick={{ fontSize: 12 }} width={150} />
                  <Tooltip formatter={(v: number) => fmt(v)} />
                  <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
                    {contractingByDomain.map(entry => (
                      <Cell key={entry.domain} fill={DOMAIN_COLORS[entry.domain] ?? '#94a3b8'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </section>

          {/* Contracting by Vendor Race */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Contract Distribution by Vendor Ownership Race</h2>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
              State contract dollars by race/ethnicity of business owner. MBE = Minority Business Enterprise (all non-white). FY{yearMin}–FY{yearMax}.
            </p>
            {contractingByRace.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: 14 }}>No data for selected filters.</p>
            ) : (
              <div className="budget-stack-mobile" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', alignItems: 'start' }}>
                <div>
                  {contractingByRace.map((r) => (
                    <div key={r.race} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <div style={{ fontSize: 12, minWidth: 180, color: '#374151', fontWeight: r.race === 'white' ? 400 : 600 }}>{r.label}</div>
                      <div style={{ flex: 1, height: 14, background: '#f0f4f8', borderRadius: 3, overflow: 'hidden' }}>
                        <div style={{
                          width: `${r.share * 100}%`, height: '100%', borderRadius: 3,
                          background: r.race === 'white' ? '#94a3b8' : (RACE_GROUPS.find(g => g.value === r.race) ? '#1a4971' : '#3b82f6'),
                        }} />
                      </div>
                      <div style={{ fontSize: 12, minWidth: 44, textAlign: 'right', color: r.race === 'white' ? '#6b7280' : '#1a4971', fontWeight: r.race === 'white' ? 400 : 700 }}>
                        {(r.share * 100).toFixed(1)}%
                      </div>
                      <div style={{ fontSize: 11, minWidth: 60, textAlign: 'right', color: '#9ca3af' }}>{fmt(r.amount)}</div>
                    </div>
                  ))}
                </div>
                <div>
                  <h3 style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 10 }}>MBE vs. Non-MBE Over Time</h3>
                  <ResponsiveContainer width="100%" height={200}>
                    <LineChart data={contractingTrend} margin={{ left: 0, right: 10, top: 4, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                      <YAxis tickFormatter={v => `${Number(v).toFixed(1)}%`} tick={{ fontSize: 10 }} domain={[0, 'auto']} />
                      <Tooltip formatter={(v: number) => `${v}%`} />
                      <Line type="monotone" dataKey="mbeShare" name="MBE Share %" stroke="#1a4971" strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                  <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>MBE share = contract dollars to non-white-owned vendors as % of total.</p>
                </div>
              </div>
            )}
          </section>

          {/* Per-domain contracting equity */}
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#111827' }}>Contracting Equity by Domain</h2>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: '0.75rem' }}>
              Per-domain breakdown of contract dollars by vendor ownership race (FY{Math.min(yearMax, STATE_DATA_MAX_YEAR)}).
              Disparity ratio = {focalLabel} share ÷ {referenceLabel} share. Lower ratio = greater contracting gap for {focalLabel}.
            </p>
            <RaceBasisNote ids={BUDGET_RACE_BASIS_IDS} />
            {contractingEquity.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: 14 }}>No data for selected filters.</p>
            ) : (
              <ScrollRegion label="Contracting equity by domain, focal group compared with reference group">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #e5e7eb', background: '#f9fafb' }}>
                      <th scope="col" style={{ textAlign: 'left', padding: '8px 10px', fontWeight: 700 }}>Domain</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>Total</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>{referenceLabel} %</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>{focalLabel} contract $</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>Their %</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>
                        <GlossaryTerm glossaryKey="contracting-disparity">Disparity</GlossaryTerm>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {contractingEquity.map((row, i) => {
                      const cls = row.disparity !== null ? classifyRR(row.disparity) : null;
                      return (
                        <tr key={row.value} style={{ borderBottom: '1px solid #f0f0f0', background: i % 2 === 0 ? '#fff' : '#fafafa' }}>
                          <td style={{ padding: '7px 10px', fontWeight: 600 }}>
                            <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: DOMAIN_COLORS[row.value] ?? '#ccc', marginRight: 6 }} />
                            {row.label}
                          </td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', color: '#374151' }}>{fmt(row.domainTotal)}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', color: '#6b7280' }}>{row.refRaceData ? formatShare(row.refRaceData.share) : '—'}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600, color: '#1a4971' }}>{row.focalRaceData ? fmt(row.focalRaceData.amount) : '—'}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', color: '#1a4971' }}>
                            {row.focalRaceData ? formatShare(row.focalRaceData.share) : '—'}
                          </td>
                          <td style={{ padding: '7px 10px', textAlign: 'right' }}>
                            {cls ? (
                              <span style={{ background: cls.color + '22', color: cls.color, border: `1px solid ${cls.color}44`, borderRadius: 4, padding: '2px 7px', fontSize: 11, fontWeight: 700 }}>
                                {formatDisparity(row.disparity)} — {cls.label}
                              </span>
                            ) : formatDisparity(null)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
            <p style={{ fontSize: 11, color: '#92400e', fontWeight: 600, marginTop: 10 }}>
              Source: illustrative / model-based estimates — no verified Nebraska Department of Administrative Services
              source data was available when this dataset was generated. Treat these figures as placeholders, not
              actual contract award records, until real procurement data is sourced.
            </p>
            <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
              Vendor ownership race reflects self-reported MBE/WBE certification data in the real NDAS system this
              dataset models. Disparity = {focalLabel} share ÷ {referenceLabel} share, same focal÷reference orientation as the Rate Ratio above.
              Change Focal/Reference race selectors above to compare any two groups.
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
