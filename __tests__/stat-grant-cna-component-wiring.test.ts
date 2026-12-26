/**
 * stat-grant-cna: the Grant Builder component is wired to the verified helpers (lib/grant-builder-text.ts, lib/grant-builder-gaps.ts).
 * Each assertion fails on the component as it shipped: a ZIP was called a Qualified Census Tract from a county guess, parseFloat("abc")
 * printed "NaN%", the typed "1,847 tracked bills" was printed, a statewide figure was not marked as statewide, and two descriptive
 * measures (public-transit commuting, female-householder households) were judged "lower is better" against the registry.
 */
import fs from 'fs';
import path from 'path';
import { legacyIndicatorIds } from '../components/grant-builder-client';

const src = fs.readFileSync(path.resolve(__dirname, '..', 'components', 'grant-builder-client.tsx'), 'utf8');

describe('grant-builder-client.tsx wiring (stat-grant-cna)', () => {
  test('QCT: no ZIP is declared a QCT, and no county is guessed from a ZIP number range', () => {
    expect(src).toContain('qctStatement(');
    expect(src).not.toMatch(/is a Qualified Census Tract \(/);
    expect(src).not.toMatch(/IS A QUALIFIED CENSUS TRACT/);
    expect(src).not.toMatch(/getCountyFipsFromZip/);
    expect(src).not.toMatch(/ELIGIBLE — Qualified Census Tract/);
    expect(src).not.toMatch(/NOT ELIGIBLE — Not a QCT/);
  });
  test('LMI percentage: only a number from 0 to 100 reaches the text', () => {
    expect(src).not.toMatch(/parseFloat\(lmiManual\)/);
    expect(src).toContain('parseLmiPercent(lmiManual)');
  });
  test('no typed bill count in Section D', () => {
    expect(src).not.toMatch(/1,847/);
    expect(src).toContain("from '@/lib/grant-builder-text'");
  });
  test('the key figure and every Word Section C line name their geography', () => {
    expect(src).toContain('formatKeyFigureLine(');
    expect(src).toMatch(/formatGapLine\(g, i \+ 1, target, reference, registry, loc\)/);
  });
  test('Section F labels non-HP2030 benchmarks as such and never cuts a description at a character count', () => {
    expect(src).toContain('benchmarkTargetText(');
    expect(src).not.toContain('equity_gap_by_zcta.json');
    expect(src).toContain('zcta_black_population_concentration.json');
    expect(src).not.toMatch(/description\.substring\(0, 90\)/);
    expect(src).not.toMatch(/HP2030 target \(\{m\.entry\.year\}\)/);
  });
  test('no REI score, tier or rank is printed by the Grant Builder or the CNA (stat-rei: only rated rows may ever print one, via lib/rei-tier.ts)', () => {
    const cna = fs.readFileSync(path.resolve(__dirname, '..', 'components', 'cna-client.tsx'), 'utf8') + fs.readFileSync(path.resolve(__dirname, '..', 'components', 'cna-guards.ts'), 'utf8');
    for (const text of [src, cna]) {
      expect(text).not.toMatch(/rei_scores|findReiRow|reiTier|REI score of/);
    }
  });
  test('the generated document carries the reliability legend, and the ranked gaps are gated by it (reliability standard)', () => {
    expect(src).toContain('RELIABILITY_LEGEND');
    const gaps = fs.readFileSync(path.resolve(__dirname, '..', 'lib', 'grant-builder-gaps.ts'), 'utf8');
    expect(gaps).toContain('cellIsDerivable(');
    expect(gaps).toContain('isGapRatioUsable(');
    const raceYear = fs.readFileSync(path.resolve(__dirname, '..', 'lib', 'grant-builder-race-year.ts'), 'utf8');
    expect(raceYear).toContain('classifyGapCell('); // every cell with a margin of error is rated by the full classifier, as the gaps are
  });
  test('legacy gap loops use one ratio band', () => {
    expect(src).not.toMatch(/rr <= 0 \|\| rr >= 100/);
    expect(src).not.toMatch(/rr <= 0 \|\| rr >= 20/);
    expect(src).toContain('legacyGapRatio(');
  });
  test('descriptive measures the registry refuses to judge are not wired as gaps', () => {
    const ids = legacyIndicatorIds();
    expect(ids).not.toContain('acs5_2024.public_transit_commute');
    expect(ids).not.toContain('acs5_2024.female_householder_no_spouse_households');
    expect(src).not.toMatch(/acs5_2024\.public_transit_commute/);
    expect(src).not.toMatch(/acs5_2024\.female_householder_no_spouse_households/);
  });
  test('every geography shard (state, county, place, ZIP, tract) is read through the generic parts loader, never fetched whole by URL (a missing part is unavailable, not no data)', () => {
    const cna = fs.readFileSync(path.resolve(__dirname, '..', 'components', 'cna-client.tsx'), 'utf8');
    // Grant Builder: one loader call for every level, allowing the one case that means "no shard" (404 on the core); one fetcher so the manifest is asked for once per level
    expect(src).toMatch(/loadGeoRowsDetailed\(timedShardFetcher, level, id, \{ allowMissingCore: true \}\)/);
    expect(src).toMatch(/const timedShardFetcher = /);
    expect(src).toMatch(/return fetchGeoRowsDetailed\('state', '31'\)/);
    expect(src).not.toMatch(/\bdecodeShard\(|\bshardUrl\(|fetchShardRows\('state'/);
    expect(src).toMatch(/could not be loaded \(\$\{load\.unavailable\.join/);
    // a failed part of a local geography is reported as unavailable on both the gap list and the race x year evidence
    expect(src).toContain('geoPartsUnavailableText(localLoad, geo.scope)');
    expect(src).toContain('geoPartsUnavailableText(localLoad, label)');
    // CNA: loadGeoRows for every level; only a 404 on the core reads as "no shard" (null)
    expect(cna).toMatch(/loadGeoRows\(fetchData as unknown as ShardFetcher, level, id\)/);
    expect(cna).toMatch(/\/HTTP 404\$\/\.test\(e\.message\)\) return null/);
    expect(cna).not.toMatch(/\bshardUrl\(|decodeShardAny|loadStateRows\(/);
  });
});
