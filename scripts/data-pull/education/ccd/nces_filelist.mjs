// Lists NCES CCD downloadable files (open JSON API behind the CCD data file tool) for school years 2010-11..2024-25 and writes a compact index.
import fs from 'node:fs'; import path from 'node:path';
import { getCached, SRC, atomicWrite } from './_lib.mjs';
const OUT = path.join(SRC, 'nces-file-lists'); fs.mkdirSync(OUT, { recursive: true });
const idx = [];
const walk = (o, ctx) => { if (Array.isArray(o)) return o.forEach((x) => walk(x, ctx)); if (o && typeof o === 'object') { if (o.fileURL) idx.push({ ...ctx, fileURL: o.fileURL, size: o.size, desc: o.description, component: o.component, version: o.version, schoolYear: o.schoolYear, level: o.level, fiscal: o.fiscal }); for (const v of Object.values(o)) walk(v, ctx); } };
for (const [fisc, lvl] of [[1, 5], [1, 7], [2, 2], [2, 5], [2, 7]]) for (let id = 25; id <= 39; id++) {
  const u = `https://nces.ed.gov/ccd/datatables/api/File/${fisc}/${lvl}/${id}/0/0/0`;
  const r = await getCached(u, { tries: 3 });
  if (r.status === 200) walk(r.body, { q: `${fisc}/${lvl}/${id}` });
}
const seen = new Set(); const uniq = idx.filter((x) => !seen.has(x.fileURL) && seen.add(x.fileURL));
atomicWrite(path.join(OUT, 'index.json'), JSON.stringify(uniq));
for (const x of uniq) console.log([x.schoolYear, x.level, x.fiscal ? 'fiscal' : 'nonfiscal', x.component, x.version, x.size, x.fileURL].join(' | '));
