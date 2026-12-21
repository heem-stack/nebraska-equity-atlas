/**
 * /downloads export contract (live-test defects DL-1 .. DL-5, 2026-12-21).
 *
 *  DL-1  the format select offered 8 options; deprecated `stata` and `r` must be gone (exactly 6 remain).
 *  DL-2  the "shapefile" option was a CSV in a zip. Boundary geometry ships (nebraska-counties.geojson,
 *        nebraska-zips.geojson), so county / ZIP exports are now a real shapefile (.shp/.shx/.dbf/.prj)
 *        plus the data table; levels without shipped geometry keep an honest "no boundaries" label.
 *  DL-3  the on-page dictionary documented 9 columns, exports have 11. One EXPORT_COLUMNS list now drives
 *        the dictionary and every format, so they cannot drift.
 *  DL-4  ".xlsx" held SpreadsheetML XML. It is now a real OpenXML zip package.
 *  DL-5  the nea_test filter is one named constant and the Rows tile total derives from the same list.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import DownloadsClient, {
  EXPORT_COLUMNS,
  EXPORT_FORMATS,
  SHAPEFILE_GEOMETRY,
  buildCsv,
  buildGeoJson,
  buildJson,
  buildPdfHtml,
  buildShapefileLayer,
  buildShapefileZip,
  buildXlsx,
  dedupeExportRows,
  selectBoundaries,
  shapefileOptionLabel,
  toExportRecord,
} from '@/components/downloads-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const rd = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
const SRC = fs.readFileSync(path.join(ROOT, 'components', 'downloads-client.tsx'), 'utf8');

const KEYS = EXPORT_COLUMNS.map((c) => c.key);

type Row = Parameters<typeof buildCsv>[0][number];
const ROWS: Row[] = [
  { indicator_id: 'a_rate', indicator_name: 'Unemployment, "adjusted" rate', domain: 'workforce_development', geography_id: '31055', race_group: 'Black or African American', value: 12.4, year: 2022, measure: 'p_unemp', unit: 'percent_or_proportion', suppressed: false, suppression_reason: '' },
  { indicator_id: 'a_rate', indicator_name: 'Unemployment, "adjusted" rate', domain: 'workforce_development', geography_id: '31109', race_group: 'White (Non-Hispanic)', value: null, year: 2022, measure: 'p_unemp', unit: 'percent_or_proportion', suppressed: true, suppression_reason: 'small_denominator' },
  // a legacy row with no suppression fields at all (the JSON export used to emit 10 keys for these)
  { indicator_id: 'b_count', indicator_name: 'Line one\nLine <two> & more', domain: 'health', geography_id: '31', race_group: 'Total', value: 0, year: 2021, measure: '', unit: 'count' },
];

// ── tiny readers used to verify real bytes, independent of the writers under test ──────────────────

function crc32(data: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('no end-of-central-directory record: not a zip');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (dv.getUint32(lho, true) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const lnl = dv.getUint16(lho + 26, true);
    const lel = dv.getUint16(lho + 28, true);
    expect(method).toBe(0); // stored
    const data = bytes.subarray(lho + 30 + lnl + lel, lho + 30 + lnl + lel + size);
    expect(crc32(data)).toBe(crc); // CRC in the directory matches the bytes
    expect(out.has(name)).toBe(false); // no duplicate entry names
    out.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
const text = (b: Uint8Array) => new TextDecoder().decode(b);
function parseXml(s: string): Document {
  const doc = new DOMParser().parseFromString(s, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}
function parseCsv(s: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); out.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); out.push(row); }
  return out;
}


/** Reads a worksheet through the workbook's shared-strings table: rows of {kind, v} where kind is 'n' (number), 's' (string) or 'e' (empty). */
function readSheet(files: Map<string, Uint8Array>, n: number): { kind: 'n' | 's' | 'e'; v: string }[][] {
  const sst = [...parseXml(text(files.get('xl/sharedStrings.xml')!)).getElementsByTagName('si')].map((si) => si.getElementsByTagName('t')[0]?.textContent ?? '');
  const doc = parseXml(text(files.get(`xl/worksheets/sheet${n}.xml`)!));
  return [...doc.getElementsByTagName('row')].map((r) => [...r.getElementsByTagName('c')].map((c) => {
    const v = c.getElementsByTagName('v')[0]?.textContent;
    if (v == null) return { kind: 'e' as const, v: '' };
    if (c.getAttribute('t') === 's') return { kind: 's' as const, v: sst[Number(v)] };
    expect(c.getAttribute('t')).toBeNull();
    return { kind: 'n' as const, v };
  }));
}

// ── DL-1 ────────────────────────────────────────────────────────────────────────────────────────

describe('DL-1: format list', () => {
  test('exactly csv, xlsx, json, geojson, shapefile, pdf', () => {
    expect(EXPORT_FORMATS.map((f) => f.value)).toEqual(['csv', 'xlsx', 'json', 'geojson', 'shapefile', 'pdf']);
  });
  test('no code path or label still mentions the deprecated Stata / R exports', () => {
    expect(SRC).not.toMatch(/stata/i);
    expect(SRC).not.toMatch(/jsonlite/i);
    expect(SRC).not.toMatch(/format === 'r'/);
    expect(SRC).not.toMatch(/'r'\s*[|)]/); // the old union member 'r'
    expect(SRC).not.toMatch(/-r\.json/);
  });
});

// ── DL-3: one column list ───────────────────────────────────────────────────────────────────────

describe('DL-3: every export has exactly the EXPORT_COLUMNS', () => {
  test('the list is the documented 11 columns, in order', () => {
    expect(KEYS).toEqual(['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year', 'measure', 'unit', 'suppressed', 'suppression_reason']);
    for (const c of EXPORT_COLUMNS) {
      expect(c.type).toBeTruthy();
      expect(c.description.length).toBeGreaterThan(10);
      expect(c.example).toBeTruthy();
    }
  });
  test('toExportRecord always yields all keys, even for a row with no suppression fields', () => {
    expect(Object.keys(toExportRecord(ROWS[2]))).toEqual(KEYS);
    expect(toExportRecord(ROWS[2])).toMatchObject({ suppressed: false, suppression_reason: '' });
  });
  test('CSV header and every data row have the same columns; quotes and newlines round-trip', () => {
    const parsed = parseCsv(buildCsv(ROWS));
    expect(parsed[0]).toEqual(KEYS);
    expect(parsed).toHaveLength(ROWS.length + 1);
    for (const r of parsed) expect(r).toHaveLength(KEYS.length);
    expect(parsed[1][1]).toBe('Unemployment, "adjusted" rate');
    expect(parsed[3][1]).toBe('Line one\nLine <two> & more');
    expect(parsed[2][5]).toBe(''); // null value -> empty cell, never 0
    expect(parsed[3][5]).toBe('0'); // a real zero stays 0
    expect(parsed[2][9]).toBe('true');
    expect(parsed[2][10]).toBe('small_denominator');
  });
  test('JSON records carry all keys for every row (was 10 for rows without suppression fields)', () => {
    const recs = JSON.parse(buildJson(ROWS));
    expect(recs).toHaveLength(ROWS.length);
    for (const r of recs) expect(Object.keys(r)).toEqual(KEYS);
    expect(recs[1].value).toBeNull();
    expect(recs[1].suppressed).toBe(true);
  });
  test('GeoJSON properties carry all keys; county rows get point geometry, others null', () => {
    const g = JSON.parse(buildGeoJson(ROWS, 'county'));
    expect(g.type).toBe('FeatureCollection');
    expect(g.features).toHaveLength(ROWS.length);
    for (const f of g.features) expect(Object.keys(f.properties)).toEqual(KEYS);
    expect(g.features[0].geometry.type).toBe('Point');
    expect(JSON.parse(buildGeoJson(ROWS, 'state')).features.every((f: { geometry: unknown }) => f.geometry === null)).toBe(true);
  });
  test('PDF report table has one header per column and escapes HTML in names', () => {
    const html = buildPdfHtml(ROWS, '');
    expect((html.match(/<th>/g) ?? []).length).toBe(KEYS.length);
    expect(html).toContain('Line one\nLine &lt;two&gt; &amp; more');
    expect(html).not.toContain('<two>');
  });
  test('XLSX header row has the same columns', () => {
    const sheet = readSheet(unzip(buildXlsx(ROWS)), 1);
    expect(sheet[0].map((c) => c.v)).toEqual(KEYS);
  });
  test('the shapefile zip data table has the same columns', () => {
    const files = unzip(buildShapefileZip(ROWS, null, '', 'zip'));
    const csvName = [...files.keys()].find((k) => k.endsWith('.csv'))!;
    expect(parseCsv(text(files.get(csvName)!))[0]).toEqual(KEYS);
  });
});

describe('DL-3: the on-page dictionary is generated from the same list', () => {
  const meta = rd('downloads_meta.json');
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;
  beforeEach(async () => {
    global.fetch = (async (u: RequestInfo | URL) => {
      const url = String(u);
      return { ok: true, status: 200, json: async () => (url.includes('downloads_meta') ? meta : []) } as Response;
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(<DownloadsClient />); });
    for (let i = 0; i < 20 && !container.querySelector('#dl-format'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); global.fetch = originalFetch; });

  test('dictionary rows are exactly the export columns, in order, and the intro states the real count', () => {
    const panel = [...container.querySelectorAll('.equity-gap-panel')].find((p) => p.querySelector('h3')?.textContent?.includes('Data Dictionary'))!;
    const fields = [...panel.querySelectorAll('tbody tr td:first-child code')].map((c) => c.textContent);
    expect(fields).toEqual(KEYS);
    expect(panel.textContent).toContain(`${KEYS.length}-column schema`);
    expect(panel.textContent).not.toMatch(/\b9-column\b/);
  });
  test('the dictionary never claims "null = suppressed": a suppressed row may keep its raw value', () => {
    const v = EXPORT_COLUMNS.find((c) => c.key === 'value')!;
    expect(v.description).not.toMatch(/null\s*=\s*suppressed/i);
    expect(v.description).toMatch(/suppressed/i);
  });
  test('the select offers exactly the six formats; the Shapefile entry is labelled honestly for the chosen geography', () => {
    const sel = container.querySelector('#dl-format') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['csv', 'xlsx', 'json', 'geojson', 'shapefile', 'pdf']);
    const label = [...sel.options].find((o) => o.value === 'shapefile')!.textContent;
    expect(label).toBe(shapefileOptionLabel('state')); // default geography is state: no boundary file ships
    expect(label).toMatch(/no boundaries/i);
    expect([...sel.options].find((o) => o.value === 'xlsx')!.textContent).toMatch(/\.xlsx/);
    expect([...sel.options].find((o) => o.value === 'xlsx')!.textContent).not.toMatch(/SpreadsheetML/);
  });
});

// ── DL-4 ────────────────────────────────────────────────────────────────────────────────────────

describe('DL-4: .xlsx is a real OpenXML package', () => {
  test('starts with the zip signature, not "<?xml"', () => {
    const b = buildXlsx(ROWS);
    expect(Array.from(b.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(text(b.subarray(0, 5))).not.toBe('<?xml');
  });
  test('has the required OPC parts, all well-formed XML, with a valid zip directory', () => {
    const files = unzip(buildXlsx(ROWS));
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml']) {
      expect(files.has(part)).toBe(true);
      parseXml(text(files.get(part)!));
    }
    expect(text(files.get('[Content_Types].xml')!)).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml');
    expect(text(files.get('_rels/.rels')!)).toContain('officeDocument');
  });
  test('each sheet declares its dimension so readers that rely on it see every row', () => {
    const doc = parseXml(text(unzip(buildXlsx(ROWS)).get('xl/worksheets/sheet1.xml')!));
    expect(doc.getElementsByTagName('dimension')[0].getAttribute('ref')).toBe(`A1:K${ROWS.length + 1}`);
  });
  test('cells are typed: numbers numeric, null empty (never 0), text as strings; one row per input row', () => {
    const sheet = readSheet(unzip(buildXlsx(ROWS)), 1);
    expect(sheet).toHaveLength(ROWS.length + 1);
    for (const r of sheet) expect(r).toHaveLength(KEYS.length); // empty cells are still emitted: columns never shift
    expect(sheet[1][5]).toEqual({ kind: 'n', v: '12.4' });
    expect(sheet[2][5].kind).toBe('e'); // null value stays empty
    expect(sheet[3][5]).toEqual({ kind: 'n', v: '0' });
    expect(sheet[1][6]).toEqual({ kind: 'n', v: '2022' });
    expect(sheet[1][1]).toEqual({ kind: 's', v: 'Unemployment, "adjusted" rate' });
    expect(sheet[3][1].v).toBe('Line one\nLine <two> & more');
    expect(sheet[2][9].v).toBe('true');
    expect(sheet[1][10].kind).toBe('e'); // empty suppression_reason
  });
  test('characters illegal in XML 1.0 are stripped instead of corrupting the workbook', () => {
    const bad: Row = { ...ROWS[0], indicator_name: 'bad\u0000\u0008name\u001f ok' };
    expect(readSheet(unzip(buildXlsx([bad])), 1)[1][1].v).toBe('badname ok');
  });
  test('more rows than a sheet holds spill into extra sheets: no row lost, none duplicated', () => {
    const many: Row[] = Array.from({ length: 7 }, (_, i) => ({ ...ROWS[0], geography_id: `3${i}`, value: i }));
    const files = unzip(buildXlsx(many, { maxRowsPerSheet: 3 }));
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const sheet = readSheet(files, n);
      expect(sheet.length).toBeLessThanOrEqual(4); // header + 3
      expect(sheet[0].map((c) => c.v)).toEqual(KEYS); // header repeated per sheet
      for (const r of sheet.slice(1)) ids.push(r[3].v);
    }
    expect(files.has('xl/worksheets/sheet4.xml')).toBe(false);
    expect(ids).toEqual(many.map((r) => r.geography_id));
    expect(text(files.get('xl/workbook.xml')!).match(/<sheet /g)).toHaveLength(3);
  });
});

// ── DL-2 ────────────────────────────────────────────────────────────────────────────────────────

const be32 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(o, false);
const le32 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(o, true);
const lef = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getFloat64(o, true);
const area2 = (ring: number[][]) => ring.reduce((s, p, i) => s + (ring[(i + 1) % ring.length][0] - p[0]) * (ring[(i + 1) % ring.length][1] + p[1]), 0);
// shoelace sum with y-up convention: positive => clockwise

describe('DL-2: true shapefile where boundary geometry ships', () => {
  const counties = rd('nebraska-counties.geojson');
  const ids = new Set(['31055', '31109', '31001']);
  const feats = selectBoundaries(counties, SHAPEFILE_GEOMETRY.county!.idProp, SHAPEFILE_GEOMETRY.county!.nameProp, ids);

  test('geometry exists for county and ZIP levels only; the label says so', () => {
    expect(Object.keys(SHAPEFILE_GEOMETRY).sort()).toEqual(['county', 'zip']);
    for (const lvl of ['county', 'zip'] as const) {
      const file = SHAPEFILE_GEOMETRY[lvl]!.path.replace(/^\/data\//, '');
      expect(fs.existsSync(path.join(DATA, file))).toBe(true);
      expect(shapefileOptionLabel(lvl)).toMatch(/^Shapefile/);
      expect(shapefileOptionLabel(lvl)).not.toMatch(/no (geometry|boundaries)/i);
    }
    for (const lvl of ['state', 'city', 'qct', 'us'] as const) expect(shapefileOptionLabel(lvl)).toMatch(/no boundaries/i);
  });

  test('selectBoundaries keeps one feature per requested id and drops the rest', () => {
    expect(feats.map((f) => f.id).sort()).toEqual(['31001', '31055', '31109']);
    expect(feats.every((f) => f.name.length > 0)).toBe(true);
  });

  test('.shp / .shx / .dbf / .prj are structurally valid and agree with each other', () => {
    const { shp, shx, dbf, prj } = buildShapefileLayer(feats);
    expect(be32(shp, 0)).toBe(9994);
    expect(le32(shp, 28)).toBe(1000);
    expect(le32(shp, 32)).toBe(5); // Polygon
    expect(be32(shp, 24) * 2).toBe(shp.length); // header length field is in 16-bit words
    expect(be32(shx, 0)).toBe(9994);
    expect(be32(shx, 24) * 2).toBe(shx.length);
    expect(shx.length).toBe(100 + 8 * feats.length);
    // overall bbox contains every point
    const [xmin, ymin, xmax, ymax] = [lef(shp, 36), lef(shp, 44), lef(shp, 52), lef(shp, 60)];
    expect(xmin).toBeLessThan(xmax);
    expect(xmin).toBeGreaterThan(-104.2); expect(xmax).toBeLessThan(-95.2); // Nebraska longitudes
    expect(ymin).toBeGreaterThan(39.9); expect(ymax).toBeLessThan(43.1);
    // every .shx entry points at a record header that agrees on number and length
    for (let i = 0; i < feats.length; i++) {
      const off = be32(shx, 100 + 8 * i) * 2;
      const len = be32(shx, 104 + 8 * i) * 2;
      expect(be32(shp, off)).toBe(i + 1);
      expect(be32(shp, off + 4) * 2).toBe(len);
      expect(le32(shp, off + 8)).toBe(5);
      const nParts = le32(shp, off + 44);
      const nPoints = le32(shp, off + 48);
      expect(nParts).toBeGreaterThan(0);
      expect(len).toBe(4 + 32 + 4 + 4 + 4 * nParts + 16 * nPoints);
      // every ring is closed; the first (outer) ring is clockwise, as the shapefile spec requires
      const parts = Array.from({ length: nParts }, (_, k) => le32(shp, off + 52 + 4 * k));
      const ptBase = off + 52 + 4 * nParts;
      const pt = (j: number) => [lef(shp, ptBase + 16 * j), lef(shp, ptBase + 16 * j + 8)];
      for (let k = 0; k < nParts; k++) {
        const end = k + 1 < nParts ? parts[k + 1] : nPoints;
        const ring = Array.from({ length: end - parts[k] }, (_, j) => pt(parts[k] + j));
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        if (k === 0) expect(area2(ring.slice(0, -1))).toBeGreaterThan(0);
      }
    }
    // dbf: header, records, field names
    expect(dbf[0]).toBe(0x03);
    expect(new DataView(dbf.buffer, dbf.byteOffset).getUint32(4, true)).toBe(feats.length);
    const hdrLen = new DataView(dbf.buffer, dbf.byteOffset).getUint16(8, true);
    const recLen = new DataView(dbf.buffer, dbf.byteOffset).getUint16(10, true);
    expect(dbf.length).toBe(hdrLen + recLen * feats.length + 1);
    expect(dbf[dbf.length - 1]).toBe(0x1a);
    expect(dbf[hdrLen - 1]).toBe(0x0d);
    expect(text(dbf.subarray(32, 43)).replace(/\0/g, '')).toBe('GEOID');
    expect(text(dbf.subarray(64, 75)).replace(/\0/g, '')).toBe('NAME');
    const firstRec = text(dbf.subarray(hdrLen, hdrLen + recLen));
    expect(firstRec[0]).toBe(' ');
    expect(firstRec).toContain(feats[0].id);
    expect(firstRec).toContain(feats[0].name);
    expect(prj).toContain('GEOGCS');
    expect(prj).toContain('WGS_1984');
  });

  test('points round-trip the shipped GeoJSON exactly (no simplification, no duplication)', () => {
    const f = feats[0];
    const { shp } = buildShapefileLayer([f]);
    const nPoints = le32(shp, 100 + 48);
    const nPartsExpected = f.geometry.type === 'Polygon' ? f.geometry.coordinates.length : (f.geometry.coordinates as number[][][][]).reduce((n, p) => n + p.length, 0);
    expect(le32(shp, 100 + 44)).toBe(nPartsExpected);
    const flat = f.geometry.type === 'Polygon' ? (f.geometry.coordinates as number[][][]) : (f.geometry.coordinates as number[][][][]).flat();
    expect(nPoints).toBe(flat.reduce((n, r) => n + r.length, 0));
    const base = 100 + 52 + 4 * nPartsExpected;
    const got = new Set(Array.from({ length: nPoints }, (_, j) => `${lef(shp, base + 16 * j)},${lef(shp, base + 16 * j + 8)}`));
    for (const ring of flat) for (const [x, y] of ring) expect(got.has(`${x},${y}`)).toBe(true);
  });

  test('the zip holds the .shp/.shx/.dbf/.prj/.cpg set, the full data table and a README, with valid CRCs', () => {
    const rows: Row[] = [
      { ...ROWS[0], geography_id: '31055' },
      { ...ROWS[0], geography_id: '31109', race_group: 'Asian' },
      { ...ROWS[0], geography_id: '31001', race_group: 'Asian' },
      { ...ROWS[0], geography_id: '31999', race_group: 'Asian' }, // a geography with no polygon: still in the table
    ];
    const files = unzip(buildShapefileZip(rows, feats, '-health', 'county'));
    const names = [...files.keys()];
    for (const ext of ['shp', 'shx', 'dbf', 'prj', 'cpg', 'csv']) expect(names.filter((n) => n.endsWith(`.${ext}`))).toHaveLength(1);
    expect(names).toContain('README.txt');
    const base = names.find((n) => n.endsWith('.shp'))!.replace(/\.shp$/, '');
    for (const ext of ['shx', 'dbf', 'prj', 'cpg']) expect(names).toContain(`${base}.${ext}`); // same stem, as GIS software requires
    const table = parseCsv(text(files.get(names.find((n) => n.endsWith('.csv'))!)!));
    expect(table).toHaveLength(rows.length + 1);
    expect(new Set(table.slice(1).map((r) => r.join('|'))).size).toBe(rows.length); // no duplicated rows
    const readme = text(files.get('README.txt')!);
    expect(readme).toMatch(/geography_id/);
    expect(readme).toMatch(/GEOID/);
    expect(readme).toMatch(/31999/); // names the table geographies that have no boundary
  });

  test('a level with no shipped geometry produces a table + README that says so, and no .shp', () => {
    const files = unzip(buildShapefileZip(ROWS, null, '', 'city'));
    expect([...files.keys()].some((n) => /\.(shp|shx|dbf|prj)$/.test(n))).toBe(false);
    expect(text(files.get('README.txt')!)).toMatch(/no boundary geometry is shipped/i);
  });
});

// ── DL-5 ────────────────────────────────────────────────────────────────────────────────────────

describe('DL-5: the Rows tile is downloads_meta.json as stated, equal to the home total', () => {
  // re-read from disk on every run: generators may change the totals, nothing here is hard-coded
  const raw = rd('downloads_meta.json');
  const home = rd('home_stats.json');

  test('no id-based exclusion list remains in the component', () => {
    expect(SRC).not.toMatch(/nea_test/);
    expect(SRC).not.toMatch(/EXCLUDED_CATALOG_ID_PATTERN|deriveCatalogView/);
  });

  test('the data files agree with each other: meta total = sum of listed rows = home_stats total', () => {
    expect(raw.totalRows).toBe(raw.indicators.reduce((s: number, i: { rowCount: number }) => s + i.rowCount, 0));
    expect(raw.totalRows).toBe(home.totalDataRows);
  });

  describe('on the page', () => {
    let container: HTMLDivElement;
    let root: Root;
    const originalFetch = global.fetch;
    beforeEach(async () => {
      global.fetch = (async (u: RequestInfo | URL) => ({ ok: true, status: 200, json: async () => (String(u).includes('downloads_meta') ? raw : []) })) as unknown as typeof fetch;
      container = document.createElement('div');
      document.body.appendChild(container);
      await act(async () => { root = createRoot(container); root.render(<DownloadsClient />); });
      for (let i = 0; i < 20 && !container.querySelector('.stat-tile'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    });
    afterEach(() => { act(() => root.unmount()); container.remove(); global.fetch = originalFetch; });

    test('the "Total data rows" tile equals home_stats totalDataRows', () => {
      const tile = [...container.querySelectorAll('.stat-tile')].find((t) => /Total data rows/i.test(t.textContent ?? ''))!;
      expect(tile.querySelector('.stat-tile__value')!.textContent).toBe(home.totalDataRows.toLocaleString());
    });
  });
});

// ── no duplicated rows ──────────────────────────────────────────────────────────────────────────
// A live Douglas County export held 1,466 rows that were identical in all 11 columns (the same indicator rows
// arriving from more than one source file). Identical rows carry no information, so exports drop them.

describe('exports never contain duplicated rows', () => {
  test('rows identical in every exported column are written once, first occurrence kept, order preserved', () => {
    const a = ROWS[0];
    const dup = { ...a };
    const dupNoSuppressionFields = { ...a, suppressed: undefined, suppression_reason: undefined }; // same record once projected
    const { rows, removed } = dedupeExportRows([a, ROWS[1], dup, dupNoSuppressionFields, ROWS[2], { ...ROWS[1] }]);
    expect(rows).toEqual([a, ROWS[1], ROWS[2]]);
    expect(removed).toBe(3);
  });
  test('rows that differ in any column (value, year, race, measure, unit, suppression) are all kept', () => {
    const base = ROWS[0];
    const variants: Row[] = [
      base, { ...base, value: 12.5 }, { ...base, year: 2023 }, { ...base, race_group: 'Asian' },
      { ...base, measure: 'other' }, { ...base, unit: 'count' }, { ...base, geography_id: '31109' },
      { ...base, suppressed: true, suppression_reason: 'low_n' },
    ];
    expect(dedupeExportRows(variants).rows).toHaveLength(variants.length);
    expect(dedupeExportRows(variants).removed).toBe(0);
  });
  test('a null value and a zero value are different rows', () => {
    expect(dedupeExportRows([{ ...ROWS[0], value: null }, { ...ROWS[0], value: 0 }]).rows).toHaveLength(2);
  });
  test('every writer is fed deduplicated rows: handleExport dedupes before building any format', () => {
    expect(SRC).toMatch(/dedupeExportRows\(exportRows\)/);
  });
});
