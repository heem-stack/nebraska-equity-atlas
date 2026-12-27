/**
 * D1 guard over the real registry (public/data/indicator_registry.json, read-only): no per-measure label that reaches a reader may carry a
 * source code. Counts what the display layer still cannot clean so a new generated label with a code shows up here, not on the site.
 */
import fs from 'fs';
import path from 'path';
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';
import { containsCodeToken } from '@/lib/readable-label';

const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')) as IndicatorRegistry;
const reg = createRegistry(doc);

describe('the real registry through createRegistry', () => {
  test('the two reported labels', () => {
    expect(reg.label('nea_employment_20220725', 'pEMP_ipums__emp_meas01_4')).toBe('Unemployment rate'); // fix-p12-labels: the source's own name (was the code-stripped "Employment Rate (percent)")
    expect(reg.label('nea_educational_attainment_20230217', 'pEduAttain_25to64_ipums__ed_acs05_1')).toBe('Adults 25 to 64 with less than a high school diploma');
  });
  test('no measure label shows a code token', () => {
    const leaks: string[] = [];
    for (const [id, m] of Object.entries(doc.indicators)) {
      for (const mk of Object.keys(m.measures ?? {})) {
        const shown = reg.label(id, mk);
        if (containsCodeToken(shown)) leaks.push(`${id} | ${mk} | ${shown}`);
      }
    }
    expect(leaks.slice(0, 25)).toEqual([]);
  });
});
