// Peek at a cached Urban route: row count, field list, first row, distinct value sets of named fields.
import { getCached, URBAN } from './_lib.mjs';
const [route, ...distinct] = process.argv.slice(2);
const x = await getCached(`${URBAN}/${route}`, { tries: 1 });
const r = x.body?.results || [];
console.log(x.status, 'rows', r.length, 'count', x.body?.count);
if (r[0]) { console.log(Object.keys(r[0]).join(',')); console.log(JSON.stringify(r[0])); }
for (const d of distinct) { const m = new Map(); for (const q of r) m.set(q[d], (m.get(q[d]) || 0) + 1); console.log(d, JSON.stringify([...m].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).slice(0, 40))); }
