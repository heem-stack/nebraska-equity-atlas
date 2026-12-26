import { get, API } from '../lib/client.mjs';
for (const [lab, q] of [['state', 'for=state:31'], ['county', 'for=county:055&in=state:31'], ['tract', 'for=tract:*&in=state:31&in=county:055']]) {
  for (const y of [2015, 2016, 2020, 2024]) {
    const r = await get(`${API}/${y}/acs/acs5?get=B16001_001E,B16001_002E,B16001_003E&${q}`, { allow404: true });
    console.log(lab, y, r ? JSON.stringify(r.slice(0, 3)) : 'null');
  }
}
