#!/usr/bin/env node
/** Regenerates scripts/data-quality/CHANGELOG.md from fixes.json + fixes.lock.json (before/after row counts per file and per rule). */
import fs from 'node:fs';
import path from 'node:path';
import { __dirname } from './lib.mjs';
const fixes = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixes.json'), 'utf8')).rules;
const lock = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixes.lock.json'), 'utf8')).files;
const per = {};
for (const [file, L] of Object.entries(lock)) for (const [id, n] of Object.entries(L.perRule ?? {})) { (per[id] = per[id] ?? []).push([file, n]); }
const head = fs.existsSync(path.join(__dirname, 'CHANGELOG.head.md')) ? fs.readFileSync(path.join(__dirname, 'CHANGELOG.head.md'), 'utf8') : '';
const L = [head, '## Data fixes applied (generated from fixes.json + fixes.lock.json)', ''];
const totalRemoved = Object.values(lock).reduce((a, f) => a + (f.rowsBefore - f.rowsAfter), 0);
const rowsBefore = Object.values(lock).reduce((a, f) => a + f.rowsBefore, 0);
L.push(`Files touched: ${Object.keys(lock).length}. Rows in touched files before ${rowsBefore.toLocaleString()} -> after ${(rowsBefore - totalRemoved).toLocaleString()} (removed ${totalRemoved.toLocaleString()}; scaled/flagged/relabelled rows are counted per rule below, none lose their value).`, '');
L.push('Revert one file or all: `node scripts/data-quality/apply-fixes.mjs --revert`. Originals: see `backup` in fixes.lock.json; tracked files are also in git (`git show HEAD:public/data/<file>`).', '');
L.push('| rule | class | action | rows affected | files | why | evidence |', '|---|---|---|---|---|---|---|');
for (const r of fixes) {
  const hits = per[r.id] ?? [];
  const total = hits.reduce((a, [, n]) => a + n, 0);
  const files = hits.filter(([, n]) => n > 0).map(([f, n]) => `${f.replace(/^geo_indicators_/, '')}${hits.length > 1 ? ` (${n})` : ''}`);
  const esc = (t) => String(t).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  L.push(`| ${r.id} | ${r.class} | ${r.action} | ${total.toLocaleString()} | ${esc(files.length > 6 ? files.slice(0, 6).join(', ') + ` … +${files.length - 6}` : files.join(', '))} | ${esc(r.reason)} | ${esc(r.evidence)} |`);
}
L.push('', '## Per file (rows before -> after)', '', '| file | before | after | removed |', '|---|---|---|---|');
for (const [f, x] of Object.entries(lock).sort()) if (x.rowsBefore !== x.rowsAfter) L.push(`| ${f} | ${x.rowsBefore} | ${x.rowsAfter} | ${x.rowsBefore - x.rowsAfter} |`);
fs.writeFileSync(path.join(__dirname, 'CHANGELOG.md'), L.join('\n') + '\n');
console.log('CHANGELOG.md written;', fixes.length, 'rules');
