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

type IndicatorMeta = { id: string; domain: string; rowCount: number; name?: string; description?: string; vintage?: string; source?: string };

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

// D1: Race group definitions with label matching
const RACE_GROUPS = [
  { code: 'Black', label: 'Black/African American', match: (r: string) => /black|bla|^b$/i.test(r.trim()) },
  { code: 'White', label: 'White (Non-Hispanic)', match: (r: string) => /^white|wnh|whi|^w$/i.test(r.trim()) },
  { code: 'Hispanic', label: 'Hispanic/Latino', match: (r: string) => /hispanic|latino|his|^h$/i.test(r.trim()) },
  { code: 'Asian', label: 'Asian', match: (r: string) => /^asian|^asi|^a$/i.test(r.trim()) },
  { code: 'AIAN', label: 'AIAN', match: (r: string) => /aian|american.indian|^ai/i.test(r.trim()) },
  { code: 'NHPI', label: 'NHPI', match: (r: string) => /nhpi|pacific|^nh/i.test(r.trim()) },
  { code: 'Multiracial', label: 'Multiracial', match: (r: string) => /multi|two.or.more|^mr/i.test(r.trim()) },
  { code: 'Total', label: 'NE State Avg', match: (r: string) => r.trim() === '' || /^total$|^all.races$|^ne$|state.avg/i.test(r.trim()) },
] as const;

// D2: Geography file classification
function classifyFile(path: string): 'state' | 'county' | 'zip' | 'qct' | 'city' {
  if (path.includes('zcta')) return 'zip';
  if (path.includes('county')) return 'county';
  if (path.includes('tract')) return 'qct';
  if (path.includes('city')) return 'city';
  return 'state';
}

// Fixed domain per file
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

function crc32(data: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let j = 0; j < 8; j++) {
      if (crc & 1) crc = (crc >>> 1) ^ 0xEDB88320;
      else crc = crc >>> 1;
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createZip(files: Array<{ name: string; data: Uint8Array }>): Blob {
  const parts: Uint8Array[] = [];
  const centralDir: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const local = new Uint8Array(30 + nameBytes.length + file.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); lv.setUint16(10, 0, true); lv.setUint16(12, 0, true);
    lv.setUint32(14, crc32(file.data), true); lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true); lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
    local.set(nameBytes, 30); local.set(file.data, 30 + nameBytes.length);
    parts.push(local);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true); cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, 0, true);
    cv.setUint32(16, crc32(file.data), true); cv.setUint32(20, file.data.length, true);
    cv.setUint32(24, file.data.length, true); cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); cv.setUint16(32, 0, true); cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46); centralDir.push(cd);
    offset += local.length;
  }
  const cdSize = centralDir.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
  const all = [...parts, ...centralDir, eocd];
  const totalLen = all.reduce((s, a) => s + a.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const a of all) { result.set(a, pos); pos += a.length; }
  return new Blob([result], { type: 'application/zip' });
}

export default function DownloadsClient() {
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [meta, setMeta] = useState<DownloadsMeta | null>(null);
  const [activeDomain, setActiveDomain] = useState<string>('all');
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'json' | 'geojson' | 'shapefile' | 'pdf'>('csv');

  // D1: Race group filter — all selected by default
  const [selectedRaces, setSelectedRaces] = useState<string[]>(RACE_GROUPS.map(g => g.code));

  // D2: Geography filter
  const [geoFilter, setGeoFilter] = useState<'state' | 'county' | 'zip' | 'qct' | 'city'>('state');
  const [geoId, setGeoId] = useState('');

  // D11: Indicator search
  const [search, setSearch] = useState('');

  // D5: Pre-populate from URL params (indicator IDs, geo, race groups, domain)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const geo = params.get('geo');
    const geoIdParam = params.get('geo_id');
    const domainParam = params.get('domain');
    const raceParam = params.get('race_groups');
    if (geo && ['state', 'county', 'zip', 'qct', 'city'].includes(geo)) {
      setGeoFilter(geo as 'state' | 'county' | 'zip' | 'qct' | 'city');
    }
    if (geoIdParam) setGeoId(geoIdParam);
    if (domainParam) setActiveDomain(domainParam);
    if (raceParam) {
      const races = raceParam.split(',').filter(r => RACE_GROUPS.some(g => g.code === r));
      if (races.length) setSelectedRaces(races);
    }
  }, []);

  useEffect(() => {
    fetch('/data/downloads_meta.json')
      .then((r) => r.json())
      .then((raw: DownloadsMeta) => {
        // Filter out test/placeholder datasets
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
    let list = activeDomain === 'all'
      ? meta.indicators
      : meta.indicators.filter((i) => i.domain === activeDomain);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(i =>
        (i.name ?? formatLabel(i.id)).toLowerCase().includes(q) ||
        i.id.toLowerCase().includes(q) ||
        (i.description ?? '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [meta, activeDomain, search]);

  const filteredRowCount = useMemo(
    () => filtered.reduce((sum, i) => sum + i.rowCount, 0),
    [filtered],
  );

  function toggleRace(code: string) {
    setSelectedRaces(prev =>
      prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]
    );
  }

  async function handleExport() {
    if (!meta || exporting) return;
    setExporting(true);
    try {
      // D2: select files based on geography filter
      let filesToFetch: string[];
      if (activeDomain === 'all') {
        const all = new Set<string>(['/data/geo_indicators_health.json']);
        Object.values(meta.domainFiles).forEach((files) => files.forEach((f) => all.add(f)));
        filesToFetch = [...all].filter(f => classifyFile(f) === geoFilter || (geoFilter === 'state' && classifyFile(f) === 'state'));
      } else {
        const domainFiles = meta.domainFiles[activeDomain] ?? [];
        filesToFetch = domainFiles.filter(f => classifyFile(f) === geoFilter || (geoFilter === 'state' && classifyFile(f) === 'state'));
        // health domain uses the mixed health.json file for state-level
        if (geoFilter === 'state' && activeDomain === 'health' && !filesToFetch.includes('/data/geo_indicators_health.json')) {
          filesToFetch = ['/data/geo_indicators_health.json', ...filesToFetch];
        }
      }

      const results = await Promise.all(
        filesToFetch.map((file) =>
          fetch(file).then((r) => r.json()).then((rows: RawRow[]) => ({ file, rows }))
        )
      );

      let exportRows: ExportRow[] = [];
      for (const { file, rows } of results) {
        for (const row of rows) {
          const id = row.indicator_id ?? row.indicator ?? '';
          const domain = getRowDomain(file, id);
          if (activeDomain !== 'all' && domain !== activeDomain) continue;
          // D2: filter by specific geo_id if provided
          if (geoId && row.geo_code_long && !String(row.geo_code_long).startsWith(geoId)) continue;
          exportRows.push(mapRaw(row, domain));
        }
      }

      // D1: filter by selected race groups
      const allRacesSelected = selectedRaces.length === RACE_GROUPS.length;
      if (!allRacesSelected && selectedRaces.length > 0) {
        exportRows = exportRows.filter(r => {
          const rg = r.race_group;
          return RACE_GROUPS.some(g => selectedRaces.includes(g.code) && g.match(rg));
        });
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
      } else if (format === 'shapefile') {
        const headers = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year'];
        const rows = exportRows.map((r) =>
          [r.indicator_id, `"${r.indicator_name}"`, r.domain, r.geography_id, `"${r.race_group}"`, r.value ?? '', r.year].join(',')
        );
        const csvData = new TextEncoder().encode([headers.join(','), ...rows].join('\n'));
        const readmeData = new TextEncoder().encode(
          'Nebraska Equity Atlas — Shapefile Export\r\nThis ZIP contains the attribute table as CSV for use with GIS software.\r\nImport the CSV into QGIS or ArcGIS as a table layer.\r\nGeography IDs correspond to FIPS codes for the selected geography level.\r\n'
        );
        triggerDownload(
          createZip([
            { name: `nebraska-equity-atlas${suffix}.csv`, data: csvData },
            { name: 'README.txt', data: readmeData },
          ]),
          `nebraska-equity-atlas${suffix}.zip`
        );
      } else if (format === 'pdf') {
        const headers = ['Indicator ID', 'Indicator', 'Domain', 'Geography', 'Race Group', 'Value', 'Year'];
        const tableRows = exportRows.slice(0, 500).map(r =>
          `<tr><td>${r.indicator_id}</td><td>${r.indicator_name}</td><td>${r.domain}</td><td>${r.geography_id}</td><td>${r.race_group}</td><td>${r.value ?? '—'}</td><td>${r.year}</td></tr>`
        ).join('');
        const html = `<!DOCTYPE html><html><head><title>Nebraska Equity Atlas${suffix}</title><style>body{font-family:sans-serif;font-size:10px;margin:16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left}th{background:#1a3f5c;color:#fff}tr:nth-child(even){background:#f5f5f5}h2{font-size:14px;margin-bottom:4px}p{margin:4px 0 8px}button{padding:6px 12px;margin-bottom:12px;cursor:pointer}@media print{button{display:none}}</style></head><body><h2>Nebraska Equity Atlas — Data Report${suffix ? ` (${suffix})` : ''}</h2><p>Generated: ${new Date().toLocaleDateString()} · ${exportRows.length.toLocaleString()} records</p><button onclick="window.print()">Print / Save as PDF</button><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table>${exportRows.length > 500 ? `<p><em>Showing first 500 of ${exportRows.length.toLocaleString()} records. Download CSV for full dataset.</em></p>` : ''}</body></html>`;
        const win = window.open('', '_blank');
        if (win) { win.document.write(html); win.document.close(); }
      } else if (format === 'json') {
        triggerDownload(
          new Blob([JSON.stringify(exportRows, null, 2)], { type: 'application/json' }),
          `nebraska-equity-atlas${suffix}.json`
        );
      } else if (format === 'geojson') {
        // D4: GeoJSON — tabular data as FeatureCollection (geometry null; geography_id as property)
        const features = exportRows.map(r => ({
          type: 'Feature' as const,
          geometry: null,
          properties: {
            indicator_id: r.indicator_id,
            indicator_name: r.indicator_name,
            domain: r.domain,
            geography_id: r.geography_id,
            race_group: r.race_group,
            value: r.value,
            year: r.year,
          },
        }));
        triggerDownload(
          new Blob([JSON.stringify({ type: 'FeatureCollection', features }, null, 2)], { type: 'application/geo+json' }),
          `nebraska-equity-atlas${suffix}.geojson`
        );
      } else {
        // xlsx (SpreadsheetML)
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
          new Blob([xml], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=utf-8;' }),
          `nebraska-equity-atlas${suffix}.xlsx`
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

      {/* D2: Geography filter */}
      <div style={{ marginTop: 'var(--space-5)', display: 'flex', flexWrap: 'wrap', gap: 'var(--space-4)', alignItems: 'flex-end' }}>
        <div>
          <label htmlFor="dl-geo" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
            Geography level:
          </label>
          <select
            id="dl-geo"
            value={geoFilter}
            onChange={(e) => { setGeoFilter(e.target.value as 'state' | 'county' | 'zip' | 'qct' | 'city'); setGeoId(''); }}
            style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem' }}
          >
            <option value="state">State (Nebraska)</option>
            <option value="county">County (93 counties)</option>
            <option value="zip">ZIP / ZCTA</option>
            <option value="qct">Census Tract (QCT)</option>
            <option value="city">City / Place</option>
          </select>
        </div>
        {geoFilter !== 'state' && (
          <div>
            <label htmlFor="dl-geo-id" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
              {geoFilter === 'county' ? 'County FIPS (optional)' : geoFilter === 'zip' ? 'ZIP code (optional)' : geoFilter === 'city' ? 'City/Place name (optional)' : 'Tract GEOID (optional)'}:
            </label>
            <input
              id="dl-geo-id"
              type="text"
              value={geoId}
              onChange={(e) => setGeoId(e.target.value)}
              placeholder={geoFilter === 'county' ? 'e.g. 31055' : geoFilter === 'zip' ? 'e.g. 68104' : geoFilter === 'city' ? 'e.g. Omaha' : 'e.g. 31055...'}
              style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem', width: '160px' }}
            />
          </div>
        )}
      </div>

      {/* D1: Race group filter */}
      <div style={{ marginTop: 'var(--space-4)' }}>
        <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-2)' }}>
          Race / Ethnicity groups:
          <button
            onClick={() => setSelectedRaces(RACE_GROUPS.map(g => g.code))}
            style={{ marginLeft: 'var(--space-3)', fontSize: '0.78rem', color: 'var(--g-primary)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
          >
            All
          </button>
          <button
            onClick={() => setSelectedRaces([])}
            style={{ marginLeft: 'var(--space-2)', fontSize: '0.78rem', color: 'var(--g-ink-light)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
          >
            None
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
          {RACE_GROUPS.map(g => (
            <label key={g.code} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', cursor: 'pointer', padding: '4px 10px', borderRadius: '999px', border: '1.5px solid var(--g-border)', background: selectedRaces.includes(g.code) ? 'var(--g-primary)' : 'var(--g-bg-light)', color: selectedRaces.includes(g.code) ? '#fff' : 'var(--g-ink)' }}>
              <input
                type="checkbox"
                checked={selectedRaces.includes(g.code)}
                onChange={() => toggleRace(g.code)}
                style={{ position: 'absolute', opacity: 0, width: 0, height: 0 }}
              />
              {g.label}
            </label>
          ))}
        </div>
      </div>

      {/* Export bar */}
      <div className="downloads-export-bar" style={{ marginTop: 'var(--space-5)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
          <label htmlFor="dl-format" style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Format:
          </label>
          <select
            id="dl-format"
            value={format}
            onChange={(e) => setFormat(e.target.value as typeof format)}
            style={{
              padding: 'var(--space-2) var(--space-3)',
              borderRadius: 'var(--radius-sm)',
              border: '2px solid var(--g-border)',
              fontFamily: 'var(--font-body)',
              fontSize: '0.9rem',
            }}
          >
            <option value="csv">CSV (comma-separated)</option>
            <option value="xlsx">Excel (XLSX)</option>
            <option value="json">JSON</option>
            <option value="geojson">GeoJSON</option>
            <option value="shapefile">Shapefile (.zip)</option>
            <option value="pdf">PDF Report</option>
          </select>
        </div>
        <button
          className="btn btn--primary"
          onClick={handleExport}
          disabled={exporting || selectedRaces.length === 0}
          style={{ opacity: (exporting || selectedRaces.length === 0) ? 0.6 : 1 }}
        >
          {exporting
            ? '⏳ Preparing download…'
            : selectedRaces.length === 0
            ? 'Select at least one race group'
            : `↓ Download ${filtered.length} indicator${filtered.length !== 1 ? 's' : ''} · ${filteredRowCount.toLocaleString()} rows`}
        </button>
      </div>

      {/* Data quality note */}
      <p style={{ fontSize: '0.82rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-4)', marginBottom: 0 }}>
        <strong>Data quality note:</strong> Data suppressed for groups with &lt;10 observations.
        Rate ratios unavailable when denominator is &lt;1%.
        {geoFilter !== 'state' && (
          <> Geography filter applied: <strong>{geoFilter}</strong>{geoId ? ` — ID: ${geoId}` : ' (all)'}.</>
        )}
      </p>

      {/* D11: Indicator search */}
      <div style={{ marginTop: 'var(--space-5)' }}>
        <label htmlFor="dl-search" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
          Search indicators:
        </label>
        <input
          id="dl-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, ID, or description…"
          style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem', width: '100%', maxWidth: '480px' }}
        />
        {search && (
          <span style={{ marginLeft: 'var(--space-3)', fontSize: '0.82rem', color: 'var(--g-ink-light)' }}>
            {filtered.length} result{filtered.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Indicator table */}
      <div className="gov-table-wrap" style={{ marginTop: 'var(--space-6)' }}>
        <table className="gov-table">
          <thead>
            <tr>
              <th>Indicator</th>
              <th>Domain</th>
              <th>Source</th>
              <th>Data Vintage</th>
              <th>Rows</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((ind) => (
              <tr key={ind.id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{ind.name ?? formatLabel(ind.id)}</div>
                  {ind.description && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: '2px' }}>
                      {ind.description}
                    </div>
                  )}
                  <div style={{ fontSize: '0.75rem', color: 'var(--g-ink-light)', marginTop: '2px', fontFamily: 'monospace' }}>
                    {ind.id}
                  </div>
                </td>
                <td>
                  <span
                    className={`topic-pill topic-pill--${ind.domain}`}
                    style={{ display: 'inline-block', fontSize: '0.75rem', padding: '2px 8px' }}
                  >
                    {DOMAIN_LABELS[ind.domain] ?? ind.domain}
                  </span>
                </td>
                <td style={{ fontSize: '0.82rem' }}>{ind.source ?? '—'}</td>
                <td style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>{ind.vintage ?? '—'}</td>
                <td>{ind.rowCount > 0 ? ind.rowCount.toLocaleString() : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* D9: Canonical bulk download links */}
      <div className="equity-gap-panel" style={{ marginTop: 'var(--space-8)' }}>
        <h3>Canonical Bulk Downloads</h3>
        <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: 'var(--space-4)' }}>
          Pre-built exports of the full Nebraska Equity Atlas dataset, regenerated quarterly.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <span style={{ fontSize: '1.25rem' }}>🦆</span>
            <div style={{ flex: 1 }}>
              <strong>sobn.duckdb</strong> — Full analytical database snapshot
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>DuckDB format · All 380+ indicators · All geographies · All race groups</div>
            </div>
            <a href="/data/sobn.duckdb" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <span style={{ fontSize: '1.25rem' }}>📊</span>
            <div style={{ flex: 1 }}>
              <strong>canonical_extended_allrace.csv</strong> — All-race statewide canonical indicators
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>CSV format · Black/White/Hispanic/Asian/AIAN statewide values · Best for disparity analysis</div>
            </div>
            <a href="/data/canonical_extended_allrace.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <span style={{ fontSize: '1.25rem' }}>🗺️</span>
            <div style={{ flex: 1 }}>
              <strong>geo_indicators_zcta_comprehensive.json</strong> — ZCTA ZIP-level equity indicators
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · 592 Nebraska ZCTAs · Equity gap scores + key indicators</div>
            </div>
            <a href="/data/geo_indicators_zcta_comprehensive.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
        </div>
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
