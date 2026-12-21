/**
 * The needs-statement Word file: one paragraph per line, headings for the sections, no "Amount Requested".
 * (lib/grant-doc.ts's buildGrantDoc puts the whole narrative into ONE paragraph, where Word shows every newline as a space, so a
 * needs statement came out as a single run-on block, with an "Amount Requested: $0" line a needs statement has no use for.)
 */
import { needsStatementParagraphs, buildNeedsStatementDoc } from '../lib/grant-builder-docx';

describe('needsStatementParagraphs', () => {
  const lines = [
    'SECTION E — EQUITY NARRATIVE',
    'First paragraph.\nSecond line of the narrative.\n\nThird paragraph.',
    '',
    'SECTION C — TOP EQUITY GAPS',
    '1. Poverty rate — Black/African American rate is 2.19× the Nebraska State Average rate.',
    '',
    '',
    'NARRATIVE PART A — COMMUNITY NEED & LMI DOCUMENTATION',
    'Race and ethnicity basis:',
    '- White non-Hispanic; other groups are race alone.',
  ];
  const items = needsStatementParagraphs(lines);

  test('every embedded newline becomes its own paragraph: no item contains a line break', () => {
    expect(items.every((i) => !i.text.includes('\n'))).toBe(true);
    expect(items.map((i) => i.text)).toContain('Second line of the narrative.');
    expect(items.map((i) => i.text)).toContain('Third paragraph.');
  });

  test('SECTION lines are headings, "- " lines are bullets (marker removed), the rest is text', () => {
    expect(items.filter((i) => i.kind === 'heading').map((i) => i.text)).toEqual(['SECTION E — EQUITY NARRATIVE', 'SECTION C — TOP EQUITY GAPS']);
    expect(items.find((i) => i.kind === 'bullet')?.text).toBe('White non-Hispanic; other groups are race alone.');
    expect(items.find((i) => i.text.startsWith('1. Poverty rate'))?.kind).toBe('text');
  });

  test('the narrative\'s own parts are sub-headings, so they never read as a second set of SECTION A-D', () => {
    expect(items.filter((i) => i.kind === 'subheading').map((i) => i.text)).toEqual(['NARRATIVE PART A — COMMUNITY NEED & LMI DOCUMENTATION']);
  });

  test('blank lines never produce empty paragraphs or a run of spacers', () => {
    expect(items.filter((i) => i.text.trim() === '' && i.kind !== 'spacer')).toEqual([]);
    for (let n = 1; n < items.length; n++) expect(items[n].kind === 'spacer' && items[n - 1].kind === 'spacer').toBe(false);
  });
});

describe('buildNeedsStatementDoc', () => {
  test('returns a non-empty .docx Blob', async () => {
    const blob = await buildNeedsStatementDoc({ title: 'HUD Needs Statement — ZIP 68104', organization: 'Test Org', lines: ['SECTION A — X', 'a line'] });
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });
});
