import { reliabilityExportColumns, RELIABILITY_EXPORT_COLUMNS, estimatedZeroText, STATUS_PRESENTATION, RELIABILITY_LEGEND, thinDataSentence, reliabilityTitle, intervalText, withheldText } from '@/lib/reliability-display';
import { thinDataMessage, type ReliabilityStatus } from '@/lib/reliability';

describe('reliability display strings (contract: reliability-standard.md section 5)', () => {
  const all: ReliabilityStatus[] = ['reliable', 'use_with_caution', 'unreliable', 'suppressed', 'unknown', 'modeled', 'not_applicable'];
  test('every status has a presentation; only reliable has no badge', () => {
    for (const s of all) expect(STATUS_PRESENTATION[s]).toBeDefined();
    expect(STATUS_PRESENTATION.reliable.badge).toBe('');
    for (const s of all.filter(x => x !== 'reliable')) { expect(STATUS_PRESENTATION[s].badge.length).toBeGreaterThan(0); expect(STATUS_PRESENTATION[s].note.length).toBeGreaterThan(20); }
  });
  test('exact badge texts', () => {
    expect(STATUS_PRESENTATION.use_with_caution.badge).toBe('Use with caution');
    expect(STATUS_PRESENTATION.unreliable.badge).toBe('Unreliable');
    expect(STATUS_PRESENTATION.suppressed.badge).toBe('Suppressed');
    expect(STATUS_PRESENTATION.unknown.badge).toBe('Reliability not reported');
    expect(STATUS_PRESENTATION.modeled.badge).toBe('Modeled estimate');
    expect(STATUS_PRESENTATION.not_applicable.badge).toBe('No residents');
  });
  test('no emoji anywhere in the strings', () => {
    const text = JSON.stringify(STATUS_PRESENTATION) + RELIABILITY_LEGEND;
    expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text)).toBe(false);
  });
  test('thin-data sentence is identical in both modules', () => {
    expect(thinDataSentence('Black', 'Wayne County', 'the Nebraska rural counties pool')).toBe(thinDataMessage({ group: 'Black', area: 'Wayne County', fallbackLabel: 'the Nebraska rural counties pool' }));
  });
  test('titles, intervals and withheld text', () => {
    expect(reliabilityTitle({ status: 'reliable', reason: 'x' })).toBe('');
    expect(reliabilityTitle({ status: 'unreliable', reason: 'Only 15 events' })).toBe('Unreliable: Only 15 events');
    expect(intervalText([12.2165, 30.8884])).toBe('95% interval 12.2 to 30.9');
    expect(intervalText(null)).toBe('');
    expect(withheldText({ status: 'not_applicable', reason: '' })).toBe('No residents of this group');
    expect(withheldText({ status: 'reliable', reason: '' })).toBe('');
  });
  test('ACS zero wording is never "no residents"', () => {
    expect(estimatedZeroText(10)).toBe('Estimated 0 (±10); not a confirmed absence');
    expect(estimatedZeroText(10.4, { value: 27, vintage: 2020 })).toBe('Estimated 0 (±10); not a confirmed absence. 27 counted in the 2020 Census');
    expect(estimatedZeroText(null)).toBe('Estimated 0; not a confirmed absence');
    expect(estimatedZeroText(10)).not.toMatch(/no residents/i);
  });
  test('export columns: always the six names, empty strings when not available, numbers rounded', () => {
    expect(RELIABILITY_EXPORT_COLUMNS).toEqual(['reliability_status', 'reliability_reason', 'cv', 'ci95_low', 'ci95_high', 'effective_n']);
    const row = reliabilityExportColumns({ status: 'use_with_caution', reason: 'r', reason_code: 'x', cv: 0.2000004, se: 1, ci95: [12.2165195854, 30.8883779027], effective_n: 224.96, caveats: [] });
    expect(row).toEqual({ reliability_status: 'use_with_caution', reliability_reason: 'r', cv: 0.2, ci95_low: 12.2165, ci95_high: 30.8884, effective_n: 225 });
    expect(Object.keys(reliabilityExportColumns(null))).toEqual([...RELIABILITY_EXPORT_COLUMNS]);
    expect(reliabilityExportColumns(null).reliability_status).toBe('unknown');
  });
});
