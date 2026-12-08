'use client';

import { useState, useMemo } from 'react';
import type { IndicatorRow } from '@/lib/types';
import type { GeoCrosswalkEntry } from '@/lib/data';

const GRANT_PROGRAMS = [
  { id: 'cdbg', label: 'CDBG — Community Development Block Grant', agency: 'HUD', domain: 'housing', maxAward: 2000000 },
  { id: 'csbg', label: 'CSBG — Community Services Block Grant', agency: 'HHS/ACF', domain: 'economics', maxAward: 500000 },
  { id: 'titlevi', label: 'Title VI Civil Rights Compliance Grant', agency: 'DOJ', domain: 'social_justice', maxAward: 750000 },
  { id: 'hrsa-mch', label: 'HRSA Maternal & Child Health Block Grant', agency: 'HHS/HRSA', domain: 'health', maxAward: 1500000 },
  { id: 'ojp-byrne', label: 'Byrne Justice Assistance Grant (JAG)', agency: 'DOJ/OJP', domain: 'social_justice', maxAward: 400000 },
  { id: 'ed-title1', label: 'Title I Education Grant (Targeted Assistance)', agency: 'ED', domain: 'education', maxAward: 3000000 },
  { id: 'cdc-reach', label: 'CDC REACH — Racial and Ethnic Approaches to Community Health', agency: 'CDC', domain: 'health', maxAward: 450000 },
  { id: 'usda-crbeg', label: 'USDA Community Facilities Grant', agency: 'USDA/RD', domain: 'economics', maxAward: 1000000 },
];

const DOMAIN_KEY_INDICATORS: Record<string, string[]> = {
  economics: ['acs5_2024.median_household_income', 'acs5_2024.poverty_rate', 'economics.unemployment_race_epi', 'acs5_2024.per_capita_income'],
  education: ['education.graduation_4yr_cohort_race', 'acs5_2024.bachelor_s_or_higher_25', 'education.children_poverty_race', 'education.naep_grade4_reading_race'],
  health: ['acs5_2024.uninsured', 'health.infant_mortality_race_ne', 'health.diabetes_prevalence_race', 'health.poor_mental_health_days_race'],
  housing: ['acs5_2024.homeownership', 'acs5_2024.median_home_value', 'economics.hmda_home_purchase_denial_race_2024', 'acs5_2024.snap_households'],
  social_justice: ['acs5_2024.poverty_rate', 'acs5_2024.median_household_income', 'economics.unemployment_race_epi', 'education.children_poverty_race'],
};

function formatIndicatorLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatValue(v: number | null): string {
  if (v === null) return 'N/A';
  if (v < 1 && v > 0) return (v * 100).toFixed(1) + '%';
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

interface Props {
  data: IndicatorRow[];
  geoData?: GeoCrosswalkEntry[];
}

export default function GrantBuilderClient({ data, geoData }: Props) {
  const [programId, setProgramId] = useState('');
  const [orgName, setOrgName] = useState('');
  const [focus, setFocus] = useState('');
  const [geography, setGeography] = useState('Nebraska statewide');
  const [population, setPopulation] = useState('Black or African American');
  const [requestedAmount, setRequestedAmount] = useState('');
  const [generated, setGenerated] = useState(false);

  const selectedProgram = GRANT_PROGRAMS.find((p) => p.id === programId);

  const keyIndicators = useMemo(() => {
    if (!selectedProgram) return [];
    const domainIds = DOMAIN_KEY_INDICATORS[selectedProgram.domain] ?? [];
    return domainIds
      .map((indId) => {
        const rows = data.filter((r) => r.indicator_id === indId && r.race_group === population);
        const allRows = data.filter((r) => r.indicator_id === indId);
        const totalRow = allRows.find((r) => r.race_group === 'Total' || r.race_group === 'All races');
        return {
          id: indId,
          label: formatIndicatorLabel(indId),
          value: rows[0]?.value ?? null,
          year: rows[0]?.year ?? null,
          totalValue: totalRow?.value ?? null,
        };
      })
      .filter((r) => r.value !== null);
  }, [selectedProgram, data, population]);

  const compositeGapScore = useMemo(() => {
    if (keyIndicators.length < 2) return null;
    const gaps = keyIndicators
      .filter((k) => k.totalValue !== null && k.value !== null)
      .map((k) => {
        const diff = Math.abs((k.value! - k.totalValue!) / (k.totalValue! || 1));
        return diff;
      });
    if (gaps.length === 0) return null;
    return (gaps.reduce((a, b) => a + b, 0) / gaps.length) * 100;
  }, [keyIndicators]);

  function buildNeedsStatement(): string {
    if (!selectedProgram || !orgName || keyIndicators.length === 0) return '';
    const prog = selectedProgram;
    const statLines = keyIndicators
      .slice(0, 3)
      .map(
        (k) =>
          `${k.label}: ${formatValue(k.value)} for ${population} residents (statewide: ${formatValue(k.totalValue)})`
      )
      .join('; ');
    const gapSentence =
      compositeGapScore !== null
        ? ` Across these measures, ${population} residents face an average equity gap of ${compositeGapScore.toFixed(1)} percentage points relative to statewide averages.`
        : '';
    return `${orgName} seeks ${prog.label.split('—')[0].trim()} funding to address documented racial equity disparities in ${geography}. Nebraska Equity Atlas data (${keyIndicators[0]?.year ?? 'recent year'}) reveals significant inequities affecting ${population} residents: ${statLines}.${gapSentence} This funding will support targeted interventions to close these gaps and strengthen community well-being.`;
  }

  const needsStatement = useMemo(buildNeedsStatement, [
    selectedProgram, orgName, keyIndicators, population, geography, compositeGapScore,
  ]);

  function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setGenerated(true);
  }

  function handleCopy() {
    navigator.clipboard.writeText(needsStatement).catch(() => {});
  }

  function handleExcelDownload() {
    if (!selectedProgram) return;
    const headers = ['Indicator', population, 'Statewide', 'Year'];
    const rows = keyIndicators.map((k) => [
      k.label,
      formatValue(k.value),
      formatValue(k.totalValue),
      String(k.year ?? ''),
    ]);
    const tableHTML = `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const blob = new Blob([tableHTML], { type: 'application/vnd.ms-excel' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grant-data-${programId}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDownload() {
    if (!selectedProgram) return;
    const { buildGrantDoc } = await import('@/lib/grant-doc');
    const blob = await buildGrantDoc({
      programLabel: selectedProgram.label,
      agency: selectedProgram.agency,
      orgName,
      geography,
      population,
      requestedAmount: Number(requestedAmount || 0),
      needsStatement,
      keyIndicators,
      compositeGapScore,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grant-needs-statement-${programId}.docx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="container grant-layout">
      {/* Configuration form */}
      <section className="grant-config-panel">
        <h2 className="grant-panel-heading">Configure Your Grant Application</h2>
        <form onSubmit={handleGenerate} className="grant-form">
          <div className="grant-field">
            <label htmlFor="gb-program">Grant Program *</label>
            <select
              id="gb-program"
              value={programId}
              onChange={(e) => { setProgramId(e.target.value); setGenerated(false); }}
              required
            >
              <option value="">Select a grant program…</option>
              {GRANT_PROGRAMS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>

          {selectedProgram && (
            <div className="grant-program-meta">
              <span>Agency: {selectedProgram.agency}</span>
              <span>Domain: {selectedProgram.domain.replace('_', ' ')}</span>
              <span>Max Award: ${selectedProgram.maxAward.toLocaleString()}</span>
            </div>
          )}

          <div className="grant-field">
            <label htmlFor="gb-org">Organization Name *</label>
            <input
              id="gb-org"
              type="text"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="e.g. Douglas County Health Department"
              required
            />
          </div>

          <div className="grant-field">
            <label htmlFor="gb-geo">Geography</label>
            <input
              id="gb-geo"
              type="text"
              value={geography}
              onChange={(e) => setGeography(e.target.value)}
              placeholder="e.g. Nebraska statewide, Douglas County"
            />
          </div>

          <div className="grant-field">
            <label htmlFor="gb-pop">Target Population</label>
            <select
              id="gb-pop"
              value={population}
              onChange={(e) => { setPopulation(e.target.value); setGenerated(false); }}
            >
              <option value="Black or African American">Black or African American</option>
              <option value="Hispanic or Latino">Hispanic or Latino</option>
              <option value="American Indian and Alaska Native">American Indian and Alaska Native</option>
              <option value="Asian">Asian</option>
              <option value="Two or more races">Two or more races</option>
            </select>
          </div>

          <div className="grant-field">
            <label htmlFor="gb-focus">Focus Area (optional)</label>
            <input
              id="gb-focus"
              type="text"
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              placeholder="e.g. maternal health, workforce development"
            />
          </div>

          <div className="grant-field">
            <label htmlFor="gb-amount">Requested Amount ($)</label>
            <input
              id="gb-amount"
              type="number"
              value={requestedAmount}
              onChange={(e) => setRequestedAmount(e.target.value)}
              placeholder="e.g. 250000"
              min="0"
              max={selectedProgram?.maxAward ?? 10000000}
            />
          </div>

          <button type="submit" className="grant-generate-btn" disabled={!programId || !orgName}>
            Generate Needs Statement
          </button>
        </form>
      </section>

      {/* Output panel */}
      <section className="grant-output-panel">
        {!generated ? (
          <div className="grant-output-placeholder">
            <div className="grant-placeholder-icon">📄</div>
            <p>Select a grant program and enter your organization name to generate a data-driven needs statement.</p>
          </div>
        ) : (
          <>
            {/* Supporting data */}
            {keyIndicators.length > 0 && (
              <div className="grant-data-section">
                <h3 className="grant-section-heading">Supporting Equity Data</h3>
                <p className="grant-section-subhead">
                  {population} vs. statewide · {selectedProgram?.domain.replace('_', ' ')} domain
                </p>
                <div className="grant-indicators-grid">
                  {keyIndicators.map((k) => (
                    <div key={k.id} className="grant-indicator-card">
                      <div className="grant-indicator-label">{k.label}</div>
                      <div className="grant-indicator-value">{formatValue(k.value)}</div>
                      <div className="grant-indicator-compare">
                        Statewide: {formatValue(k.totalValue)} · {k.year}
                      </div>
                    </div>
                  ))}
                </div>
                {compositeGapScore !== null && (
                  <div className="grant-gap-score">
                    <span className="grant-gap-label">Composite Equity Gap Score</span>
                    <span className="grant-gap-value">{compositeGapScore.toFixed(1)}%</span>
                  </div>
                )}
              </div>
            )}

            {/* Needs statement */}
            <div className="grant-statement-section">
              <div className="grant-statement-header">
                <h3 className="grant-section-heading">Needs Statement Draft</h3>
                <div className="grant-statement-actions">
                  <button onClick={handleCopy} className="grant-action-btn">Copy</button>
                  <button onClick={handleExcelDownload} className="grant-action-btn">
                    Download .xls
                  </button>
                  <button onClick={handleDownload} className="grant-action-btn grant-action-btn--primary">
                    Download .docx
                  </button>
                </div>
              </div>
              <div className="grant-statement-box">
                {needsStatement || <em style={{ color: 'var(--g-ink-light)' }}>Complete the form to generate the statement.</em>}
              </div>
              <p className="grant-statement-note">
                This draft is generated from Nebraska Equity Atlas data. Review, edit, and tailor it to your specific project before submitting.
              </p>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
