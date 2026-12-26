/**
 * fix-layout follow-up:
 *  1. /results: humanizeMeasure() could still hand a source code to the reader ("SS002", "emp_meas01_4"). Its last step now swaps any result that
 *     still contains a code token for the reader name of the measure (lib/readable-label.ts), or "Series" when the measure has no words at all.
 *  2. /downloads at 375 px: the bulk-download rows are flex children (min-width: auto), so the unbreakable file name
 *     zcta_black_population_concentration.json held the row at 381 px (6 px past the viewport). The text column may now shrink and break anywhere.
 */
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));

import { humanizeMeasure } from '@/components/results-client';
import { containsCodeToken } from '@/lib/readable-label';

const ROOT = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');

describe('/results never prints a code-like measure', () => {
  const CODES = ['SS002', 'emp_meas01_4', 'pEMP_ipums__emp_meas01_4', 'pEduAttain_25to64_ipums__ed_acs05_1', 'B17010', 'nEMP_ipums', 'MEDWAGE'];

  test.each(CODES)('%s comes out with no code token', (code) => {
    const out = humanizeMeasure(code);
    expect(containsCodeToken(out)).toBe(false);
    expect(out).not.toMatch(/_/);
    expect(out.length).toBeGreaterThan(0);
  });

  test('a measure with no words at all reads "Series", not the code', () => {
    expect(humanizeMeasure('SS002')).toBe('Series');
  });

  test('readable measures are unchanged', () => {
    expect(humanizeMeasure(undefined)).toBe('Overall');
    expect(humanizeMeasure('tot_envpoll_risk')).toBe('Overall pollution risk');
  });

  test('the wiring: the cached function ends in the code-token guard', () => {
    const src = read('components/results-client.tsx');
    expect(src).toMatch(/import \{ containsCodeToken, readableMeasure \} from '@\/lib\/readable-label'/);
    expect(src).toMatch(/if \(containsCodeToken\(out\)\) out = readableMeasure\(measure\) \?\? 'Series';/);
  });
});

describe('/downloads: the bulk-download text column can shrink and break a long file name', () => {
  const src = read('components/downloads-client.tsx');
  const block = src.slice(src.indexOf('Canonical Bulk Downloads'), src.indexOf('Canonical Bulk Downloads') + 9000);

  test('every flex:1 text column in the bulk-download rows has minWidth 0 and overflowWrap anywhere', () => {
    const cols = block.match(/<div style=\{\{ flex: 1[^}]*\}\}>/g) ?? [];
    expect(cols.length).toBeGreaterThanOrEqual(7);
    for (const c of cols) {
      expect(c).toContain('minWidth: 0');
      expect(c).toContain("overflowWrap: 'anywhere'");
    }
    expect(block).not.toContain('<div style={{ flex: 1 }}>');
  });

  test('the long file name is still in a <strong> inside such a column (content unchanged)', () => {
    expect(block).toContain('<strong>zcta_black_population_concentration.json</strong> — Black population concentration percentile by ZIP code');
  });
});
