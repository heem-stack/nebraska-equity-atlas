#!/usr/bin/env node
/**
 * acs-iteration-availability.mjs -- does the Census API publish race-iterated versions (B/C table + letter A-I) of the ACS tables behind our ids?
 * Key-free (groups/<TABLE>.json is public metadata). Writes reports/acs-iteration-availability.json; coverage-report.mjs uses it to classify a
 * missing race group as SOURCE_NOT_PUBLISHED with evidence instead of an assumption.
 *   node scripts/data-quality/acs-iteration-availability.mjs [--year 2024]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const yi = process.argv.indexOf('--year'); const YEAR = yi > 0 ? process.argv[yi + 1] : '2024';
const REG = JSON.parse(fs.readFileSync(path.join(dir, '..', '..', 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const tables = new Set();
for (const id of Object.keys(REG)) { const m = /(?:^|_)([bc]\d{5})(?:_|$)/i.exec(id); if (m) tables.add(m[1].toUpperCase()); if (REG[id].source_table) tables.add(String(REG[id].source_table).toUpperCase()); }
tables.add('B19083'); tables.add('C16002');
const out = { year: YEAR, checkedAt: new Date().toISOString().slice(0, 10), tables: {} };
const exists = async (g) => { const r = await fetch(`https://api.census.gov/data/${YEAR}/acs/acs5/groups/${g}.json`); return r.status === 200; };
for (const t of [...tables].sort()) {
  const base = await exists(t);
  const letters = []; for (const L of 'ABCDEFGHI') { if (await exists(t + L)) letters.push(L); await new Promise((r) => setTimeout(r, 120)); }
  out.tables[t] = { baseTableExists: base, iterationLetters: letters.join(''), raceIterated: letters.length >= 7 };
}
fs.writeFileSync(path.join(dir, 'reports', 'acs-iteration-availability.json'), JSON.stringify(out, null, 1) + '\n');
console.log(Object.entries(out.tables).map(([t, v]) => `${t} base=${v.baseTableExists} letters=${v.iterationLetters || '-'}`).join('\n'));
