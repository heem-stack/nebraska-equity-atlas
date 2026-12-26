// ACS table layout resolver: maps normalized label paths ('Total!!Family households!!Married-couple family') to variable numbers per vintage.
import { get, API } from './client.mjs';

export const norm = (label) => String(label).replace(/^Estimate!!/, '').split('!!').map((s) => s.replace(/:$/, '').replace(/\s+/g, ' ').trim()).join('!!');
const cache = new Map();
/** Returns { byPath: Map(path -> number), byNum: Map(number -> path) } or null when the group does not exist in that vintage. */
export async function layout(survey, year, group) {
  const k = `${survey}|${year}|${group}`;
  if (cache.has(k)) return cache.get(k);
  const g = await get(`${API}/${year}/acs/${survey}/groups/${group}.json`, { allow404: true, needKey: false });
  let out = null;
  if (g && g.variables) {
    const byPath = new Map(), byNum = new Map(), dup = [];
    for (const [n, v] of Object.entries(g.variables)) {
      const m = n.match(/^[BC]\d{5}[A-I]?_(\d{3})E$/);
      if (!m) continue;
      const num = Number(m[1]);
      const p = norm(v.label);
      if (byPath.has(p)) dup.push(p); else byPath.set(p, num);
      byNum.set(num, p);
    }
    out = { byPath, byNum, dup };
  }
  cache.set(k, out);
  return out;
}
