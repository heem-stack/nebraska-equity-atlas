// Downloads the exact-FTE source files (the Urban API truncates FTE to whole numbers): CCD school and LEA staff files 2014-15..2024-25 and the 2010-11..2013-14 school/LEA universe files.
import fs from 'node:fs'; import path from 'node:path';
import { download } from './download.mjs'; import { SRC } from './_lib.mjs';
const idx = JSON.parse(fs.readFileSync(path.join(SRC, 'nces-file-lists', 'index.json'), 'utf8'));
const want = idx.filter((a) => !a.fiscal && /\.zip$/i.test(a.fileURL) && !/sas|spss|sps|xls|doc|gen/i.test(a.fileURL) && ((a.component === 'Staff' && (a.level === 'School' || a.level === 'District')) || (a.schoolYear < '2014' && (a.level === 'School' || a.level === 'District') && /\/(sc|ag)\d{3}a/i.test(a.fileURL))));
const seen = new Set();
for (const a of want.sort((x, y) => (x.schoolYear + x.level < y.schoolYear + y.level ? -1 : 1))) {
  if (seen.has(a.fileURL)) continue; seen.add(a.fileURL);
  try { const r = await download(a.fileURL, 'nces-raw'); console.log(a.schoolYear, a.level, a.component || '(universe)', path.basename(a.fileURL), r.cached ? 'cached' : (r.bytes / 1e6).toFixed(1) + ' MB', r.status ?? ''); } catch (e) { console.log(a.fileURL, 'ERR', e.message); }
  await new Promise((r) => setTimeout(r, 700));
}
