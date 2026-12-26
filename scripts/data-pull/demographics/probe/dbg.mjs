import { get, API } from '../lib/client.mjs';
const g = await get(`${API}/2020/dec/dhc/groups/P3.json`, { allow404: true, needKey: false });
console.log(Object.entries(g.variables).slice(0, 4).map(([k, v]) => k + ' => ' + JSON.stringify(v.label)));
