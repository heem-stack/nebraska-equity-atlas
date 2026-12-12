'use client';

import { useState } from 'react';
import React from 'react';
import type { IndicatorRow } from '@/lib/types';
import type { GeoCrosswalkEntry } from '@/lib/data';
import { buildGrantDoc } from '@/lib/grant-doc';

// ============= Exported types (used by page.tsx server component) =============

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

// ============= Grant program configuration ====================================

const GRANT_PROGRAMS = [
  { key: 'hud', label: 'HUD CDBG / HOME (Housing)', agency: 'HUD', domain: 'economics', keyStat: 'housing cost burden', dbSource: 'CHAS LMI tables' },
  { key: 'cdc', label: 'CDC / HRSA (Health Equity)', agency: 'HHS', domain: 'health', keyStat: 'uninsured rate', dbSource: 'County Health Rankings' },
  { key: 'doj', label: 'DOJ / BJA (Justice)', agency: 'DOJ', domain: 'social_justice', keyStat: 'incarceration rate', dbSource: 'BJS / FBI CDE' },
  { key: 'doe', label: 'DOE Title I/II (Education)', agency: 'ED', domain: 'education', keyStat: 'graduation rate gap', dbSource: 'NDE / IPEDS' },
  { key: 'dol', label: 'DOL / WIOA (Workforce)', agency: 'DOL', domain: 'workforce', keyStat: 'unemployment gap', dbSource: 'BLS / ACS' },
] as const;

type ProgramKey = (typeof GRANT_PROGRAMS)[number]['key'];

const RACE_GROUPS = [
  'Nebraska State Average',
  'White',
  'Black/African American',
  'Hispanic/Latino',
  'Asian',
  'American Indian/Alaska Native',
  'Native Hawaiian/Pacific Islander',
  'Two or More Races',
] as const;

type RaceGroup = (typeof RACE_GROUPS)[number];

const PROGRAM_REF_TABLE = [
  { program: 'CDBG / HOME', agency: 'HUD', sections: 'LMI%, QCT, housing cost burden, displacement', db: 'cx__dl_chas_ne_*' },
  { program: 'Health Equity', agency: 'HHS (CDC/HRSA)', sections: 'Uninsured, infant mortality, SDOH', db: 'cx__dl_chr_2025_ne_*' },
  { program: 'DOJ / BJA Justice', agency: 'DOJ', sections: 'Incarceration, arrest disparities, recidivism', db: 'cx__dl_bjs_*' },
  { program: 'Title I / II Education', agency: 'ED', sections: 'Graduation rates, ACT scores, enrollment gaps', db: 'cx__dl_nde_*' },
  { program: 'WIOA Workforce', agency: 'DOL', sections: 'Unemployment gaps, wage disparities, occupation segregation', db: 'cx__dl_bls_*' },
];

// ============= getDomainStats (null-guarded — GB-CRASH fix) ===================

function getDomainStats(homeStats: HomeStats, domains: string[]): EquityGapItem[] {
  if (!domains.length) return [];

  const fromGaps = (homeStats.equity_gaps ?? []).filter(
    (g) =>
      domains.includes(g.domain) &&
      g.unit !== 'usd_and_count' &&
      g.unit !== 'usd_and_percent' &&
      g.rate_ratio > 0 &&
      g.rate_ratio < 100 &&
      g.black > 0 &&
      g.white > 0,
  );

  const fromHeadline = (homeStats.headline_indicators ?? []).filter(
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

// ============= Legislative context by program =================================

const LEGISLATIVE_CONTEXT: Record<ProgramKey, string> = {
  hud: 'Relevant 109th Legislature legislation: Affordable housing bills, QCT designation updates, CDBG appropriations, and Community Development amendments. The 109th Legislature includes 1,847 tracked bills — use the Nebraska Equity Atlas Legislation tab to find bills related to housing equity and displacement.',
  cdc: 'Relevant 109th Legislature legislation: Medicaid expansion, community health center funding, HRSA Health Center Fund reauthorization, and health equity categorical grants. Cross-reference with Nebraska uninsured rate and health disparity data in the Atlas.',
  doj: 'Relevant 109th Legislature legislation: Juvenile justice reform, sentencing disparity reduction, reentry program funding, and VOCA reauthorization. Cross-reference with Nebraska incarceration rates (Black rate: 2,199/100k) and arrest disparity data in the Atlas.',
  doe: 'Relevant 109th Legislature legislation: Title I funding formula updates, early childhood education expansion, school funding equity bills, and 21st Century Community Learning Centers. Use Atlas education domain data — Black graduation rate gap, ACT scores by race — to contextualize need.',
  dol: 'Relevant 109th Legislature legislation: WIOA reauthorization, workforce development funding, registered apprenticeship expansion, and wage equity bills. Nebraska workforce disparity: Black unemployment 3×+ white rate; $29K annual wage gap supports application needs statements.',
};

// ============= Program narrative templates ====================================

const PROGRAM_NARRATIVE_TEMPLATES: Record<ProgramKey, string> = {
  hud: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. As documented in the Nebraska Equity Atlas, {serviceArea} faces significant housing inequities — the LMI percentage of {lmiPct} demonstrates concentrated low-to-moderate income households requiring HUD CDBG/HOME investment. Black residents in this service area face persistent housing cost burden and homeownership gaps compared to white residents. {orgName} is uniquely positioned to deploy CDBG/HOME funds to address these documented disparities through targeted housing stabilization and community development programs.`,
  cdc: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Health equity data from the Nebraska Equity Atlas documents persistent disparities facing Black Nebraskans — elevated uninsured rates, infant mortality gaps, and chronic disease disparities compared to statewide averages. {orgName} is positioned to deploy CDC/HRSA Health Equity funding to address these documented gaps through community health interventions, care navigation, and social determinants of health programs for {targetPopulation} in {serviceArea}.`,
  doj: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Nebraska Equity Atlas data documents severe criminal justice disparities: Black Nebraskans are incarcerated at a rate of 2,199 per 100,000 — nearly 9× the white rate. Arrest and charging disparities compound these outcomes. {orgName} is positioned to deploy DOJ/BJA grant funding to address these disparities through {currentPrograms}, directly serving {targetPopulation} in {serviceArea}.`,
  doe: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Education equity data from the Nebraska Equity Atlas documents persistent graduation rate and academic achievement gaps affecting Black students. Title I and Title II funding provides critical support to close these gaps. {orgName}'s programs — {currentPrograms} — directly address the documented educational disparities facing {targetPopulation} in {serviceArea}.`,
  dol: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Nebraska workforce data from the Nebraska Equity Atlas documents a Black unemployment rate more than 3× the white rate and a $29,000 annual wage gap. WIOA funding provides a critical mechanism to address these disparities. {orgName}'s workforce programs — {currentPrograms} — are designed to serve {targetPopulation} and address documented employment and wage gaps in {serviceArea}.`,
};

// ============= Component props ================================================

interface GrantBuilderClientProps {
  data?: IndicatorRow[];
  geoData?: GeoCrosswalkEntry[];
  zctas?: ZctaItem[];
  zctaStats?: Record<string, ZctaStats>;
  homeStats?: HomeStats;
}

// ============= Main component =================================================

export default function GrantBuilderClient({
  data = [],
  zctas = [],
  zctaStats = {},
  homeStats,
}: GrantBuilderClientProps) {
  // Form inputs
  const [location, setLocation] = useState('');
  const [program, setProgram] = useState<ProgramKey>('hud');
  const [selectedRaces, setSelectedRaces] = useState<RaceGroup[]>(['Black/African American']);
  const [exportFormats, setExportFormats] = useState({ docx: true, xlsx: true, pdf: false, geojson: false });

  // Build state
  const [built, setBuilt] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Resolved data
  const [resolvedZip, setResolvedZip] = useState('');
  const [resolvedCity, setResolvedCity] = useState('');
  const [qctEligible, setQctEligible] = useState<boolean | null>(null);
  const [lmiPct, setLmiPct] = useState<number | null>(null);
  const [topGaps, setTopGaps] = useState<EquityGapItem[]>([]);

  // Org profile fields (GB-14 fix)
  const [orgName, setOrgName] = useState('');
  const [orgMission, setOrgMission] = useState('');
  const [targetPopulation, setTargetPopulation] = useState('');
  const [orgServiceArea, setOrgServiceArea] = useState('');
  const [currentPrograms, setCurrentPrograms] = useState('');

  function generateNarrative(): string {
    const template = PROGRAM_NARRATIVE_TEMPLATES[program];
    const stats = resolvedZip ? zctaStats[resolvedZip] : undefined;
    const povertyRatio =
      stats?.poverty?.black && stats?.poverty?.white && stats.poverty.white > 0
        ? (stats.poverty.black / stats.poverty.white).toFixed(1)
        : null;
    const effectiveServiceArea =
      orgServiceArea || resolvedCity || (resolvedZip ? `ZIP ${resolvedZip}` : '');
    return template
      .replace(/\{orgName\}/g, orgName || '[Organization Name]')
      .replace(/\{orgMission\}/g, orgMission || '[Mission Statement]')
      .replace(
        /\{targetPopulation\}/g,
        targetPopulation ||
          (selectedRaces.length > 0 ? selectedRaces.join(', ') : 'Black/African American'),
      )
      .replace(/\{serviceArea\}/g, effectiveServiceArea || '[Service Area]')
      .replace(/\{currentPrograms\}/g, currentPrograms || '[Current Programs]')
      .replace(/\{lmiPct\}/g, lmiPct != null ? `${lmiPct.toFixed(1)}%` : '[LMI%]')
      .replace(/\{povertyRatio\}/g, povertyRatio ?? '[poverty ratio]');
  }

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  // Resolve free-text input to a ZctaItem
  function resolveLocation(input: string): ZctaItem | undefined {
    const trimmed = input.trim();
    if (!trimmed) return undefined;

    // Exact ZIP match
    const byZip = zctas.find((z) => z.code === trimmed);
    if (byZip) return byZip;

    // Numeric prefix match
    if (/^\d/.test(trimmed)) {
      const byPrefix = zctas.find((z) => z.code.startsWith(trimmed));
      if (byPrefix) return byPrefix;
    }

    // City name (case-insensitive substring)
    const lc = trimmed.toLowerCase();
    const byCity = zctas.find((z) => z.name.toLowerCase().includes(lc));
    if (byCity) return byCity;

    // Accept raw 5-digit ZIP even if not in zctas list
    if (/^\d{5}$/.test(trimmed)) {
      return { code: trimmed, name: '', score: 0 };
    }

    return undefined;
  }

  async function handleBuild() {
    const trimmed = location.trim();

    if (!trimmed) {
      showToast('Enter a ZIP code or city name to build a needs statement.');
      return;
    }

    setLoading(true);
    setBuilt(false);
    setQctEligible(null);
    setLmiPct(null);
    setTopGaps([]);

    const resolved = resolveLocation(trimmed);
    if (!resolved) {
      showToast('Location not found. Try a 5-digit Nebraska ZIP (e.g. 68102).');
      setLoading(false);
      return;
    }

    const zip = resolved.code;
    const cityName = resolved.name || trimmed;
    setResolvedZip(zip);
    setResolvedCity(cityName);

    // Get top equity gaps for the program domain
    const prog = GRANT_PROGRAMS.find((p) => p.key === program);
    const progDomain = prog?.domain ?? 'economics';
    const gaps = homeStats ? getDomainStats(homeStats, [progDomain]) : [];
    setTopGaps(gaps);

    // Best-effort API calls for QCT and LMI
    let qct: boolean | null = null;
    let lmi: number | null = null;

    if (zip) {
      try {
        const qctRes = await fetch(
          `https://data.pprpinnovations.com/api/geo/qct?zip=${encodeURIComponent(zip)}`,
          { signal: AbortSignal.timeout(5000) },
        );
        if (qctRes.ok) {
          const qctData = (await qctRes.json()) as Record<string, unknown>;
          qct = Boolean(qctData?.eligible ?? qctData?.qct_eligible ?? false);
        }
      } catch {
        // API unavailable — omit QCT result
      }

      try {
        const chasRes = await fetch(
          `https://data.pprpinnovations.com/api/chas?geo_id=${encodeURIComponent(zip)}`,
          { signal: AbortSignal.timeout(5000) },
        );
        if (chasRes.ok) {
          const chasData = (await chasRes.json()) as Record<string, unknown>;
          const raw = chasData?.lmi_pct ?? chasData?.pct_lmi;
          lmi = raw != null ? Number(raw) : null;
        }
      } catch {
        // API unavailable — omit LMI
      }
    }

    setQctEligible(qct);
    setLmiPct(lmi);
    setBuilt(true);
    setLoading(false);
    showToast('Needs statement generated from Nebraska equity data.');
  }

  async function handleExportDocx() {
    setExporting(true);
    try {
      const prog = GRANT_PROGRAMS.find((p) => p.key === program)?.label ?? 'Grant';
      const loc = resolvedCity ? `${resolvedCity} (${resolvedZip})` : resolvedZip || 'Nebraska';
      const stats = resolvedZip ? zctaStats[resolvedZip] : undefined;
      const lines = [
        `NEEDS STATEMENT — ${prog.toUpperCase()}`,
        orgName ? `Organization: ${orgName}` : '',
        `Service Area: ${loc} · ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`,
        '',
        ...(orgName || orgMission || targetPopulation || currentPrograms
          ? ['SECTION E — EQUITY NARRATIVE', generateNarrative(), '']
          : []),
        'SECTION A — SERVICE AREA DEMOGRAPHICS',
        lmiPct != null ? `LMI Percentage: ${lmiPct.toFixed(1)}%` : '',
        stats?.mhi?.black != null ? `Median Household Income (Black): $${Math.round(stats.mhi.black).toLocaleString()}` : '',
        stats?.poverty?.black != null ? `Poverty Rate (Black): ${stats.poverty.black.toFixed(1)}%` : '',
        stats?.homeownership?.black != null ? `Homeownership Rate (Black): ${stats.homeownership.black.toFixed(1)}%` : '',
        '',
        'SECTION B — QCT ELIGIBILITY',
        qctEligible === true
          ? `ZIP ${resolvedZip} IS A QUALIFIED CENSUS TRACT (QCT) — 30% LIHTC basis boost applies.`
          : qctEligible === false
            ? `ZIP ${resolvedZip} is NOT a Qualified Census Tract. LMI area determination may still apply.`
            : 'QCT determination: not available (API offline).',
        '',
        'SECTION C — TOP EQUITY GAPS',
        ...topGaps.slice(0, 3).map(
          (g, i) =>
            `${i + 1}. ${g.label} — Rate ratio: ${g.rate_ratio.toFixed(2)}× (${g.vintage ?? 'ACS 2019–2023'})`,
        ),
        '',
        'SECTION D — LEGISLATIVE CONTEXT',
        LEGISLATIVE_CONTEXT[program],
        '',
        '---',
        'Source: Nebraska Equity Atlas (neequityatlas.com) · iter.duckdb',
        'U.S. Census Bureau, American Community Survey 5-Year Estimates (2019–2023)',
        'HUD CHAS, BLS, NDE, HMDA, Vera Institute, County Health Rankings',
      ]
        .filter((l) => l !== '')
        .join('\n');

      const blob = await buildGrantDoc({
        title: `${prog} Needs Statement — ${loc}`,
        organization: orgName,
        amount: 0,
        narrative: lines,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `needs-statement-${resolvedZip || 'nebraska'}-${program}.docx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloading needs statement…');
    } catch {
      showToast('Export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  // ============= Render =========================================================

  const prog = GRANT_PROGRAMS.find((p) => p.key === program);
  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const compLabel = selectedRaces.length > 0 ? selectedRaces.join(', ') : 'Black/African American';

  return (
    <div
      style={{
        fontFamily: "'Public Sans', system-ui, sans-serif",
        padding: '1.5rem',
        maxWidth: '1200px',
        margin: '0 auto',
      }}
    >
      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: '1rem',
            right: '1rem',
            zIndex: 50,
            background: '#ecf3ec',
            border: '1px solid #00A91C',
            borderLeft: '4px solid #00A91C',
            borderRadius: '4px',
            padding: '0.75rem 1rem',
            maxWidth: '320px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
          }}
        >
          <p style={{ margin: 0, fontSize: '0.875rem' }}>{toast}</p>
        </div>
      )}

      {/* Two-column layout */}
      <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start' }}>
        {/* LEFT: Input panel (320px) */}
        <div
          style={{
            width: '320px',
            flexShrink: 0,
            background: '#fff',
            border: '1px solid #b1b4b6',
            borderRadius: '4px',
            overflow: 'hidden',
          }}
        >
          {/* Panel header */}
          <div style={{ background: '#005EA2', color: '#fff', padding: '12px 16px' }}>
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                opacity: 0.75,
                marginBottom: 4,
              }}
            >
              Grant Builder
            </div>
            <div style={{ fontSize: '15px', fontWeight: 700 }}>Build a Grant Packet</div>
            <div style={{ fontSize: '12px', opacity: 0.85, marginTop: 2 }}>
              Enter a location to get started
            </div>
          </div>

          {/* Input fields */}
          <div style={{ padding: '16px' }}>
            {/* ZIP / City input */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-location"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                ZIP Code or City
              </label>
              <input
                id="gb-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !loading) void handleBuild();
                }}
                placeholder="68102 (North Omaha)"
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            {/* Grant program */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-program"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                Grant Program Type
              </label>
              <select
                id="gb-program"
                value={program}
                onChange={(e) => setProgram(e.target.value as ProgramKey)}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                  background: '#fff',
                }}
              >
                {GRANT_PROGRAMS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Target Population Groups (race multi-select) */}
            <div style={{ marginBottom: '16px' }}>
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '6px',
                }}
              >
                Target Population Groups
              </div>
              <div
                style={{
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  padding: '8px 10px',
                  background: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                }}
              >
                {RACE_GROUPS.map((race) => (
                  <label
                    key={race}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '13px',
                      cursor: 'pointer',
                      color: '#3D4551',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedRaces.includes(race)}
                      onChange={(e) =>
                        setSelectedRaces((prev) =>
                          e.target.checked
                            ? ([...prev, race] as RaceGroup[])
                            : prev.filter((r) => r !== race),
                        )
                      }
                    />
                    {race}
                  </label>
                ))}
              </div>
            </div>

            {/* Org profile fields (GB-14 fix) */}
            <div
              style={{
                borderTop: '1px solid #DFE1E2',
                paddingTop: '12px',
                marginBottom: '12px',
              }}
            >
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '8px',
                }}
              >
                Organization Profile
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-orgname"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Organization Name
                </label>
                <input
                  id="gb-orgname"
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="e.g. Community Action of Nebraska"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-mission"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Mission Statement
                </label>
                <textarea
                  id="gb-mission"
                  value={orgMission}
                  onChange={(e) => setOrgMission(e.target.value)}
                  placeholder="e.g. advance racial equity and economic opportunity…"
                  rows={2}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-targetpop"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Target Population
                </label>
                <input
                  id="gb-targetpop"
                  type="text"
                  value={targetPopulation}
                  onChange={(e) => setTargetPopulation(e.target.value)}
                  placeholder="e.g. Black families, low-income youth"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-servicearea"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Geographic Service Area
                </label>
                <input
                  id="gb-servicearea"
                  type="text"
                  value={orgServiceArea}
                  onChange={(e) => setOrgServiceArea(e.target.value)}
                  placeholder="e.g. North Omaha, Douglas County"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-programs"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Current Programs
                </label>
                <textarea
                  id="gb-programs"
                  value={currentPrograms}
                  onChange={(e) => setCurrentPrograms(e.target.value)}
                  placeholder="e.g. workforce training, housing counseling, youth mentorship"
                  rows={2}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                  }}
                />
              </div>
            </div>

            {/* Build button */}
            <button
              onClick={() => void handleBuild()}
              disabled={loading}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                fontSize: '14px',
                fontWeight: 700,
                background: loading ? '#71767A' : '#005EA2',
                color: '#fff',
                border: 'none',
                borderRadius: '4px',
                cursor: loading ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                letterSpacing: '0.02em',
              }}
            >
              {loading ? 'Building…' : 'Build Needs Statement'}
            </button>

            {/* Export formats */}
            <div
              style={{
                marginTop: '16px',
                borderTop: '1px solid #DFE1E2',
                paddingTop: '12px',
              }}
            >
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '8px',
                }}
              >
                Export Format
              </div>
              {(['docx', 'xlsx', 'pdf', 'geojson'] as const).map((fmt) => (
                <label
                  key={fmt}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 6,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={exportFormats[fmt]}
                    onChange={(e) =>
                      setExportFormats((prev) => ({ ...prev, [fmt]: e.target.checked }))
                    }
                  />
                  {fmt === 'docx'
                    ? 'Word Document (.docx)'
                    : fmt === 'xlsx'
                      ? 'Excel Data Table (.xlsx)'
                      : fmt === 'pdf'
                        ? 'PDF Report (.pdf)'
                        : 'GeoJSON (mapping)'}
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT: Preview panel */}
        <div style={{ flex: 1, minWidth: 0 }}>
          {!built && !loading ? (
            /* Empty state */
            <div
              style={{
                background: '#F0F0F0',
                border: '2px dashed #b1b4b6',
                borderRadius: '4px',
                padding: '48px 32px',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '32px', marginBottom: '12px' }}>📋</div>
              <div
                style={{
                  fontSize: '16px',
                  fontWeight: 700,
                  color: '#3D4551',
                  marginBottom: 8,
                }}
              >
                Your Needs Statement Will Appear Here
              </div>
              <div style={{ fontSize: '14px', color: '#71767A' }}>
                Enter a ZIP code or city name, select a grant program and target population groups,
                then click &ldquo;Build Needs Statement.&rdquo;
              </div>
            </div>
          ) : loading ? (
            /* Loading state */
            <div
              style={{
                background: '#fff',
                border: '1px solid #b1b4b6',
                borderRadius: '4px',
                padding: '48px 32px',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '14px', color: '#71767A' }}>
                Generating needs statement from Nebraska equity data…
              </div>
            </div>
          ) : (
            /* Built state */
            <div
              style={{
                background: '#fff',
                border: '1px solid #b1b4b6',
                borderRadius: '4px',
                overflow: 'hidden',
              }}
            >
              {/* Preview header */}
              <div style={{ background: '#005EA2', color: '#fff', padding: '12px 16px' }}>
                <div
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    opacity: 0.75,
                    marginBottom: 4,
                  }}
                >
                  Auto-Generated Needs Statement
                </div>
                <div style={{ fontSize: '15px', fontWeight: 700 }}>
                  {resolvedCity
                    ? `${resolvedCity} — ZIP ${resolvedZip}`
                    : resolvedZip
                      ? `ZIP ${resolvedZip}`
                      : 'Nebraska'}
                </div>
                <div style={{ fontSize: '12px', opacity: 0.85, marginTop: 2 }}>
                  {prog?.label} Eligibility Assessment · {today} · Source: iter.duckdb
                </div>
              </div>

              {/* Sections */}
              <div style={{ padding: '16px' }}>
                {/* Section A */}
                <SectionBlock title="A — Service Area Demographics" icon="📊">
                  <SectionAContent
                    zip={resolvedZip}
                    stats={resolvedZip ? zctaStats[resolvedZip] : undefined}
                    lmiPct={lmiPct}
                  />
                </SectionBlock>

                {/* Section B */}
                <SectionBlock title="B — QCT Eligibility" icon="🏷️">
                  <SectionBContent zip={resolvedZip} qctEligible={qctEligible} />
                </SectionBlock>

                {/* Section C */}
                <SectionBlock title="C — Top Equity Gaps" icon="⚡">
                  <SectionCContent
                    gaps={topGaps}
                    progLabel={prog?.label ?? ''}
                    compLabel={compLabel}
                  />
                </SectionBlock>

                {/* Section D */}
                <SectionBlock title="D — Legislative Context" icon="📜">
                  <p
                    style={{
                      fontSize: '13px',
                      color: '#3D4551',
                      margin: 0,
                      lineHeight: 1.6,
                    }}
                  >
                    {LEGISLATIVE_CONTEXT[program]}
                  </p>
                </SectionBlock>

                {/* Section E — Equity Narrative (GB-14 fix) */}
                <SectionBlock title="E — Equity Narrative" icon="✍️">
                  {orgName || orgMission || targetPopulation || currentPrograms ? (
                    <p style={{ fontSize: '13px', color: '#3D4551', margin: 0, lineHeight: 1.7 }}>
                      {generateNarrative()}
                    </p>
                  ) : (
                    <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>
                      Fill in the Organization Profile fields on the left to generate a customized
                      equity narrative for this grant program.
                    </p>
                  )}
                </SectionBlock>

                {/* Export buttons */}
                <div
                  style={{
                    display: 'flex',
                    gap: 10,
                    marginTop: 16,
                    paddingTop: 12,
                    borderTop: '1px solid #DFE1E2',
                  }}
                >
                  {exportFormats.docx && (
                    <button
                      onClick={() => void handleExportDocx()}
                      disabled={exporting}
                      style={{
                        padding: '8px 16px',
                        fontSize: '13px',
                        fontWeight: 700,
                        background: exporting ? '#71767A' : '#005EA2',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: exporting ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      {exporting ? 'Exporting…' : '⬇ Download Word (.docx)'}
                    </button>
                  )}
                  {exportFormats.xlsx && (
                    <button
                      disabled
                      title="Excel export coming soon"
                      style={{
                        padding: '8px 16px',
                        fontSize: '13px',
                        fontWeight: 700,
                        background: '#71767A',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: 'not-allowed',
                        fontFamily: 'inherit',
                      }}
                    >
                      ⬇ Download Excel (.xlsx)
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom reference table */}
      <div style={{ marginTop: '2rem' }}>
        <h3
          style={{
            fontSize: '14px',
            fontWeight: 700,
            color: '#3D4551',
            marginBottom: '12px',
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
          }}
        >
          Federal Grant Program Reference
        </h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ background: '#F0F0F0' }}>
                {['Program', 'Agency', 'Key Data Sections', 'DB Source'].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '8px 12px',
                      textAlign: 'left',
                      fontSize: '11px',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      color: '#71767A',
                      borderBottom: '2px solid #b1b4b6',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PROGRAM_REF_TABLE.map((row, i) => (
                <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#F9F9F9' }}>
                  <td
                    style={{
                      padding: '8px 12px',
                      fontWeight: 600,
                      color: '#005EA2',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.program}
                  </td>
                  <td
                    style={{
                      padding: '8px 12px',
                      color: '#3D4551',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.agency}
                  </td>
                  <td
                    style={{
                      padding: '8px 12px',
                      color: '#3D4551',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.sections}
                  </td>
                  <td
                    style={{
                      padding: '8px 12px',
                      color: '#71767A',
                      fontFamily: 'monospace',
                      fontSize: '11px',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.db}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ============= Sub-components =================================================

function SectionBlock({
  title,
  icon,
  children,
}: {
  title: string;
  icon: string;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        marginBottom: '14px',
        border: '1px solid #DFE1E2',
        borderRadius: '4px',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          background: '#F0F0F0',
          padding: '7px 12px',
          borderBottom: '1px solid #DFE1E2',
        }}
      >
        <span style={{ fontSize: '12px', fontWeight: 700, color: '#3D4551' }}>
          {icon} {title}
        </span>
      </div>
      <div style={{ padding: '12px' }}>{children}</div>
    </div>
  );
}

function StatRow({
  label,
  value,
  flag,
}: {
  label: string;
  value: string;
  flag?: 'red' | 'gold' | 'green';
}) {
  const bgMap = { red: '#FEF0EB', gold: '#FFF8E5', green: '#ECFFF1' };
  const colorMap = { red: '#D54309', gold: '#7A5500', green: '#00A91C' };
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '5px 8px',
        borderRadius: '4px',
        marginBottom: '4px',
        background: flag ? bgMap[flag] : '#F9F9F9',
      }}
    >
      <span style={{ fontSize: '12px', color: '#71767A' }}>{label}</span>
      <span
        style={{
          fontSize: '13px',
          fontWeight: 700,
          color: flag ? colorMap[flag] : '#3D4551',
        }}
      >
        {value}
      </span>
    </div>
  );
}

function SectionAContent({
  zip,
  stats,
  lmiPct,
}: {
  zip: string;
  stats: ZctaStats | undefined;
  lmiPct: number | null;
}) {
  if (!stats && lmiPct === null) {
    return (
      <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>
        {zip
          ? `No ZCTA-level data available for ZIP ${zip}. Statewide averages apply.`
          : 'Enter a ZIP code for ZIP-specific demographics.'}
      </p>
    );
  }
  return (
    <div>
      {lmiPct !== null && (
        <StatRow
          label="Low-to-Moderate Income (LMI) %"
          value={`${lmiPct.toFixed(1)}%`}
          flag={lmiPct >= 51 ? 'green' : lmiPct >= 40 ? 'gold' : undefined}
        />
      )}
      {stats?.mhi?.black != null && (
        <StatRow
          label="Median Household Income (Black)"
          value={`$${Math.round(stats.mhi.black).toLocaleString()}`}
        />
      )}
      {stats?.mhi?.white != null && (
        <StatRow
          label="Median Household Income (White)"
          value={`$${Math.round(stats.mhi.white).toLocaleString()}`}
        />
      )}
      {stats?.poverty?.black != null && (
        <StatRow
          label="Poverty Rate (Black)"
          value={`${stats.poverty.black.toFixed(1)}%`}
          flag={stats.poverty.black > 20 ? 'red' : stats.poverty.black > 15 ? 'gold' : undefined}
        />
      )}
      {stats?.homeownership?.black != null && (
        <StatRow
          label="Homeownership Rate (Black)"
          value={`${stats.homeownership.black.toFixed(1)}%`}
        />
      )}
      {stats?.bachelors?.black != null && (
        <StatRow
          label="Bachelor's Degree+ (Black)"
          value={`${stats.bachelors.black.toFixed(1)}%`}
        />
      )}
    </div>
  );
}

function SectionBContent({
  zip,
  qctEligible,
}: {
  zip: string;
  qctEligible: boolean | null;
}) {
  if (qctEligible === true) {
    return (
      <div>
        <div
          style={{
            display: 'inline-block',
            background: '#ECFFF1',
            color: '#00A91C',
            border: '1px solid #00A91C',
            borderRadius: '4px',
            padding: '4px 12px',
            fontSize: '13px',
            fontWeight: 800,
            marginBottom: 8,
          }}
        >
          ✓ ELIGIBLE — Qualified Census Tract
        </div>
        <p style={{ fontSize: '13px', color: '#3D4551', margin: 0 }}>
          ZIP {zip} is a Qualified Census Tract (QCT). This designation provides a 30% LIHTC basis
          boost and supports CDBG/HOME presumed-benefit determinations.
        </p>
      </div>
    );
  }
  if (qctEligible === false) {
    return (
      <div>
        <div
          style={{
            display: 'inline-block',
            background: '#FEF0EB',
            color: '#D54309',
            border: '1px solid #D54309',
            borderRadius: '4px',
            padding: '4px 12px',
            fontSize: '13px',
            fontWeight: 800,
            marginBottom: 8,
          }}
        >
          ✗ NOT ELIGIBLE — Not a QCT
        </div>
        <p style={{ fontSize: '13px', color: '#3D4551', margin: 0 }}>
          ZIP {zip} is not currently a Qualified Census Tract. LMI area determination may still
          apply — check the LMI% in Section A above.
        </p>
      </div>
    );
  }
  return (
    <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>
      {zip
        ? `QCT lookup for ZIP ${zip} could not be completed (API offline). Check HUD's annual QCT list at huduser.gov.`
        : 'Enter a 5-digit Nebraska ZIP code to check QCT eligibility.'}
    </p>
  );
}

function SectionCContent({
  gaps,
  progLabel,
  compLabel,
}: {
  gaps: EquityGapItem[];
  progLabel: string;
  compLabel: string;
}) {
  if (gaps.length === 0) {
    return (
      <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>
        No equity gaps found for {progLabel}. Try a different program type.
      </p>
    );
  }
  return (
    <div>
      {gaps.slice(0, 3).map((gap, i) => {
        const rr = gap.rate_ratio;
        const isHighDisparity = rr > 2 || rr < 0.5;
        return (
          <div
            key={gap.indicator_id}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: '4px',
              marginBottom: '6px',
              background: isHighDisparity ? '#FEF0EB' : '#F0F0F0',
              borderLeft: `3px solid ${isHighDisparity ? '#D54309' : '#005EA2'}`,
            }}
          >
            <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#3D4551',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={gap.label}
              >
                {i + 1}. {gap.label}
              </div>
              <div style={{ fontSize: '11px', color: '#71767A', marginTop: 2 }}>
                {gap.vintage ?? 'ACS 2019–2023'}
              </div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div
                style={{
                  fontSize: '15px',
                  fontWeight: 800,
                  color: isHighDisparity ? '#D54309' : '#005EA2',
                }}
              >
                {rr.toFixed(2)}×
              </div>
              <div style={{ fontSize: '11px', color: '#71767A' }}>rate ratio</div>
            </div>
          </div>
        );
      })}
      <p style={{ fontSize: '11px', color: '#71767A', margin: '8px 0 0' }}>
        Source: Nebraska Equity Atlas · {compLabel}
      </p>
    </div>
  );
}
