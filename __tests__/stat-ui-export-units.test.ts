/**
 * stat-ui (statistical accuracy sweep): the Downloads unit column must say what the exported VALUE is.
 *  - 57 registry indicators store a 0-1 proportion (value 0.7454) and show it as 74.5%; the catalog called their unit "percent", so a CSV row read
 *    "0.7454, percent" (0.75%).
 *  - 36 indicators carry measure-level units that differ from the indicator's own (160 measures, e.g. KIDS COUNT "..._data_format_percent" under a "count"
 *    indicator); every row of those indicators got the indicator-level unit.
 */
import fs from 'fs';
import path from 'path';
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';
import { exportUnitText, applyExportUnits } from '@/lib/export-units';

const DATA = path.join(process.cwd(), 'public/data');
const registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);
const catalog = JSON.parse(fs.readFileSync(path.join(DATA, 'downloads_meta.json'), 'utf8')).indicators as Array<{ id: string; domain: string; unit?: string; unit_code?: string }>;

describe('exportUnitText', () => {
  it('a proportion is exported as "proportion (0 to 1)", never "percent"', () => {
    const prop = registry.ids().find((id) => registry.get(id)?.unit === 'proportion')!;
    expect(exportUnitText(registry.get(prop), 'percent')).toBe('proportion (0 to 1)');
  });
  it('uses the measure-level unit text when it differs from the indicator', () => {
    expect(exportUnitText(registry.get('kidscount_103', '103__data_format_percent'), 'count')).toBe('percent');
  });
  it('falls back to the catalog unit for an unregistered id', () => {
    expect(exportUnitText(undefined, 'dollars')).toBe('dollars');
    expect(exportUnitText(undefined, undefined)).toBe('');
  });
});

describe('applyExportUnits over the real catalog and registry', () => {
  it('no exported row of a proportion indicator says "percent"; every registry unit is stated per measure', () => {
    const rows = [] as Array<{ domain: string; indicator_id: string; measure: string; unit: string }>;
    for (const i of catalog) {
      const meta = registry.get(i.id);
      if (!meta) continue;
      rows.push({ domain: i.domain, indicator_id: i.id, measure: '', unit: i.unit ?? '' });
      for (const m of Object.keys(meta.measures ?? {})) rows.push({ domain: i.domain, indicator_id: i.id, measure: m, unit: i.unit ?? '' });
    }
    const out = applyExportUnits(rows, registry, new Map(catalog.map((i) => [`${i.domain}|${i.id}`, i.unit])));
    expect(out.length).toBe(rows.length);
    const bad = out.filter((r) => { const m = registry.get(r.indicator_id, r.measure || undefined)!; return m.unit === 'proportion' && r.unit !== 'proportion (0 to 1)'; });
    expect(bad.map((r) => `${r.indicator_id}|${r.measure}=${r.unit}`)).toEqual([]);
    // the text follows the merged (indicator + measure) unit; for a measure that keeps the indicator's unit it equals the registry's unitLabel
    const wrongMeasure = out.filter((r) => { const base = registry.get(r.indicator_id)!; const m = registry.get(r.indicator_id, r.measure || undefined)!; return m.unit !== 'proportion' && m.unit === base.unit && m.unitLabel && r.unit !== m.unitLabel; });
    expect(wrongMeasure.map((r) => `${r.indicator_id}|${r.measure}=${r.unit}`)).toEqual([]);
  });
});
