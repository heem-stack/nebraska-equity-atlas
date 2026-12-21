#!/usr/bin/env node
/** Writes one hand-back note per owning domain session from reports/coverage-matrix.json + coverage-allow.json:
 *  node scripts/data-quality/coverage-handoff.mjs [--out=<dir>]   (default: C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/<main>/coverage-handoff) */
import fs from 'node:fs';
import path from 'node:path';
import { __dirname } from './lib.mjs';
const out = (process.argv.find((a) => a.startsWith('--out=')) ?? '').slice(6) || 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/coverage-handoff';
const snap = JSON.parse(fs.readFileSync(path.join(__dirname, 'reports', 'coverage-matrix.json'), 'utf8'));
const allow = JSON.parse(fs.readFileSync(path.join(__dirname, 'coverage-allow.json'), 'utf8')).allow;
const byOwner = {};
for (const [k, a] of Object.entries(allow)) (byOwner[a.owner] ??= []).push([k, a]);
fs.mkdirSync(out, { recursive: true });
const sample = {};
for (const f of snap.families) for (const c of f.cells ?? []) if (c.open && !c.info) { const k = `${c.id}|${c.level}`; (sample[k] ??= { races: new Set(), years: new Set(), geos: [] }); sample[k].races.add(c.race); sample[k].years.add(c.year); for (const g of c.openSamples ?? []) if (sample[k].geos.length < 6) sample[k].geos.push(g); }
for (const [owner, items] of Object.entries(byOwner)) {
  items.sort((a, b) => b[1].maxOpen - a[1].maxOpen);
  const lines = [`# Coverage hand-back for ${owner}`, '', `Source: independent Census-API denominator (scripts/data-quality/build-coverage-matrix.mjs, snapshot ${snap.generatedAt}). Each line is an (indicator, level) where the SOURCE publishes cells (universe >= ${snap.minDenominator}) that our served data does not carry. Fix = wire them, or reply with evidence that the source does not publish them.`, '', '| indicator | level | open cells | races | years | sample geo ids |', '|---|---|---|---|---|---|'];
  for (const [k, a] of items) { const [id, level] = k.split('|'); const s = sample[k]; lines.push(`| ${id} | ${level} | ${a.maxOpen} | ${[...(s?.races ?? [])].join(',')} | ${[...(s?.years ?? [])].sort().join(',')} | ${(s?.geos ?? []).join(' ')} |`); }
  fs.writeFileSync(path.join(out, `${owner}.md`), lines.join('\n') + '\n');
  console.log(owner, items.length, 'lines,', items.reduce((a, [, b]) => a + b.maxOpen, 0), 'open cells');
}
