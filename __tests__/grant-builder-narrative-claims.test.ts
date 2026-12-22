/**
 * Round 10 (G1): the Grant Builder narrative templates claim only what a value shown with the narrative supports. The strength word and the
 * "Key figure" line come from the computed gap (generateNarrative); everything else in a template must not name an indicator, an impact or
 * a fact the Atlas does not show (infant mortality gaps, pandemic impacts, an annual wage gap, "meets the CDBG National Objective",
 * employer relationships, "proven efficacy").
 */
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(process.cwd(), 'components/grant-builder-client.tsx'), 'utf8');
const a = src.indexOf('const PROGRAM_NARRATIVE_TEMPLATES');
const b = src.indexOf('const PROGRAM_TYPE_SUBJECT_DOMAINS');
const templates = src.slice(a, b);

describe('Grant Builder narrative templates', () => {
  it('found the two template blocks', () => {
    expect(templates.length).toBeGreaterThan(3000);
    expect(templates).toContain('NARRATIVE PART A');
    expect(templates).toContain('{strengthAdjective}');
  });

  const BANNED: Array<[string, RegExp]> = [
    ['an indicator named without a value', /infant mortality gaps|chronic disease disparities|incarceration rates and arrest disparities|housing cost burden and homeownership gap|annual wage gap/],
    ['pandemic impacts the Atlas has no measure for', /pandemic impacts including/],
    ['a legal conclusion about the applicant\'s LMI value', /meets CDBG National Objective requirements/],
    ['an unverified statement about the applicant', /has established relationships with regional employers|industries with documented workforce demand/],
    ['unsourced efficacy and barrier claims', /proven efficacy|documented barriers to educational equity|face \{strengthAdjective\} barriers/],
    ['a prediction or sweeping conclusion', /will (continue|deepen|widen|worsen)|systemic inequity|severe and persistent|disproportionately affecting|compound these outcomes/],
  ];
  for (const [what, re] of BANNED) {
    it(`no template holds ${what}`, () => {
      expect(templates).not.toMatch(re);
    });
  }

  it('every program points the reader to the key figure instead of naming a number or indicator', () => {
    expect((templates.match(/key figure below/g) ?? []).length).toBeGreaterThanOrEqual(9);
  });
});
