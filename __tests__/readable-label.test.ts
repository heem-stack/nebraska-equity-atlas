/**
 * Live re-test of Phase 1, D1 + D2: internal source codes reached readers.
 *   D1  /grant-builder  "Employment Rate: emp meas01 4 (percent)", "Educational Attainment: pEduAttain 25to64 ipums, ed acs05 1 (percent)"
 *   D2  /analyze/compare  "Child poverty rate — SS002, 2024"
 * One rule, one helper (lib/readable-label.ts): a code-like token is never shown. When the only name a measure has is a code, the
 * measure is left out of the title (never printed), and where several measures of one indicator then read alike they are numbered.
 */
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';
import {
  isCodeToken, readableMeasure, readableOverrideLabel, qualifyWithMeasure, disambiguateMeasureLabels, containsCodeToken,
} from '@/lib/readable-label';
import { measureCaption, measureOptionLabels } from '@/lib/compare-data';

describe('isCodeToken: what counts as a code', () => {
  test.each(['SS002', 'emp_meas01_4', 'pEduAttain', 'nEMP', '25to64', 'acs05', 'meas01', 'schlvl02', 'under18', 'p', 'N', 'ipums', 'CURRdlrs', 'MEDWAGE', 'B17010', 'acsglyt'])(
    '%s is a code', (t) => expect(isCodeToken(t)).toBe(true),
  );
  test.each(['Overall', 'poverty', 'private', '2024', '2020–2024', '5-year', '1-year', '10th', '1990s', 'a', 'ACS', 'NHPI', 'BRFSS', 'Hispanic', 'COVID-19', '65+', '$15/hr', '18-24'])(
    '%s is not', (t) => expect(isCodeToken(t)).toBe(false),
  );
  test('containsCodeToken scans words, not substrings', () => {
    expect(containsCodeToken('Child poverty rate — SS002')).toBe(true);
    expect(containsCodeToken('Employment Rate: emp meas01 4 (percent)')).toBe(true);
    expect(containsCodeToken('Child poverty rate — 2024')).toBe(false);
    expect(containsCodeToken('Median household income (ACS 5-year)')).toBe(false);
  });
});

describe('readableMeasure', () => {
  test('a code-only measure has no reader name', () => {
    expect(readableMeasure('SS002')).toBeNull();
    expect(readableMeasure('pEMP_ipums__emp_meas01_4')).toBeNull();
    expect(readableMeasure('pEduAttain_25to64_ipums__ed_acs05_1')).toBeNull();
    expect(readableMeasure('')).toBeNull();
    expect(readableMeasure(undefined)).toBeNull();
  });
  test('words are kept, codes dropped', () => {
    expect(readableMeasure('Private education and health services')).toBe('Private education and health services');
    expect(readableMeasure('insurance_type_private_coverage_only')).toBe('insurance type private coverage only');
    expect(readableMeasure('pDSCNYUTS_ipums__insurance_type_uninsured')).toBe('insurance type uninsured');
  });
  test('the hand-written reader labels win', () => {
    expect(readableMeasure('tot_envpoll_risk')).toBe('Overall pollution risk');
  });
});

describe('readableOverrideLabel: registry labels built from the measure code', () => {
  test('D1 titles', () => {
    expect(readableOverrideLabel('Employment Rate: emp meas01 4 (percent)', 'pEMP_ipums__emp_meas01_4')).toBe('Employment Rate (percent)');
    expect(readableOverrideLabel('Educational Attainment: pEduAttain 25to64 ipums, ed acs05 1 (percent)', 'pEduAttain_25to64_ipums__ed_acs05_1')).toBe('Educational Attainment (percent)');
    expect(readableOverrideLabel('Disconnected Youth Rate: nDSCNYUTS_ipums (count)', 'nDSCNYUTS_ipums')).toBe('Disconnected Youth Rate (count)');
    expect(readableOverrideLabel('Lead exposure: P builtyr cat1', 'P_builtyr_cat1')).toBe('Lead exposure: Share of homes in built-year group 1');
  });
  test('words in the measure stay, only the codes go', () => {
    expect(readableOverrideLabel('Housing units by structure type: pct single family', 'pct_single_family')).toBe('Housing units by structure type: pct single family');
    expect(readableOverrideLabel('Chronic absenteeism: p student cat of total cat, schlvl02 0, schpov01 0 (percent)', 'p_student_cat_of_total_cat__schlvl02_0__schpov01_0')).toBe('Chronic absenteeism (percent)');
    expect(readableOverrideLabel('Wages: $15/hr: PWAGE15DLRSPLS ipums, agecat01 3', 'PWAGE15DLRSPLS_ipums__agecat01_3')).toBe('Wages: $15/hr');
  });
  test('a leading source table number is a code too', () => {
    expect(readableOverrideLabel('Child Population by Race/Ethnicity: 103 (percent)', '103__data_format_percent')).toBe('Child Population by Race/Ethnicity (percent)');
    expect(readableOverrideLabel('Children Who Have Health Insurance by Insurance Type and Race/Ethnicity: 10382, insurance type uninsured (count)', '10382__data_format_number__insurance_type_uninsured'))
      .toBe('Children Who Have Health Insurance by Insurance Type and Race/Ethnicity: insurance type uninsured (count)');
  });
  test('clean labels and unrelated keys pass through', () => {
    expect(readableOverrideLabel('Median annual wage by occupation group (OEWS): Educational instruction and library', 'Educational instruction and library')).toBe('Median annual wage by occupation group (OEWS): Educational instruction and library');
    expect(readableOverrideLabel('Child poverty rate', undefined)).toBe('Child poverty rate');
    expect(readableOverrideLabel(undefined, 'x_y')).toBeUndefined();
  });
});

describe('qualifyWithMeasure', () => {
  test('adds a readable measure, never a code', () => {
    expect(qualifyWithMeasure('Child poverty rate', 'SS002')).toBe('Child poverty rate');
    expect(qualifyWithMeasure('Child poverty rate', '')).toBe('Child poverty rate');
    expect(qualifyWithMeasure('Child poverty rate', 'Owner sex: Female-owned')).toBe('Child poverty rate (Owner sex: Female-owned)');
  });
});

describe('disambiguateMeasureLabels: indicators whose measures then read alike', () => {
  test('numbers the unnamable ones, keeps named ones', () => {
    const out = disambiguateMeasureLabels([
      { key: 'a', label: 'Educational Attainment (percent)', measure: 'pEduAttain_25to64_ipums__ed_acs05_1' },
      { key: 'b', label: 'Educational Attainment (percent)', measure: 'pEduAttain_25to64_ipums__ed_acs05_2' },
      { key: 'c', label: 'Earnings', measure: 'Construction' },
      { key: 'd', label: 'Earnings', measure: 'Retail trade' },
      { key: 'e', label: 'Median income', measure: '' },
    ]);
    expect(out.get('a')).toBe('Educational Attainment (percent), series 1 of 2');
    expect(out.get('b')).toBe('Educational Attainment (percent), series 2 of 2');
    expect(out.get('c')).toBe('Earnings: Construction');
    expect(out.get('d')).toBe('Earnings: Retail trade');
    expect(out.get('e')).toBe('Median income');
    for (const v of out.values()) expect(containsCodeToken(v)).toBe(false);
  });
});

describe('registry applies the rule to every consumer', () => {
  const doc = {
    schemaVersion: 1,
    indicators: {
      nea_employment_20220725: {
        label: 'Employment rate', unit: 'percent_0_100', decimals: 1, kind: 'share',
        measures: { pEMP_ipums__emp_meas01_4: { label: 'Employment Rate: emp meas01 4 (percent)' } },
      },
    },
  } as unknown as IndicatorRegistry;
  test('get / label never return the code', () => {
    const reg = createRegistry(doc);
    expect(reg.get('nea_employment_20220725', 'pEMP_ipums__emp_meas01_4')?.label).toBe('Employment Rate (percent)');
    expect(reg.label('nea_employment_20220725', 'pEMP_ipums__emp_meas01_4')).toBe('Employment Rate (percent)');
    expect(reg.label('nea_employment_20220725')).toBe('Employment rate');
  });
});

describe('D2: compare caption', () => {
  test('caption omits a code-only measure and the Overall series', () => {
    expect(measureCaption('SS002')).toBe('');
    expect(measureCaption('')).toBe('');
    expect(measureCaption('Female-owned')).toBe('Female-owned');
  });
  test('the measure picker never lists a code, numbering what has no name', () => {
    expect(measureOptionLabels(['', 'SS002', 'ZZ001']).map((o) => o.label)).toEqual(['Overall', 'Series 1', 'Series 2']);
    expect(measureOptionLabels(['Female-owned', 'Male-owned']).map((o) => o.label)).toEqual(['Female-owned', 'Male-owned']);
    expect(measureOptionLabels(['SS002']).map((o) => o.label)).toEqual(['Series 1']);
  });
});
