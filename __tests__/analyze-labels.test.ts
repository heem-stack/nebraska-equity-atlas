/**
 * Round 9 (F1): ONE label source for every indicator id a tool can print. Every county / city series (LOCAL_SERIES) resolves to a
 * reader label: the labels file first (the wording the statewide cards use), the registry label of the series as the guaranteed fallback.
 * No id may reach the screen as a humanised raw id ("Acs5 2024.unemployment rate").
 */
import fs from 'fs';
import path from 'path';
import { LOCAL_SERIES, LOCAL_ANALYZE_IDS } from '@/lib/analyze-geo-shard';
import { indicatorLabel, INDICATOR_LABELS, LOCAL_ID_LABELS } from '@/lib/analyze-labels';
import { findRawIdText } from './support/table-checks';

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const registry = readJson('indicator_registry.json').indicators as Record<string, { label: string }>;
const toolData = readJson('analyze_tools_data.json') as Record<string, { canonical?: Array<{ indicator_id: string; label?: string }> }>;

describe('indicatorLabel: the one label source', () => {
  it('names the county / city unemployment series (the F1 id) "Unemployment Rate"', () => {
    expect(indicatorLabel('acs5_2024.unemployment_rate')).toBe('Unemployment Rate (%)');
  });

  it('every county / city series id the tools read has a label', () => {
    for (const id of LOCAL_ANALYZE_IDS) {
      const label = indicatorLabel(id);
      expect(label).toBeTruthy();
      expect(findRawIdText(label!)).toEqual([]);
    }
  });

  it('every county / city series carries the registry label of its shard series (the registry is too large to ship to the browser)', () => {
    for (const s of LOCAL_SERIES) {
      expect(registry[s.shardId]).toBeDefined();
      expect(s.label).toBe(registry[s.shardId].label);
      for (const id of s.analyzeIds) expect(LOCAL_ID_LABELS[id]).toBe(s.label);
    }
  });

  it('a series with no entry in the labels file still gets its registry label, never a humanised id', () => {
    const saved = INDICATOR_LABELS['acs5_2024.unemployment_rate'];
    delete INDICATOR_LABELS['acs5_2024.unemployment_rate'];
    try {
      expect(indicatorLabel('acs5_2024.unemployment_rate')).toBe('Unemployment rate');
    } finally {
      INDICATOR_LABELS['acs5_2024.unemployment_rate'] = saved;
    }
  });

  it('every canonical tool indicator has a label', () => {
    for (const tool of Object.values(toolData)) {
      for (const c of tool.canonical ?? []) {
        const label = indicatorLabel(c.indicator_id, c.label);
        expect(label).toBeTruthy();
        expect(findRawIdText(label!)).toEqual([]);
      }
    }
  });

  it('returns null for an id nobody labelled, so the caller never prints it as text', () => {
    expect(indicatorLabel('some_unlabelled.id_here')).toBeNull();
  });
});

describe('findRawIdText', () => {
  it('flags humanised and raw ids', () => {
    expect(findRawIdText('Acs5 2024.unemployment rate (ACS 2020–2024)').length).toBeGreaterThan(0);
    expect(findRawIdText('Economics acs ne housing pre1940 share 2023').length).toBeGreaterThan(0);
    expect(findRawIdText('nea_civ_cps_voter_registered_pct').length).toBeGreaterThan(0);
  });
  it('leaves reader text alone', () => {
    expect(findRawIdText('Poverty Rate (ACS 2020–2024) 29.0% — 3.8x White, Geography: Douglas County, NE (local estimates).')).toEqual([]);
    expect(findRawIdText('Unemployment Rate (%), Median Household Income ($), 4.8% of the state')).toEqual([]);
  });
});
