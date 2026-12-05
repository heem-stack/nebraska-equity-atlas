'use client'

import { useState, useMemo } from 'react';
import type { IndicatorRow } from '@/lib/types';

const DOMAIN_LABELS: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  population: 'Population',
  civic: 'Civic',
};

const DOMAIN_ORDER = ['economics', 'education', 'health', 'housing', 'social_justice', 'population', 'civic'];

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

interface Props {
  data: IndicatorRow[];
}

export default function DownloadsClient({ data }: Props) {
  const [activeDomain, setActiveDomain] = useState<string>('all');
  const [format, setFormat] = useState<'csv' | 'json' | 'xls'>('csv');

  const domains = useMemo(() => {
    const d = new Set<string>();
    data.forEach((r) => d.add(r.domain));
    return DOMAIN_ORDER.filter((dom) => d.has(dom));
  }, [data]);

  const indicators = useMemo(() => {
    const seen = new Set<string>();
    const counts: Record<string, number> = {};
    const domainMap: Record<string, string> = {};
    data.forEach((r) => {
      seen.add(r.indicator_id);
      domainMap[r.indicator_id] = r.domain;
      counts[r.indicator_id] = (counts[r.indicator_id] ?? 0) + 1;
    });
    return [...seen].sort().map((id) => ({
      id,
      domain: domainMap[id] ?? '',
      rowCount: counts[id] ?? 0,
    }));
  }, [data]);

  const filtered = useMemo(
    () => (activeDomain === 'all' ? indicators : indicators.filter((i) => i.domain === activeDomain)),
    [indicators, activeDomain],
  );

  const filteredRows = useMemo(
    () => (activeDomain === 'all' ? data : data.filter((r) => r.domain === activeDomain)),
    [data, activeDomain],
  );

  function handleExport() {
    const suffix = activeDomain !== 'all' ? `-${activeDomain}` : '';
    if (format === 'csv') {
      const headers = ['indicator_id', 'domain', 'geography_id', 'race_group', 'value', 'year'];
      const rows = filteredRows.map((r) =>
        [r.indicator_id, r.domain, r.geography_id, `"${r.race_group}"`, r.value ?? '', r.year].join(','),
      );
      const csv = [headers.join(','), ...rows].join('\n');
      triggerDownload(new Blob([csv], { type: 'text/csv' }), `nebraska-equity-atlas${suffix}.csv`);
    } else if (format === 'json') {
      const json = JSON.stringify(filteredRows, null, 2);
      triggerDownload(
        new Blob([json], { type: 'application/json' }),
        `nebraska-equity-atlas${suffix}.json`,
      );
    } else {
      const escXml = (s: string | number | null) => {
        if (s === null || s === undefined) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      };
      const cols: (keyof IndicatorRow)[] = ['indicator_id', 'domain', 'geography_id', 'race_group', 'value', 'year'];
      const headerRow = `<Row>${cols.map((c) => `<Cell><Data ss:Type="String">${escXml(c)}</Data></Cell>`).join('')}</Row>`;
      const dataRows = filteredRows.map((r) =>
        `<Row>${cols.map((c) => {
          const val = r[c];
          const type = typeof val === 'number' ? 'Number' : 'String';
          return `<Cell><Data ss:Type="${type}">${escXml(val as string | number | null)}</Data></Cell>`;
        }).join('')}</Row>`,
      ).join('');
      const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Nebraska Equity Atlas"><Table>${headerRow}${dataRows}</Table></Worksheet></Workbook>`;
      triggerDownload(
        new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
        `nebraska-equity-atlas${suffix}.xls`,
      );
    }
  }

  return (
    <div className="container" style={{ padding: 'var(--space-8) var(--space-4)' }}>
      {/* Summary tiles */}
      <div className="stat-tiles">
        <div className="stat-tile">
          <div className="stat-tile__value">{indicators.length}</div>
          <div className="stat-tile__label">Indicators available</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">{data.length.toLocaleString()}</div>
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
              background: activeDomain === 'all' ? 'var(--color-navy)' : 'var(--color-bg-light)',
              color: activeDomain === 'all' ? '#fff' : 'var(--color-ink)',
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
              border: '2px solid var(--color-border)',
              fontFamily: 'var(--font-body)',
              fontSize: '0.9rem',
            }}
          >
            <option value="csv">CSV (comma-separated)</option>
            <option value="json">JSON</option>
            <option value="xls">Excel (XLS)</option>
          </select>
        </div>
        <button className="btn btn--primary" onClick={handleExport}>
          ↓ Download {filtered.length} indicator{filtered.length !== 1 ? 's' : ''} &nbsp;·&nbsp;{' '}
          {filteredRows.length.toLocaleString()} rows
        </button>
      </div>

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
                  <code style={{ fontSize: '0.78rem', color: 'var(--color-ink-light)' }}>{ind.id}</code>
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
