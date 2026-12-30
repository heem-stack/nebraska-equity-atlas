/**
 * Wave 1D lineage: the 54,663 served cells that the verifier lists as origin_not_published (Wave 1A, 2026-12-28).
 * Finding: the tables B14007 (2010-2011) and B23025 (2010) are indeed not published, but the generators never used them for those vintages:
 *  - acs5_b14007_{enrolled_students,college_students,enrolled_rate} 2010-2011: race iterations C14007A-I (all = sum A-G)   [education/census/acs/catalog.mjs B14007_BACKFILL]
 *  - acs_{unemployment_rate_v2,labor_force_participation_rate,employment_population_ratio} 2010: all-race from B23001, race rows from C23002A-I   [workforce_jobs/acs/specs.py]
 * The verifier's spec for the plain table has no vintage window, so it wins over the generator's own spec. Every value-bearing cell re-derives from the real origin.
 * Evidence: scripts/audits/source-verify/manifest/evidence/alt-origin-b14007-b23025-2010.json (scripts/audits/source-verify/prove-alt-origin-2010.mjs, Census API via the shared cache).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const MAN = path.join(ROOT, 'scripts/audits/source-verify/manifest');
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const ev = readJson(path.join(MAN, 'evidence/alt-origin-b14007-b23025-2010.json'));
const ro = readJson(path.join(MAN, 'recovered-origins.json'));
const so = readJson(path.join(MAN, 'spec-overrides.json'));

const agg = (pred: (k: string) => boolean) => Object.entries(ev.series as Record<string, any>).filter(([k]) => pred(k)).reduce((a, [, s]) => ({ served: a.served + s.served, compared: a.compared + s.compared, match: a.match + s.match, mismatch: a.mismatch + s.mismatch, noOriginRow: a.noOriginRow + s.noOriginRow, hidden: a.hidden + s.hiddenNotCompared }), { served: 0, compared: 0, match: 0, mismatch: 0, noOriginRow: 0, hidden: 0 });

describe('wave1d: B14007 2010-2011 and B23025 2010 are served from documented alternative tables', () => {
  test('every value-bearing cell re-derives from the Census API alternative table: 44,569 compared, 44,569 match, 0 mismatch, 0 without an origin row', () => {
    expect(ev.total).toMatchObject({ compared: 44_569, match: 44_569, mismatch: 0, noOriginRow: 0 });
    const b14 = agg((k) => k.startsWith('acs5_b14007_'));
    expect(b14).toMatchObject({ compared: 36_439, match: 36_439, mismatch: 0, noOriginRow: 0 });
    const allRace = agg((k) => k.includes('all-race (B23001)'));
    expect(allRace).toMatchObject({ compared: 3_036, match: 3_036, mismatch: 0, noOriginRow: 0 });
    const raceRows = agg((k) => k.includes('race rows (C23002A-I)'));
    expect(raceRows).toMatchObject({ compared: 5_094, match: 5_094, mismatch: 0, noOriginRow: 0 });
    // Wave 1A's 54,663 = 36,439 (B14007 valued cells) + 18,224 (3,036 all-race + 15,188 race-row cells of the three labor series)
    expect(36_439 + allRace.compared + raceRows.served).toBe(54_663);
  });

  test('recovered-origins.json no longer calls these series origin_not_published: add_rule with the alternative tables named and the measured proof', () => {
    const find = (id: string) => ro.origin_not_published.find((d: any) => d.series.includes(id));
    const b14 = find('acs5_b14007_enrolled_students'); const lab = find('acs_unemployment_rate_v2');
    expect(b14.decision).toBe('add_rule'); expect(lab.decision).toBe('add_rule');
    expect(JSON.stringify(b14.alt_origin)).toMatch(/C14007A-I/); expect(JSON.stringify(lab.alt_origin)).toMatch(/B23001/); expect(JSON.stringify(lab.alt_origin)).toMatch(/C23002A-I/);
    expect(b14.verified).toMatchObject({ compared: 36_439, matched: 36_439, mismatched: 0 });
    expect(lab.verified).toMatchObject({ compared: 8_130, matched: 8_130, mismatched: 0 });
    expect(b14.reason).toMatch(/not published/i); expect(b14.reason).toMatch(/iteration/i);
    expect(b14.evidence.proof).toBe('manifest/evidence/alt-origin-b14007-b23025-2010.json');
    expect(b14.recommended_handling).toMatch(/years/);
    expect(ro.origin_not_published.filter((d: any) => d.decision === 'origin_not_published')).toEqual([]);
  });

  test('spec-overrides.json carries the vintage windows the verifier needs (B14007 from 2012, B23025 from 2011, B23001 only 2010) with the registration line', () => {
    const w = so.specWindows;
    expect(so.note).toMatch(/specWindows/);
    for (const id of ['acs5_b14007_enrolled_students', 'acs5_b14007_college_students', 'acs5_b14007_enrolled_rate']) expect(w[id]).toEqual([{ table: 'B14007', years: [2012, 2024] }, { table: 'C14007', years: [2010, 2011] }]);
    for (const id of ['acs_unemployment_rate_v2', 'acs_labor_force_participation_rate', 'acs_employment_population_ratio']) expect(w[id]).toEqual([{ table: 'B23025', years: [2011, 2024] }, { table: 'B23001', years: [2010, 2010] }]);
  });
});
