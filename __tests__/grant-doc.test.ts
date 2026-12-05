/**
 * @jest-environment node
 */
import { buildGrantDoc } from '../lib/grant-doc';

const BASE_PARAMS = {
  programLabel: 'CDBG — Community Development Block Grant',
  agency: 'HUD',
  orgName: 'Douglas County Health Department',
  geography: 'Nebraska statewide',
  population: 'Black or African American',
  requestedAmount: 250000,
  needsStatement: 'Test needs statement body.',
  keyIndicators: [
    { label: 'Poverty Rate', value: 0.32, totalValue: 0.12, year: 2023 },
    { label: 'Median Household Income', value: 38000, totalValue: 65000, year: 2023 },
  ],
  compositeGapScore: 24.5,
};

test('buildGrantDoc returns a Blob', async () => {
  const blob = await buildGrantDoc(BASE_PARAMS);
  expect(blob).toBeInstanceOf(Blob);
});

test('returned Blob has docx MIME type', async () => {
  const blob = await buildGrantDoc(BASE_PARAMS);
  expect(blob.type).toBe(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
});

test('returned Blob has non-trivial size', async () => {
  const blob = await buildGrantDoc(BASE_PARAMS);
  expect(blob.size).toBeGreaterThan(1000);
});
