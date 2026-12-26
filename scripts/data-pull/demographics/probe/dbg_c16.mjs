import { layout } from '../lib/labels.mjs';
for (const y of [2010, 2012, 2016, 2020, 2024]) {
  const l = await layout('acs5', y, 'C16001');
  console.log(y, l ? [...l.byPath.keys()].slice(0, 30).join(' || ') : 'none');
}
const r = await (await import('../lib/client.mjs')).get(`https://api.census.gov/data/2020/acs/acs5?get=C16001_001E,C16001_002E,C16001_003E&for=county:055&in=state:31`, { allow404: true });
console.log(JSON.stringify(r));
const t = await (await import('../lib/client.mjs')).get(`https://api.census.gov/data/2020/acs/acs5?get=C16001_001E,C16001_002E&for=tract:000200&in=state:31&in=county:055`, { allow404: true });
console.log(JSON.stringify(t));
