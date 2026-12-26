#!/usr/bin/env node
/** Extract the served rows of every registry series listed 'unverified' in stat-census-series-coverage.csv into extract tag 'unspec' (used by discover.mjs and the non-ACS verifiers). */
import fs from 'node:fs';
import path from 'node:path';
import { extract } from './lib/served.mjs';
const F = process.env.CENSUS_VERIFY_REPORTS || 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const ids = new Set(fs.readFileSync(path.join(F, 'stat-census-series-coverage.csv'), 'utf8').split('\n').slice(1).filter((l) => /,unverified,/.test(l)).map((l) => l.split(',')[0]));
for (const x of (process.argv.find((a) => a.startsWith('--extra=')) || '').slice(8).split(',').filter(Boolean)) ids.add(x);
console.log(ids.size, JSON.stringify(extract(ids, { tag: 'unspec' })));
