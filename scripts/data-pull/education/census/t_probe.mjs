import { censusGet, API, table } from './census_client.mjs';
const tests = [
 [2011,'acs5','for=zip%20code%20tabulation%20area:*&in=state:31'],
 [2012,'acs5','for=zip%20code%20tabulation%20area:*&in=state:31'],
 [2014,'acs5','for=zip%20code%20tabulation%20area:*&in=state:31'],
 [2010,'acs5','for=tract:*&in=state:31&in=county:*'],
 [2010,'acs5','for=school%20district%20(unified):*&in=state:31'],
 [2024,'acs5','for=school%20district%20(unified):*&in=state:31'],
 [2024,'acs5','for=school%20district%20(elementary):*&in=state:31'],
 [2024,'acs5','for=school%20district%20(secondary):*&in=state:31'],
 [2014,'acs5','for=school%20district%20(unified):*&in=state:31'],
 [2009,'acs5','for=school%20district%20(unified):*&in=state:31'],
];
for (const [y,s,g] of tests) {
  const r = await censusGet(`${API}/${y}/acs/${s}?get=NAME,B01003_001E&${g}`);
  console.log(y,s,g.slice(0,45), r ? (r.length-1)+' rows' : 'NA', r?.[1]?.join('|'));
}
