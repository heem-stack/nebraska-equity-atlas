// Tribal-area (AIANNH) population for Nebraska-related American Indian areas: ACS 5-year B01003/B02001/B03002 and 2020 DHC P3. Writes a CSV only
// (the site has no tribal-area geography level, so these rows are NOT staged as geo_indicators files; the coverage ledger records the gap).
// Usage: node scripts/data-pull/demographics/pull_tribal.mjs <out.csv>
import fs from 'node:fs';
import { get, rows, API } from './lib/client.mjs';
const G = 'american%20indian%20area/alaska%20native%20area/hawaiian%20home%20land';
const NAMES = /Omaha|Santee|Winnebago|Ponca|Iowa .*Kansas.*Nebraska|Sac and Fox.*Nebraska|Sac and Fox.*Missouri|Pawnee|Lower Brule|Rosebud|Pine Ridge/i;
const out = [['source', 'year', 'area_code', 'area_name', 'measure', 'estimate', 'moe']];
const acsVars = { B01003_001: 'Total population', B02001_002: 'White alone', B02001_003: 'Black or African American alone', B02001_004: 'American Indian and Alaska Native alone', B02001_005: 'Asian alone', B02001_006: 'Native Hawaiian and Other Pacific Islander alone', B02001_007: 'Some other race alone', B02001_008: 'Two or more races', B03002_012: 'Hispanic or Latino (any race)' };
for (const y of [2024, 2019, 2014]) {
  const v = Object.keys(acsVars).flatMap((k) => [k + 'E', k + 'M']);
  const raw = await get(`${API}/${y}/acs/acs5?get=NAME,${v.join(',')}&for=${G}:*`, { allow404: true });
  if (!raw) { out.push(['ACS5', y, '', 'NOT AVAILABLE', '', '', '']); continue; }
  for (const r of rows(raw)) if (NAMES.test(r.NAME) && /, (NE|KS--NE|NE--)/.test(r.NAME)) for (const k of Object.keys(acsVars)) out.push(['ACS5', y, r[G.replace(/%20/g, ' ')], r.NAME, acsVars[k], r[k + 'E'], r[k + 'M']]);
}
const dhc = { P3_001N: 'Total population', P3_002N: 'White alone', P3_003N: 'Black or African American alone', P3_004N: 'American Indian and Alaska Native alone', P3_005N: 'Asian alone', P3_006N: 'Native Hawaiian and Other Pacific Islander alone', P3_007N: 'Some Other Race alone', P3_008N: 'Two or More Races' };
const raw = await get(`${API}/2020/dec/dhc?get=NAME,${Object.keys(dhc).join(',')}&for=${G}:*`, { allow404: true });
if (raw) for (const r of rows(raw)) if (NAMES.test(r.NAME) && /, (NE|KS--NE|NE--)/.test(r.NAME)) for (const k of Object.keys(dhc)) out.push(['DHC', 2020, r[G.replace(/%20/g, ' ')], r.NAME, dhc[k], r[k], '']);
fs.writeFileSync(process.argv[2], out.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n');
console.log(out.length - 1, 'rows;', [...new Set(out.slice(1).map((r) => r[3]))].join(' | '));
