#!/usr/bin/env node
// Analyses code-sweep-tuples.json: label->expected group by TEXT, code systems, per-file inconsistencies.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib/engine.mjs';
const j = JSON.parse(fs.readFileSync(path.join(OUT, 'code-sweep-tuples.json'), 'utf8'));
// what a LABEL text means (definition by words, never by position); null = not a single race group
const meaning = (label) => {
  const l = String(label).toLowerCase();
  if (/^(all|all races|all students|overall|total|nebraska state average|ne state avg|ne_state_avg|united states)$/.test(l)) return 'all';
  if (/people of color|poc|non-white|nonwhite/.test(l)) return 'people_of_color';
  if (/unknown|unreported|not reported|not_reported|unspecified/.test(l)) return 'unknown';
  if (/(male|female)$/.test(l)) return meaning(l.replace(/\s*(male|female)$/, ''));
  if (/hispanic|latino|latinx/.test(l) && !/non-?hispanic|not hispanic/.test(l)) return 'hispanic';
  if (/two or more|more than one|multi|mixed|2\+/.test(l)) return /other/.test(l) && /mixed/.test(l) ? 'multiracial' : 'multiracial';
  if (/native hawaiian|pacific islander|nhpi/.test(l) && !/asian (and|or) pacific/.test(l)) return 'nhpi';
  if (/asian and pacific|asian or pacific|api/.test(l)) return 'asian_pacific';
  if (/asian/.test(l)) return 'asian';
  if (/american indian|alaska native|native american|aian|indigenous/.test(l)) return 'aian';
  if (/black|african american/.test(l)) return 'black';
  if (/white|caucasian/.test(l)) return 'white';
  if (/other|some other/.test(l)) return 'other';
  return null;
};
const OK_PAIR = { 'multiracial/other': 1, 'other/multiracial': 1 }; // 'Mixed/other' label with group multiracial or other is the engine's merged bucket: flagged separately
const rows = []; const flagsByFile = {};
const sysA = { '01': 'white', '02': 'black', '03': 'hispanic', '04': 'asian', '05': 'aian', '06': 'nhpi', '07': 'multiracial', '08': 'other' }; // 2-digit code system used by the ACS/health pipelines (matches the data of those files)
for (const [file, t] of Object.entries(j.tuples)) {
  const byCode = {}, byGroup = {};
  for (const [k, n] of Object.entries(t)) {
    const [code, group, label] = k.split('|');
    const mean = label ? meaning(label) : null;
    const flags = [];
    if (group && mean && mean !== group && !(mean === 'asian_pacific' && (group === 'asian' || group === 'nhpi')) && !(group === 'people_of_color' && mean === 'people_of_color')) flags.push(`label means ${mean} but race_group=${group}`);
    if (label && /mixed\/other/i.test(label)) flags.push('label "Mixed/other" merges multiracial and other');
    if (code && /^0[1-8]$/.test(code) && mean && sysA[code] !== mean && mean !== 'all' && !(mean === 'asian_pacific')) flags.push(`code ${code} is "${sysA[code]}" in the 2-digit system but labelled ${label}`);
    if (code && group && /^0[1-8]$/.test(code) && sysA[code] !== group) flags.push(`code ${code} (${sysA[code]}) carries race_group=${group}`);
    if (code) (byCode[code] ??= new Set()).add(`${group}/${label}`);
    if (group) (byGroup[group] ??= new Set()).add(code);
    rows.push({ file, code, group, label, cells_sampled: n, flags });
  }
  const f = [];
  for (const [c, s] of Object.entries(byCode)) { const groups = new Set([...s].map((x) => x.split('/')[0]).filter(Boolean)); const labs = new Set([...s].map((x) => meaning(x.split('/').slice(1).join('/'))).filter(Boolean)); if (groups.size > 1 || labs.size > 1) f.push(`code ${c} maps to several groups/meanings: ${[...s].join(' ; ')}`); }
  for (const [g, s] of Object.entries(byGroup)) if (g && s.size > 1 && ![...s].every((x) => x === '')) f.push(`group ${g} appears under codes ${[...s].join(',')}`);
  if (f.length) flagsByFile[file] = f;
}
const flagged = rows.filter((r) => r.flags.length);
fs.writeFileSync(path.join(OUT, 'code-sweep-analysis.json'), JSON.stringify({ rows, flagsByFile }, null, 1));
const sum = {}; for (const r of flagged) for (const f of r.flags) { const k = f; (sum[k] ??= { files: new Set(), cells: 0, ex: [] }); sum[k].files.add(r.file); sum[k].cells += r.cells_sampled; if (sum[k].ex.length < 1) sum[k].ex.push(`${r.code}|${r.group}|${r.label}`); }
for (const [k, v] of Object.entries(sum).sort((a, b) => b[1].cells - a[1].cells)) console.log(String(v.files.size).padStart(4) + 'f ' + String(v.cells).padStart(7) + ' ' + k + '  e.g. ' + v.ex[0]);
console.log('files with per-file code inconsistencies:', Object.keys(flagsByFile).length);
