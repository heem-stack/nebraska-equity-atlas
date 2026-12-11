'use client'

import { useState, useMemo, useEffect } from 'react';

type RawRow = {
  indicator?: string;
  indicator_id?: string;
  year?: number | string;
  raceth?: string;
  raceth_label?: string;
  race_code?: string;
  race_label?: string;
  geo_code_long?: string;
  value?: number | string | null;
};

type IndicatorMeta = { id: string; domain: string; rowCount: number };

type DownloadsMeta = {
  totalRows: number;
  totalIndicators: number;
  totalDomains: number;
  indicators: IndicatorMeta[];
  domainFiles: Record<string, string[]>;
};

type ExportRow = {
  indicator_id: string;
  indicator_name: string;
  domain: string;
  geography_id: string;
  race_group: string;
  value: number | null;
  year: number;
};

// Fixed domain per file; geo_indicators_health.json is handled by getRowDomain special logic
const FILE_DOMAIN_MAP: Record<string, string> = {
  '/data/geo_indicators_housing.json': 'housing',
  '/data/geo_indicators_education.json': 'education',
  '/data/geo_indicators_other.json': 'other',
  '/data/geo_indicators_economics__employment.json': 'economics',
  '/data/geo_indicators_economics__wages_median.json': 'economics',
  '/data/geo_indicators_economics__business_revenue.json': 'economics',
  '/data/geo_indicators_economics__job_growth.json': 'economics',
  '/data/geo_indicators_economics__occupational_segregation.json': 'economics',
  '/data/geo_indicators_economics__wages_15_hr_min.json': 'economics',
  '/data/geo_indicators_zcta.json': 'zcta',
  '/data/geo_indicators_zcta_economics.json': 'zcta',
  '/data/geo_indicators_zcta_housing.json': 'zcta',
  '/data/geo_indicators_zcta_indicators.json': 'zcta',
  '/data/geo_indicators_social_justice.json': 'social_justice',
  '/data/geo_indicators_health_expanded.json': 'health',
  '/data/geo_indicators_education_kidscount.json': 'education',
  '/data/geo_indicators_criminal_justice.json': 'criminal_justice',
  '/data/geo_indicators_economics__full_coverage.json': 'economics',
  '/data/geo_indicators_housing_expanded.json': 'housing',
  '/data/geo_indicators_education_expanded.json': 'education',
  '/data/geo_indicators_economics__unbanked_households.json': 'economics',
  '/data/geo_indicators_economics__snap_takeup.json': 'economics',
  '/data/geo_indicators_economics__quarterly_earnings_qwi.json': 'economics',
  '/data/geo_indicators_demographics_part1.json': 'demographics',
  '/data/geo_indicators_demographics_part2.json': 'demographics',
  '/data/geo_indicators_demographics_part3.json': 'demographics',
  '/data/geo_indicators_social_justice_jj2025.json': 'social_justice',
  '/data/geo_indicators_health_wonder_mortality.json': 'health',
  '/data/geo_indicators_health_brfss.json': 'health',
  '/data/geo_indicators_economics_commute_disability.json': 'economics',
  // BUG-DL1: files present on disk and in results-client but previously missing from downloads
  '/data/geo_indicators_zcta_income_allrace.json': 'economics',
  '/data/geo_indicators_health_nchs_mortality.json': 'health',
  '/data/geo_indicators_workforce.json': 'economics',
  '/data/geo_indicators_zcta_comprehensive.json': 'zcta',
  '/data/geo_indicators_health_cdc_expanded.json': 'health',
  '/data/geo_indicators_civic.json': 'civic',
  '/data/geo_indicators_county_allrace.json': 'other',
  '/data/geo_indicators_city.json': 'other',
  '/data/geo_indicators_economics__wages_$15_hr.json': 'economics',
  '/data/geo_indicators_tract.json': 'other',
};

function getRowDomain(file: string, indicatorId: string): string {
  if (file === '/data/geo_indicators_health.json') {
    if (indicatorId.startsWith('nea_housing_precarity')) return 'housing';
    if (indicatorId.startsWith('nea_poverty')) return 'social_justice';
    if (indicatorId.startsWith('nea_working_poor')) return 'economics';
    return 'health';
  }
  return FILE_DOMAIN_MAP[file] ?? 'other';
}

function mapRaw(raw: RawRow, domain: string): ExportRow {
  const id = raw.indicator_id ?? raw.indicator ?? '';
  const yr = typeof raw.year === 'string' ? parseInt(raw.year, 10) : (raw.year ?? 0);
  const rawVal = typeof raw.value === 'string' ? parseFloat(raw.value) : raw.value;
  return {
    indicator_id: id,
    indicator_name: formatLabel(id),
    domain,
    geography_id: raw.geo_code_long ?? '',
    race_group: raw.raceth_label ?? raw.race_label ?? raw.raceth ?? raw.race_code ?? '',
    value: rawVal == null || Number.isNaN(rawVal as number) ? null : (rawVal as number),
    year: Number.isNaN(yr as number) ? 0 : (yr as number),
  };
}

const DOMAIN_LABELS: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  population: 'Population',
  civic: 'Civic',
  zcta: 'ZCTA / ZIP',
  demographics: 'Demographics',
  criminal_justice: 'Criminal Justice',
  other: 'Other',
};

const DOMAIN_ORDER = ['economics', 'education', 'health', 'housing', 'social_justice', 'criminal_justice', 'demographics', 'zcta', 'population', 'civic', 'other'];

function formatLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function DownloadsClient() {
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [meta, setMeta] = useState<DownloadsMeta | null>(null);
  const [activeDomain, setActiveDomain] = useState<string>('all');
  const [format, setFormat] = useState<'csv' | 'json' | 'xls'>('csv');

  useEffect(() => {
    fetch('/data/downloads_meta.json')
      .then((r) => r.json())
      .then((raw: DownloadsMeta) => {
        // BUG-H8: Filter out test/placeholder datasets (IDs starting with nea_test or testing)
        const indicators = raw.indicators.filter(
          (i) => !/^(nea_test|testing)/i.test(i.id)
        );
        setMeta({
          ...raw,
          indicators,
          totalIndicators: indicators.length,
          totalRows: indicators.reduce((sum, i) => sum + i.rowCount, 0),
        });
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const domains = useMemo(() => {
    if (!meta) return [];
    const d = new Set(meta.indicators.map((i) => i.domain));
    return DOMAIN_ORDER.filter((dom) => d.has(dom));
  }, [meta]);

  const filtered = useMemo(() => {
    if (!meta) return [];
    return activeDomain === 'all'
      ? meta.indicators
      : meta.indicators.filter((i) => i.domain === activeDomain);
  }, [meta, activeDomain]);

  const filteredRowCount = useMemo(
    () => filtered.reduce((sum, i) => sum + i.rowCount, 0),
    [filtered],
  );

  async function handleExport() {
    if (!meta || exporting) return;
    setExporting(true);
    try {
      let filesToFetch: string[];
      if (activeDomain === 'all') {
        const all = new Set<string>(['/data/geo_indicators_health.json']);
        Object.values(meta.domainFiles).forEach((files) => files.forEach((f) => all.add(f)));
        filesToFetch = [...all];
      } else {
        filesToFetch = meta.domainFiles[activeDomain] ?? [];
      }

      const results = await Promise.all(
        filesToFetch.map((file) =>
          fetch(file).then((r) => r.json()).then((rows: RawRow[]) => ({ file, rows }))
        )
      );

      const exportRows: ExportRow[] = [];
      for (const { file, rows } of results) {
        for (const row of rows) {
          const id = row.indicator_id ?? row.indicator ?? '';
          const domain = getRowDomain(file, id);
          if (activeDomain !== 'all' && domain !== activeDomain) continue;
          exportRows.push(mapRaw(row, domain));
        }
      }

      const suffix = activeDomain !== 'all' ? `-${activeDomain}` : '';
      if (format === 'csv') {
        const headers = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year'];
        const rows = exportRows.map((r) =>
          [r.indicator_id, `"${r.indicator_name}"`, r.domain, r.geography_id, `"${r.race_group}"`, r.value ?? '', r.year].join(',')
        );
        triggerDownload(
          new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' }),
          `nebraska-equity-atlas${suffix}.csv`
        );
      } else if (format === 'json') {
        triggerDownload(
          new Blob([JSON.stringify(exportRows, null, 2)], { type: 'application/json' }),
          `nebraska-equity-atlas${suffix}.json`
        );
      } else {
        const escXml = (s: string | number | null) => {
          if (s == null) return '';
          return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        };
        const cols = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year'] as const;
        const headerRow = `<Row>${cols.map((c) => `<Cell><Data ss:Type="String">${escXml(c)}</Data></Cell>`).join('')}</Row>`;
        const dataRows = exportRows.map((r) =>
          `<Row>${cols.map((c) => {
            const val = r[c];
            const type = typeof val === 'number' ? 'Number' : 'String';
            return `<Cell><Data ss:Type="${type}">${escXml(val as string | number | null)}</Data></Cell>`;
          }).join('')}</Row>`
        ).join('');
        const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Nebraska Equity Atlas"><Table>${headerRow}${dataRows}</Table></Worksheet></Workbook>`;
        triggerDownload(
          new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
          `nebraska-equity-atlas${suffix}.xls`
        );
      }
    } finally {
      setExporting(false);
    }
  }

  if (loading) {
    return (
      <div className="container" style={{ padding: 'var(--space-8) var(--space-4)', textAlign: 'center' }}>
        <p style={{ color: 'var(--g-ink-light)' }}>Loading downloads catalog…</p>
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="container" style={{ padding: 'var(--space-8) var(--space-4)', textAlign: 'center' }}>
        <p style={{ color: 'var(--g-error)' }}>Failed to load downloads catalog.</p>
      </div>
    );
  }

  return (
    <div className="container" style={{ padding: 'var(--space-8) var(--space-4)' }}>
      {/* Summary tiles */}
      <div className="stat-tiles">
        <div className="stat-tile">
          <div className="stat-tile__value">{meta.totalIndicators}</div>
          <div className="stat-tile__label">Indicators available</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">{meta.totalRows.toLocaleString()}</div>
          <div className="stat-tile__label">Total data rows</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">{domains.length}</div>
          <div className="stat-tile__label">Domains covered</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">NE</div>
          <div className="stat-tile__label">Geography (state-level)</div>
        </div>
      </div>

      {/* Domain filter */}
      <div className="downloads-domain-filter">
        <span className="downloads-domain-filter__label">Filter by domain:</span>
        <div className="topic-pills" style={{ margin: 0 }}>
          <button
            className="topic-pill"
            style={{
              background: activeDomain === 'all' ? 'var(--g-primary-darker)' : 'var(--g-bg-light)',
              color: activeDomain === 'all' ? '#fff' : 'var(--g-ink)',
              border: 'none',
              cursor: 'pointer',
              fontFamily: 'var(--font-body)',
            }}
            onClick={() => setActiveDomain('all')}
          >
            All Domains
          </button>
          {domains.map((d) => (
            <button
              key={d}
              className={`topic-pill topic-pill--${d}`}
              style={{
                cursor: 'pointer',
                border: 'none',
                fontFamily: 'var(--font-body)',
                opacity: activeDomain !== 'all' && activeDomain !== d ? 0.45 : 1,
                fontWeight: activeDomain === d ? 700 : undefined,
              }}
              onClick={() => setActiveDomain(activeDomain === d ? 'all' : d)}
            >
              {DOMAIN_LABELS[d] ?? d}
            </button>
          ))}
        </div>
      </div>

      {/* Export bar */}
      <div className="downloads-export-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
          <label htmlFor="dl-format" style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Format:
          </label>
          <select
            id="dl-format"
            value={format}
            onChange={(e) => setFormat(e.target.value as 'csv' | 'json' | 'xls')}
            style={{
              padding: 'var(--space-2) var(--space-3)',
              borderRadius: 'var(--radius-sm)',
              border: '2px solid var(--g-border)',
              fontFamily: 'var(--font-body)',
              fontSize: '0.9rem',
            }}
          >
            <option value="csv">CSV (comma-separated)</option>
            <option value="json">JSON</option>
            <option value="xls">Excel (XLS)</option>
          </select>
        </div>
        <button
          className="btn btn--primary"
          onClick={handleExport}
          disabled={exporting}
          style={{ opacity: exporting ? 0.6 : 1 }}
        >
          {exporting
            ? '⏳ Preparing download…'
            : `↓ Download ${filtered.length} indicator${filtered.length !== 1 ? 's' : ''} · ${filteredRowCount.toLocaleString()} rows`}
        </button>
      </div>

      {/* Data quality note */}
      <p style={{ fontSize: '0.82rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-4)', marginBottom: 0 }}>
        <strong>Data quality note:</strong> Data suppressed for groups with &lt;10 observations.
        Rate ratios unavailable when denominator is &lt;1%.
      </p>

      {/* Indicator table */}
      <div className="gov-table-wrap" style={{ marginTop: 'var(--space-6)' }}>
        <table className="gov-table">
          <thead>
            <tr>
              <th>Indicator</th>
              <th>Domain</th>
              <th>Rows</th>
              <th>Source ID</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((ind) => (
              <tr key={ind.id}>
                <td style={{ fontWeight: 600 }}>{formatLabel(ind.id)}</td>
                <td>
                  <span
                    className={`topic-pill topic-pill--${ind.domain}`}
                    style={{ display: 'inline-block', fontSize: '0.75rem', padding: '2px 8px' }}
                  >
                    {DOMAIN_LABELS[ind.domain] ?? ind.domain}
                  </span>
                </td>
                <td>{ind.rowCount}</td>
                <td>
                  <code style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>{ind.id}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Citation */}
      <div className="equity-gap-panel" style={{ marginTop: 'var(--space-8)' }}>
        <h3>Data Citation</h3>
        <p>
          Nebraska Equity Atlas. (2024–2026).{' '}
          <em>State of Black Nebraska: Canonical Indicators Dataset</em> [Data file]. PPRP Innovations.
          Retrieved from neequityatlas.com. Sources include U.S. Census Bureau (ACS 5-Year Estimates),
          Nebraska Department of Education (NSCAS, NAEP, Graduation Cohort), Nebraska DHHS, Bureau of
          Labor Statistics (LAUS), HUD Point-in-Time Count, NIBRS/UCR, and additional state and federal
          sources. Geography: Nebraska statewide.
        </p>
      </div>
    </div>
  );
}
