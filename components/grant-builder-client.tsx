'use client';

import { useState, useCallback } from 'react';
import type { IndicatorRow } from '@/lib/types';
import type { GeoCrosswalkEntry } from '@/lib/data';
import { buildGrantDoc } from '@/lib/grant-doc';
import geoOptions from '@/public/data/analyze_geo_options.json';

// --- Exported ZCTA types (used by page.tsx server component) -----------------

export interface ZctaItem {
  code: string;
  name: string;
  score: number;
}

export type ZctaRacePair = Record<string, number | null>;

export interface ZctaStats {
  score: number;
  mhi: ZctaRacePair;
  poverty: ZctaRacePair;
  homeownership: ZctaRacePair;
  bachelors: ZctaRacePair;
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

export interface DomainSummaryItem {
  domain: string;
  indicator_count: number;
  avg_rate_ratio: number;
}

export interface HomeStats {
  total_indicators: number;
  domains: number;
  race_groups: number;
  geo_units: number;
  equity_gaps: EquityGapItem[];
  domain_summary: DomainSummaryItem[];
  headline_indicators: EquityGapItem[];
}

// --- Types -------------------------------------------------------------------

interface GrantBuilderClientProps {
  data?: IndicatorRow[];
  geoData?: GeoCrosswalkEntry[];
  zctas?: ZctaItem[];
  zctaStats?: Record<string, ZctaStats>;
  homeStats?: HomeStats;
}

interface OrgProfile {
  orgName: string;
  orgType: string;
  ein: string;
  address: string;
  mission: string;
}

interface ProjectDescription {
  grantTitle: string;
  amountRequested: string;
  needStatement: string;
  objectives: string;
  populationServed: string;
}

interface BudgetItem {
  category: string;
  amount: string;
  justification: string;
}

interface EquityDataIntegration {
  geography: string;
  selectedDomains: string[];
  generatedNarrative: string;
}

// --- Constants ---------------------------------------------------------------

const STEPS = [
  { number: 1, label: 'Organization Profile' },
  { number: 2, label: 'Project Description' },
  { number: 3, label: 'Budget Narrative' },
  { number: 4, label: 'Equity Data' },
  { number: 5, label: 'Review & Export' },
];

const ORG_TYPES = [
  'Nonprofit 501(c)(3)',
  'Nonprofit 501(c)(4)',
  'Government Agency',
  'Tribal Government',
  'Community Development Financial Institution (CDFI)',
  'University / Research Institution',
  'Healthcare System',
  'K–12 School District',
  'Other',
];

const BUDGET_CATEGORIES = [
  'Personnel & Fringe',
  'Contractual / Consultants',
  'Equipment',
  'Supplies & Materials',
  'Travel',
  'Indirect Costs',
  'Other Direct Costs',
];

const DOMAINS = [
  { key: 'economics', label: 'Economics & Employment' },
  { key: 'health', label: 'Health & Wellness' },
  { key: 'education', label: 'Education' },
  { key: 'housing', label: 'Housing & Infrastructure' },
  { key: 'social_justice', label: 'Social Justice' },
  { key: 'civic', label: 'Civic Engagement' },
  { key: 'demographics', label: 'Population & Demographics' },
  { key: 'criminal_justice', label: 'Criminal Justice' },
  { key: 'other', label: 'Other' },
  { key: 'zcta', label: 'ZIP Code Data' },
];

const CITATIONS = [
  'U.S. Census Bureau, American Community Survey 5-Year Estimates (2019–2023)',
  'Bureau of Labor Statistics, Current Employment Statistics',
  'U.S. Department of Housing and Urban Development (HUD)',
  'Centers for Disease Control and Prevention (CDC)',
  'Nebraska Equity Atlas, Nebraska Equity Indicators Database',
];

// --- Stat helpers for domain stats panel -------------------------------------

function formatStatValue(value: number, unit: string): string {
  if (unit === 'percent_0_100') return `${value.toFixed(1)}%`;
  if (unit === 'rate_per_100k') return `${Math.round(value).toLocaleString()} per 100,000`;
  if (unit === 'usd' || unit === 'usd_per_year') return `$${Math.round(value).toLocaleString()}`;
  if (unit === 'percent_of_AMI') return `${value.toFixed(1)}% of AMI`;
  return value.toFixed(1);
}

function interpretRatio(ratio: number): string {
  if (ratio > 2) return `Black Nebraskans face this at ${ratio.toFixed(1)}× the rate of white Nebraskans.`;
  if (ratio > 1.05) return `Black Nebraskans are ${((ratio - 1) * 100).toFixed(0)}% more likely to experience this than white Nebraskans.`;
  if (ratio < 0.95 && ratio > 0) return `Black Nebraskans have ${((1 - ratio) * 100).toFixed(0)}% less access to this compared to white Nebraskans.`;
  return 'Rates are approximately equal across groups.';
}

function copyStatFallback(text: string, showToast: (msg: string) => void): void {
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy'); // legacy fallback for browsers without Clipboard API
    document.body.removeChild(el);
    showToast('Statistic copied to clipboard!');
  } catch {
    showToast('Copy failed — please select and copy manually.');
  }
}

function copyStatToClipboard(text: string, showToast: (msg: string) => void): void {
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    navigator.clipboard.writeText(text).then(
      () => showToast('Statistic copied to clipboard!'),
      () => copyStatFallback(text, showToast),
    );
  } else {
    copyStatFallback(text, showToast);
  }
}

function getDomainLabel(key: string): string {
  const d = DOMAINS.find((x) => x.key === key);
  return d?.label ?? key;
}

function getDomainStats(homeStats: HomeStats, domains: string[]): EquityGapItem[] {
  if (!domains.length) return [];

  // equity_gaps: filter by domain, exclude mixed units and outlier ratios
  const fromGaps = homeStats.equity_gaps.filter(
    (g) =>
      domains.includes(g.domain) &&
      g.unit !== 'usd_and_count' &&
      g.unit !== 'usd_and_percent' &&
      g.rate_ratio > 0 &&
      g.rate_ratio < 100 &&
      g.black > 0 &&
      g.white > 0,
  );

  // headline_indicators: domain extracted from indicator_id prefix
  const fromHeadline = homeStats.headline_indicators.filter(
    (h) =>
      domains.some((d) => h.indicator_id.startsWith(d + '.')) &&
      h.unit !== 'usd_and_count' &&
      h.unit !== 'usd_and_percent' &&
      h.rate_ratio > 0 &&
      h.rate_ratio < 100 &&
      h.black > 0 &&
      h.white > 0,
  );

  const seen = new Set<string>();
  const merged: EquityGapItem[] = [];
  for (const item of [...fromGaps, ...fromHeadline]) {
    if (!seen.has(item.indicator_id)) {
      seen.add(item.indicator_id);
      merged.push(item);
    }
  }
  return merged.slice(0, 8);
}

// --- Domain stats panel component --------------------------------------------

function DomainStatsPanel({
  homeStats,
  selectedDomains,
  showToast,
}: {
  homeStats: HomeStats;
  selectedDomains: string[];
  showToast: (msg: string) => void;
}) {
  const stats = getDomainStats(homeStats, selectedDomains);

  const domainSummaries = selectedDomains
    .map((d) => homeStats.domain_summary.find((s) => s.domain === d))
    .filter(Boolean) as DomainSummaryItem[];

  const panelTitle =
    selectedDomains.length === 1
      ? `Nebraska Equity Statistics — ${getDomainLabel(selectedDomains[0])}`
      : 'Nebraska Equity Statistics — Selected Domains';

  return (
    <div
      style={{
        marginTop: '1.5rem',
        border: '1px solid #b1b4b6',
        borderRadius: '4px',
        overflow: 'hidden',
      }}
    >
      {/* Panel header */}
      <div
        style={{
          background: '#f0f4f9',
          padding: '0.75rem 1rem',
          borderBottom: '1px solid #b1b4b6',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '1rem',
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: '0.9375rem', color: '#1b1b1b' }}>{panelTitle}</h3>
          <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: '#565c65' }}>
            Click &ldquo;Copy stat&rdquo; for a citation-ready statistic. Source: Nebraska Equity Atlas · neequityatlas.com
          </p>
        </div>
        <div style={{ fontSize: '0.75rem', color: '#71767a', textAlign: 'right', flexShrink: 0 }}>
          <div>
            {homeStats.total_indicators.toLocaleString()} total indicators
          </div>
          <div>{homeStats.geo_units.toLocaleString()} geographic units</div>
        </div>
      </div>

      {/* Stat rows */}
      {stats.length === 0 ? (
        <div style={{ padding: '1rem', color: '#565c65', fontSize: '0.875rem' }}>
          Detailed indicator data not available for the selected domain(s) in the summary file.
          Click <strong>Generate Equity Narrative</strong> below to pull full indicator data.
        </div>
      ) : (
        <div>
          {stats.map((stat) => {
            const blackFmt = formatStatValue(stat.black, stat.unit);
            const whiteFmt = formatStatValue(stat.white, stat.unit);
            const ratioFmt =
              stat.rate_ratio >= 1
                ? `${stat.rate_ratio.toFixed(2)}×`
                : `${(stat.rate_ratio * 100).toFixed(0)}% of white`;
            const vintage = stat.vintage ?? 'ACS 2019–2023 5-year';
            const citationText =
              `${stat.label}: Black Nebraskans ${blackFmt} vs. white Nebraskans ${whiteFmt}` +
              ` (rate ratio: ${ratioFmt}). Source: Nebraska Equity Atlas, ${vintage}. neequityatlas.com`;

            return (
              <div
                key={stat.indicator_id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr auto',
                  gap: '0.75rem',
                  padding: '0.75rem 1rem',
                  borderBottom: '1px solid #f0f0f0',
                  alignItems: 'start',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.875rem', marginBottom: '0.3rem', color: '#1b1b1b' }}>
                    {stat.label}
                  </div>
                  <div style={{ fontSize: '0.8125rem', color: '#3d4551', marginBottom: '0.25rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                    <span>
                      <strong style={{ color: '#005EA2' }}>Black:</strong> {blackFmt}
                    </span>
                    <span>
                      <strong>White:</strong> {whiteFmt}
                    </span>
                    <span>
                      <strong>Ratio:</strong> {ratioFmt}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.8125rem', color: '#565c65', fontStyle: 'italic' }}>
                    {interpretRatio(stat.rate_ratio)}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#71767a', marginTop: '0.2rem' }}>
                    {vintage}
                  </div>
                </div>
                <button
                  type="button"
                  style={{
                    fontSize: '0.75rem',
                    whiteSpace: 'nowrap',
                    padding: '0.3rem 0.6rem',
                    border: '1px solid #005EA2',
                    borderRadius: '4px',
                    color: '#005EA2',
                    background: 'white',
                    cursor: 'pointer',
                    marginTop: '0.25rem',
                  }}
                  onClick={() => copyStatToClipboard(citationText, showToast)}
                  aria-label={`Copy statistic: ${stat.label}`}
                >
                  📋 Copy stat
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Domain coverage footer */}
      {domainSummaries.length > 0 && (
        <div
          style={{
            padding: '0.5rem 1rem',
            background: '#f9f9f9',
            borderTop: '1px solid #f0f0f0',
            fontSize: '0.75rem',
            color: '#71767a',
          }}
        >
          Coverage:{' '}
          {domainSummaries
            .map((d) => `${getDomainLabel(d.domain)}: ${d.indicator_count} indicators`)
            .join(' · ')}
        </div>
      )}
    </div>
  );
}

// --- Helper: build ZCTA-specific narrative from real indicator data -----------

function buildZctaNarrative(displayName: string, stats: ZctaStats): string {
  const scoreLabel =
    stats.score >= 70 ? 'critical' :
    stats.score >= 40 ? 'moderate' :
    stats.score > 0  ? 'low' : null;

  const dataLines: string[] = [];

  // Median household income
  if (stats.mhi.black !== null && stats.mhi.white !== null && stats.mhi.white > 0) {
    const blackMhi = Math.round(stats.mhi.black);
    const whiteMhi = Math.round(stats.mhi.white);
    const pctDiff = Math.round((whiteMhi - blackMhi) / whiteMhi * 100);
    if (pctDiff > 0) {
      dataLines.push(
        `Black residents in ${displayName} have a median household income of $${blackMhi.toLocaleString()}, compared to $${whiteMhi.toLocaleString()} for white residents — a ${pctDiff}% gap.`,
      );
    } else {
      dataLines.push(
        `Median household income: Black residents $${blackMhi.toLocaleString()} vs. white residents $${whiteMhi.toLocaleString()}.`,
      );
    }
  }

  // Poverty rate
  if (stats.poverty.black !== null && stats.poverty.white !== null && stats.poverty.white > 0) {
    const ratio = (stats.poverty.black / stats.poverty.white).toFixed(1);
    dataLines.push(
      `Black residents face a poverty rate of ${stats.poverty.black.toFixed(1)}%, compared to ${stats.poverty.white.toFixed(1)}% for white residents (${ratio}× higher).`,
    );
  }

  // Homeownership
  if (stats.homeownership.black !== null && stats.homeownership.white !== null) {
    const ppGap = (stats.homeownership.white - stats.homeownership.black).toFixed(1);
    dataLines.push(
      `The homeownership rate among Black residents is ${stats.homeownership.black.toFixed(1)}%, versus ${stats.homeownership.white.toFixed(1)}% for white residents — a ${ppGap} percentage-point gap.`,
    );
  }

  // Bachelor's degree
  if (stats.bachelors.black !== null && stats.bachelors.white !== null) {
    dataLines.push(
      `${stats.bachelors.black.toFixed(1)}% of Black residents hold a bachelor's degree or higher, compared to ${stats.bachelors.white.toFixed(1)}% of white residents.`,
    );
  }

  const scoreNote = stats.score > 0
    ? ` (Nebraska Equity Index Score: ${stats.score}/100)`
    : '';

  if (dataLines.length === 0) {
    // Tier-only fallback when no race-specific indicators are available
    const tierDesc =
      scoreLabel === 'critical' ? 'has a critical level of racial equity disparity' :
      scoreLabel === 'moderate' ? 'shows moderate racial equity disparities' :
      scoreLabel === 'low'      ? 'shows measurable racial equity disparities' :
      'may have racial equity disparities';
    return (
      `According to the Nebraska Equity Atlas, ${displayName} ${tierDesc}${scoreNote}. ` +
      `Black residents face disproportionate barriers compared to white residents across economic, housing, and social domains, ` +
      `as documented in ACS 2019–2023 5-year estimates. ` +
      `This project directly addresses these inequities through targeted, evidence-based interventions serving the impacted community.`
    );
  }

  return (
    `The following data from the Nebraska Equity Atlas (ACS 2019–2023 5-year estimates) documents ` +
    `the need for equity-focused investment in ${displayName}${scoreNote}:\n\n` +
    dataLines.join('\n\n') +
    `\n\nThese evidence-based disparities, sourced from publicly available federal datasets, ` +
    `demonstrate that targeted, equity-focused intervention is both justified and urgent. ` +
    `The proposed project will directly address these gaps through the activities outlined in the project description.`
  );
}

// --- Helper: build narrative from indicator data ------------------------------

function buildNarrative(
  geoName: string,
  domains: string[],
  rows: IndicatorRow[],
  stats?: ZctaStats,
): string {
  if (!geoName || domains.length === 0) return '';

  // ZCTA-specific path: use real per-ZIP indicator data
  if (stats) {
    return buildZctaNarrative(geoName, stats);
  }

  // State/county path: derive disparities from canonical_extended_allrace rows
  if (rows.length === 0) return '';

  const geoRows = rows.filter(
    (r) => r.geography_id.toLowerCase().includes(geoName.toLowerCase()) ||
           (r.geography_id === 'NE_STATE'),
  );

  const domainRows = geoRows.filter((r) => domains.includes(r.domain));

  // Find top disparities
  type Pair = { indicator_id: string; label?: string; black: number; white: number; ratio: number; domain: string };
  const pairs: Pair[] = [];

  const byIndicator = new Map<string, IndicatorRow[]>();
  for (const row of domainRows) {
    const list = byIndicator.get(row.indicator_id) ?? [];
    list.push(row);
    byIndicator.set(row.indicator_id, list);
  }

  for (const [indId, indRows] of byIndicator.entries()) {
    const black = indRows.find((r) => r.race_group === 'black');
    const white = indRows.find((r) => r.race_group === 'white');
    if (black?.value != null && white?.value != null && white.value > 0) {
      pairs.push({
        indicator_id: indId,
        label: black.label,
        black: black.value,
        white: white.value,
        ratio: black.value / white.value,
        domain: black.domain,
      });
    }
  }

  pairs.sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1));
  const top = pairs.slice(0, 5);

  if (top.length === 0) {
    return `Nebraska equity data indicates significant racial and ethnic disparities in ${geoName} across the selected domains (${domains.join(', ')}). Black residents face disproportionate barriers compared to white residents, as documented in ACS 2019–2023 5-year estimates. This project directly addresses these inequities by targeting the impacted population with evidence-based interventions.`;
  }

  const lines = top.map((p) => {
    const ratioStr = p.ratio.toFixed(2);
    const labelStr = p.label ?? p.indicator_id.replace(/_/g, ' ');
    if (p.ratio > 1) {
      return `Black residents in ${geoName} experience ${labelStr} at ${ratioStr}× the rate of white residents (Black: ${p.black.toLocaleString()}, White: ${p.white.toLocaleString()}).`;
    } else {
      return `Black residents in ${geoName} show ${labelStr} at ${(p.ratio * 100).toFixed(0)}% the level of white residents (Black: ${p.black.toLocaleString()}, White: ${p.white.toLocaleString()}).`;
    }
  });

  return (
    `The following equity data from Nebraska Equity Atlas (ACS 2019–2023) documents the need for this project in ${geoName}:\n\n` +
    lines.join('\n\n') +
    `\n\nThese disparities, sourced from publicly available federal datasets, demonstrate that targeted, equity-focused intervention is both justified and urgent. The proposed project will directly address these gaps through the activities outlined in the project description.`
  );
}

// --- Step components ----------------------------------------------------------

function StepIndicator({ currentStep }: { currentStep: number }) {
  return (
    <div aria-label="Grant application progress" style={{ marginBottom: '2rem' }}>
      <ol style={{ display: 'flex', gap: '0.25rem', listStyle: 'none', padding: 0, margin: '0 0 1rem' }}>
        {STEPS.map((step) => {
          const status =
            step.number < currentStep ? 'complete' :
            step.number === currentStep ? 'current' : 'incomplete';
          return (
            <li
              key={step.number}
              aria-current={status === 'current' ? 'step' : undefined}
              style={{ flex: 1, textAlign: 'center', fontSize: '0.75rem' }}
            >
              <span
                style={{
                  display: 'block',
                  height: '6px',
                  borderRadius: '3px',
                  background: status === 'complete' ? '#005EA2' : status === 'current' ? '#005EA2' : '#dfe1e2',
                  marginBottom: '0.4rem',
                  opacity: status === 'current' ? 1 : status === 'complete' ? 0.9 : 1,
                }}
              />
              <span style={{ color: status === 'incomplete' ? '#71767a' : '#1b1b1b', fontWeight: status === 'current' ? 700 : 400 }}>
                {step.number}. {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// --- Main component -----------------------------------------------------------

export default function GrantBuilderClient({ data = [], geoData = [], zctas = [], zctaStats = {}, homeStats }: GrantBuilderClientProps) {
  const [step, setStep] = useState(1);
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [org, setOrg] = useState<OrgProfile>({
    orgName: '',
    orgType: '',
    ein: '',
    address: '',
    mission: '',
  });

  const [project, setProject] = useState<ProjectDescription>({
    grantTitle: '',
    amountRequested: '',
    needStatement: '',
    objectives: '',
    populationServed: '',
  });

  const [budgetItems, setBudgetItems] = useState<BudgetItem[]>(
    BUDGET_CATEGORIES.map((cat) => ({ category: cat, amount: '', justification: '' })),
  );

  const [equityData, setEquityData] = useState<EquityDataIntegration>({
    geography: '',
    selectedDomains: [],
    generatedNarrative: '',
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const generateNarrative = useCallback(() => {
    // Use ZCTA-specific stats when a ZIP is selected and stats are available
    const isZcta = Boolean(equityData.geography && zctaStats[equityData.geography] !== undefined);
    const stats = isZcta ? zctaStats[equityData.geography] : undefined;
    const displayName = isZcta ? `ZIP ${equityData.geography}` : equityData.geography;
    const narrative = buildNarrative(displayName, equityData.selectedDomains, data, stats);
    setEquityData((prev) => ({ ...prev, generatedNarrative: narrative }));
    if (narrative) showToast('Equity narrative generated from Nebraska data.');
    else showToast('No matching data found — try a different geography or domain.');
  }, [equityData.geography, equityData.selectedDomains, data, zctaStats]);

  const totalBudget = budgetItems
    .reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);

  const fullNarrative = [
    project.needStatement,
    equityData.generatedNarrative ? '\n\n--- Equity Data Summary ---\n' + equityData.generatedNarrative : '',
    project.objectives ? '\n\n--- Project Objectives ---\n' + project.objectives : '',
    project.populationServed ? '\n\n--- Population Served ---\n' + project.populationServed : '',
  ].filter(Boolean).join('');

  async function handleExport() {
    setExporting(true);
    try {
      const citations = '\n\n--- Data Sources & Citations ---\n' + CITATIONS.map((c, i) => `${i + 1}. ${c}`).join('\n');
      const blob = await buildGrantDoc({
        title: project.grantTitle || 'Grant Needs Statement',
        organization: org.orgName,
        amount: totalBudget || parseFloat(project.amountRequested) || 0,
        narrative: fullNarrative + citations,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(project.grantTitle || 'grant-application').replace(/\s+/g, '-').toLowerCase()}.docx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloading grant-narrative.docx…');
    } catch (err) {
      showToast('Export failed. Please try again.');
      console.error(err);
    } finally {
      setExporting(false);
    }
  }

  // -- Render ---------------------------------------------------------------

  return (
    <div className="container" style={{ maxWidth: '800px', margin: '0 auto', padding: '2rem 1rem' }}>
      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            marginBottom: '1rem',
            position: 'sticky',
            top: '1rem',
            zIndex: 10,
            background: '#ecf3ec',
            border: '1px solid var(--g-success)',
            borderLeft: '4px solid var(--g-success)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.75rem 1rem',
            color: 'var(--g-ink)',
          }}
        >
          <p style={{ margin: 0 }}>{toast}</p>
        </div>
      )}

      <StepIndicator currentStep={step} />

      {/* -- STEP 1: Organization Profile ------------------------------------ */}
      {step === 1 && (
        <section aria-labelledby="step1-heading">
          <h2 id="step1-heading" style={{ color: '#005EA2', marginTop: 0 }}>
            Step 1: Organization Profile
          </h2>
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="org-name">
                Organization Name <span aria-hidden="true" style={{ color: '#e52207' }}>*</span>
              </label>
              <input
                id="org-name"
                type="text"
                required
                aria-required="true"
                value={org.orgName}
                onChange={(e) => setOrg({ ...org, orgName: e.target.value })}
                placeholder="e.g. PPRP Innovations LLC"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="org-type">
                Organization Type <span aria-hidden="true" style={{ color: '#e52207' }}>*</span>
              </label>
              <select
                id="org-type"
                required
                aria-required="true"
                value={org.orgType}
                onChange={(e) => setOrg({ ...org, orgType: e.target.value })}
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
              >
                <option value="">— Select type —</option>
                {ORG_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="org-ein">
                EIN (Employer Identification Number)
              </label>
              <span style={{ display: 'block', fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: '0.5rem' }} id="ein-hint">Format: XX-XXXXXXX</span>
              <input
                id="org-ein"
                type="text"
                pattern="\d{2}-\d{7}"
                aria-describedby="ein-hint"
                value={org.ein}
                onChange={(e) => setOrg({ ...org, ein: e.target.value })}
                placeholder="XX-XXXXXXX"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '240px', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="org-address">
                Organization Address
              </label>
              <input
                id="org-address"
                type="text"
                value={org.address}
                onChange={(e) => setOrg({ ...org, address: e.target.value })}
                placeholder="Street, City, State, ZIP"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="org-mission">
                Organizational Mission Statement
              </label>
              <textarea
                id="org-mission"
                rows={3}
                value={org.mission}
                onChange={(e) => setOrg({ ...org, mission: e.target.value })}
                placeholder="Briefly describe your organization's mission and primary work."
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box', resize: 'vertical' }}
              />
            </div>
          </fieldset>
        </section>
      )}

      {/* -- STEP 2: Project Description ------------------------------------- */}
      {step === 2 && (
        <section aria-labelledby="step2-heading">
          <h2 id="step2-heading" style={{ color: '#005EA2', marginTop: 0 }}>
            Step 2: Project Description
          </h2>
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="grant-title">
                Grant / Project Title <span aria-hidden="true" style={{ color: '#e52207' }}>*</span>
              </label>
              <input
                id="grant-title"
                type="text"
                required
                aria-required="true"
                value={project.grantTitle}
                onChange={(e) => setProject({ ...project, grantTitle: e.target.value })}
                placeholder="e.g. Black Homeownership Equity Initiative"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="amount-requested">
                Amount Requested ($)
              </label>
              <input
                id="amount-requested"
                type="text"
                inputMode="numeric"
                value={project.amountRequested}
                onChange={(e) => setProject({ ...project, amountRequested: e.target.value })}
                placeholder="e.g. 250000"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '240px', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="need-statement">
                Statement of Need <span aria-hidden="true" style={{ color: '#e52207' }}>*</span>
              </label>
              <span style={{ display: 'block', fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: '0.5rem' }} id="need-hint">
                Describe the problem this project addresses. You can auto-populate equity data in Step 4.
              </span>
              <textarea
                id="need-statement"
                rows={5}
                aria-describedby="need-hint"
                value={project.needStatement}
                onChange={(e) => setProject({ ...project, needStatement: e.target.value })}
                placeholder="Describe the community need, using data to quantify the problem."
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box', resize: 'vertical' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="objectives">
                Project Objectives
              </label>
              <textarea
                id="objectives"
                rows={4}
                value={project.objectives}
                onChange={(e) => setProject({ ...project, objectives: e.target.value })}
                placeholder="List measurable objectives, e.g. &#10;1. Increase homeownership by 5pp in target census tracts&#10;2. Provide financial literacy training to 200 households"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box', resize: 'vertical' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="population-served">
                Population Served
              </label>
              <input
                id="population-served"
                type="text"
                value={project.populationServed}
                onChange={(e) => setProject({ ...project, populationServed: e.target.value })}
                placeholder="e.g. Black homebuyers in Douglas County, NE"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
              />
            </div>
          </fieldset>
        </section>
      )}

      {/* -- STEP 3: Budget Narrative ---------------------------------------- */}
      {step === 3 && (
        <section aria-labelledby="step3-heading">
          <h2 id="step3-heading" style={{ color: '#005EA2', marginTop: 0 }}>
            Step 3: Budget Narrative
          </h2>
          <p style={{ color: '#3d4551', marginBottom: '1.5rem' }}>
            Enter amounts and justifications for each budget category. Leave blank to omit from
            the export.
          </p>
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}
            role="list"
            aria-label="Budget categories"
          >
            {budgetItems.map((item, idx) => (
              <div
                key={item.category}
                role="listitem"
                style={{
                  background: '#fff',
                  border: '1px solid #dfe1e2',
                  borderRadius: '4px',
                  padding: '1rem',
                }}
              >
                <h3 style={{ margin: '0 0 0.75rem', fontSize: '1rem', color: '#1b1b1b' }}>
                  {item.category}
                </h3>
                <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: '1rem', alignItems: 'start' }}>
                  <div style={{ margin: 0 }}>
                    <label
                      htmlFor={`budget-amount-${idx}`}
                      style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.875rem', color: 'var(--g-ink)' }}
                    >
                      Amount ($)
                    </label>
                    <input
                      id={`budget-amount-${idx}`}
                      type="text"
                      inputMode="numeric"
                      value={item.amount}
                      onChange={(e) => {
                        const updated = [...budgetItems];
                        updated[idx] = { ...updated[idx], amount: e.target.value };
                        setBudgetItems(updated);
                      }}
                      placeholder="0"
                      style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
                    />
                  </div>
                  <div style={{ margin: 0 }}>
                    <label
                      htmlFor={`budget-just-${idx}`}
                      style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.875rem', color: 'var(--g-ink)' }}
                    >
                      Justification
                    </label>
                    <input
                      id={`budget-just-${idx}`}
                      type="text"
                      value={item.justification}
                      onChange={(e) => {
                        const updated = [...budgetItems];
                        updated[idx] = { ...updated[idx], justification: e.target.value };
                        setBudgetItems(updated);
                      }}
                      placeholder="Brief explanation for this budget line"
                      style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {totalBudget > 0 && (
            <div
              style={{
                marginTop: '1.5rem',
                padding: '1rem 1.25rem',
                background: '#e8f5ff',
                borderRadius: '4px',
                border: '1px solid #b3d4f5',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span style={{ fontWeight: 600, color: '#1b1b1b' }}>Total Budget Request</span>
              <span style={{ fontWeight: 800, fontSize: '1.25rem', color: '#005EA2' }}>
                ${totalBudget.toLocaleString()}
              </span>
            </div>
          )}
        </section>
      )}

      {/* -- STEP 4: Equity Data Integration -------------------------------- */}
      {step === 4 && (
        <section aria-labelledby="step4-heading">
          <h2 id="step4-heading" style={{ color: '#005EA2', marginTop: 0 }}>
            Step 4: Equity Data Integration
          </h2>
          <p style={{ color: '#3d4551', maxWidth: '640px', marginBottom: '1.5rem' }}>
            Auto-populate your needs statement with real Nebraska equity data. Select a geography
            and the domains relevant to your project.
          </p>

          <div style={{ marginBottom: '1.25rem' }}>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }} htmlFor="equity-geo">
              Geography
            </label>
            <span style={{ display: 'block', fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: '0.5rem' }} id="equity-geo-hint">
              Select a geography, or leave blank for statewide data.
            </span>
            <select
              id="equity-geo"
              aria-describedby="equity-geo-hint"
              value={equityData.geography}
              onChange={(e) => setEquityData({ ...equityData, geography: e.target.value })}
              style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box' }}
            >
              <optgroup label="State">
                <option value="">Nebraska (Statewide)</option>
              </optgroup>
              <optgroup label="Counties">
                {(geoOptions as { counties: { name: string; fips: string }[] }).counties.map((c) => (
                  <option key={c.fips} value={c.name}>{c.name}</option>
                ))}
              </optgroup>
              {zctas.length > 0 && (
                <optgroup label="ZIP Codes">
                  {zctas.map((z) => (
                    <option key={z.code} value={z.code}>
                      {z.name}{z.score > 0 ? ` · Equity Score: ${z.score}` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <fieldset style={{ border: 'none', padding: 0, margin: 0, marginTop: '1rem' }}>
            <legend style={{ display: 'block', fontWeight: 600, marginBottom: '0.5rem', fontSize: '0.9375rem', color: 'var(--g-ink)' }}>
              Policy Domains
            </legend>
            <span style={{ display: 'block', fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: '0.75rem' }} id="domains-hint">
              Select all domains relevant to your project.
            </span>
            <div
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '0.5rem' }}
              aria-describedby="domains-hint"
            >
              {DOMAINS.map((d) => (
                <label key={d.key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9375rem', color: 'var(--g-ink)' }}>
                  <input
                    type="checkbox"
                    name="equity-domain"
                    value={d.key}
                    checked={equityData.selectedDomains.includes(d.key)}
                    onChange={(e) => {
                      const updated = e.target.checked
                        ? [...equityData.selectedDomains, d.key]
                        : equityData.selectedDomains.filter((x) => x !== d.key);
                      setEquityData({ ...equityData, selectedDomains: updated });
                    }}
                  />
                  <span>{d.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Stats panel — shows real Nebraska equity stats for selected domains */}
          {homeStats && equityData.selectedDomains.length > 0 && (
            <DomainStatsPanel
              homeStats={homeStats}
              selectedDomains={equityData.selectedDomains}
              showToast={showToast}
            />
          )}

          <div style={{ marginTop: '1.5rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={generateNarrative}
              disabled={equityData.selectedDomains.length === 0}
              style={{ background: 'var(--g-primary)', color: 'white', border: 'none', borderRadius: 'var(--radius-sm)', padding: '0.625rem 1.25rem', fontSize: '1rem', cursor: equityData.selectedDomains.length === 0 ? 'not-allowed' : 'pointer', fontWeight: 600, opacity: equityData.selectedDomains.length === 0 ? 0.6 : 1 }}
            >
              Generate Equity Narrative
            </button>
            {equityData.generatedNarrative && (
              <button
                type="button"
                onClick={() => {
                  setProject((prev) => ({
                    ...prev,
                    needStatement: prev.needStatement
                      ? prev.needStatement + '\n\n' + equityData.generatedNarrative
                      : equityData.generatedNarrative,
                  }));
                  showToast('Equity narrative copied to Step 2 — Statement of Need.');
                }}
                style={{ background: 'transparent', color: 'var(--g-primary)', border: '2px solid var(--g-primary)', borderRadius: 'var(--radius-sm)', padding: '0.5625rem 1.25rem', fontSize: '1rem', cursor: 'pointer', fontWeight: 600 }}
              >
                Copy to Narrative
              </button>
            )}
          </div>

          {equityData.generatedNarrative && (
            <div
              style={{
                marginTop: '1.5rem',
                background: '#fff',
                border: '2px solid #005EA2',
                borderRadius: '4px',
                padding: '1.25rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h3 style={{ margin: 0, fontSize: '1rem', color: '#005EA2' }}>
                  Generated Equity Narrative
                </h3>
                <span
                  style={{
                    fontSize: '0.75rem',
                    padding: '0.2rem 0.5rem',
                    background: '#e8f5ff',
                    borderRadius: '4px',
                    color: '#005EA2',
                    fontWeight: 600,
                  }}
                >
                  Auto-generated
                </span>
              </div>
              <textarea
                rows={8}
                value={equityData.generatedNarrative}
                onChange={(e) => setEquityData({ ...equityData, generatedNarrative: e.target.value })}
                aria-label="Generated equity narrative — editable"
                style={{ display: 'block', width: '100%', padding: '0.5rem 0.75rem', fontSize: '1rem', border: '1px solid var(--g-border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', color: 'var(--g-ink)', background: 'white', maxWidth: '100%', boxSizing: 'border-box', resize: 'vertical' }}
              />
              <p style={{ fontSize: '0.8125rem', color: '#565c65', marginTop: '0.5rem' }}>
                You can edit the generated narrative above before exporting.
              </p>
            </div>
          )}

          {/* Citations */}
          <div
            style={{
              marginTop: '1.5rem',
              padding: '1rem',
              background: '#f9f9f9',
              borderRadius: '4px',
              border: '1px solid #dfe1e2',
            }}
          >
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.9375rem' }}>Data Citations</h3>
            <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.8125rem', color: '#3d4551' }}>
              {CITATIONS.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* -- STEP 5: Review & Export ----------------------------------------- */}
      {step === 5 && (
        <section aria-labelledby="step5-heading">
          <h2 id="step5-heading" style={{ color: '#005EA2', marginTop: 0 }}>
            Step 5: Review &amp; Export
          </h2>
          <p style={{ color: '#3d4551', maxWidth: '640px', marginBottom: '1.5rem' }}>
            Review your grant application below. Click <strong>Download as DOCX</strong> to
            export a formatted Word document, or use your browser&apos;s Print to save as PDF.
          </p>

          {/* Summary cards */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
            <ReviewCard label="Organization">
              <p><strong>{org.orgName || '—'}</strong></p>
              {org.orgType && <p>{org.orgType}</p>}
              {org.ein && <p>EIN: {org.ein}</p>}
              {org.mission && <p style={{ fontStyle: 'italic', color: '#565c65' }}>{org.mission}</p>}
            </ReviewCard>

            <ReviewCard label="Project">
              <p><strong>{project.grantTitle || '—'}</strong></p>
              {totalBudget > 0
                ? <p>Budget: <strong>${totalBudget.toLocaleString()}</strong></p>
                : project.amountRequested
                  ? <p>Amount Requested: <strong>${parseFloat(project.amountRequested).toLocaleString()}</strong></p>
                  : null}
              {project.populationServed && <p>Population: {project.populationServed}</p>}
            </ReviewCard>

            <ReviewCard label="Needs Statement">
              <p style={{ whiteSpace: 'pre-wrap', color: '#3d4551' }}>
                {fullNarrative || '—'}
              </p>
            </ReviewCard>

            {totalBudget > 0 && (
              <ReviewCard label="Budget Summary">
                {budgetItems
                  .filter((b) => b.amount && parseFloat(b.amount) > 0)
                  .map((b) => (
                    <div key={b.category} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem', padding: '0.25rem 0', borderBottom: '1px solid #f0f0f0' }}>
                      <span>{b.category}</span>
                      <span>${parseFloat(b.amount).toLocaleString()}</span>
                    </div>
                  ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginTop: '0.5rem' }}>
                  <span>Total</span>
                  <span>${totalBudget.toLocaleString()}</span>
                </div>
              </ReviewCard>
            )}
          </div>

          {/* Export buttons */}
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || !project.grantTitle}
              aria-busy={exporting}
              style={{ background: 'var(--g-primary)', color: 'white', border: 'none', borderRadius: 'var(--radius-sm)', padding: '0.625rem 1.25rem', fontSize: '1rem', cursor: exporting || !project.grantTitle ? 'not-allowed' : 'pointer', fontWeight: 600, opacity: exporting || !project.grantTitle ? 0.6 : 1 }}
            >
              {exporting ? 'Generating…' : '⬇ Download as DOCX'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              style={{ background: 'transparent', color: 'var(--g-primary)', border: '2px solid var(--g-primary)', borderRadius: 'var(--radius-sm)', padding: '0.5625rem 1.25rem', fontSize: '1rem', cursor: 'pointer', fontWeight: 600 }}
            >
              🖨 Print / Save as PDF
            </button>
          </div>

          {!project.grantTitle && (
            <p style={{ marginTop: '0.75rem', fontSize: '0.875rem', color: '#e52207' }}>
              A project title (Step 2) is required before exporting.
            </p>
          )}
        </section>
      )}

      {/* -- Navigation ----------------------------------------------------- */}
      <div
        style={{
          marginTop: '2rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderTop: '1px solid #dfe1e2',
          paddingTop: '1.5rem',
        }}
      >
        {step > 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => s - 1)}
            style={{ background: 'transparent', color: 'var(--g-primary)', border: '2px solid var(--g-primary)', borderRadius: 'var(--radius-sm)', padding: '0.5625rem 1.25rem', fontSize: '1rem', cursor: 'pointer', fontWeight: 600 }}
          >
            ← Back
          </button>
        ) : (
          <span />
        )}

        {step < STEPS.length ? (
          <button
            type="button"
            onClick={() => setStep((s) => s + 1)}
            style={{ background: 'var(--g-primary)', color: 'white', border: 'none', borderRadius: 'var(--radius-sm)', padding: '0.625rem 1.25rem', fontSize: '1rem', cursor: 'pointer', fontWeight: 600 }}
          >
            Next →
          </button>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}

// --- Helper component ---------------------------------------------------------

function ReviewCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #dfe1e2',
        borderRadius: '4px',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          background: '#005EA2',
          color: '#fff',
          padding: '0.5rem 1rem',
          fontSize: '0.875rem',
          fontWeight: 700,
        }}
      >
        {label}
      </div>
      <div style={{ padding: '1rem' }}>{children}</div>
    </div>
  );
}
