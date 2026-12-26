#!/usr/bin/env node
/**
 * build-region-crosswalk.mjs -- stat-datawriter (agreed order with topic-rural-data, stat-ui, stat-disparity): adds one geo_crosswalk.json entry per pooled rural/urban
 * area of public/data/geo_rural_classification.json `pools`: { geography_id: 'rural_pool:<key>', geography_type: 'region', name, parent_county: '', parent_cbsa: '', pooled: true }.
 * Pooled areas are NOT geographies in the usual sense (they are never ranked, mapped, or fed to the REI); the entries only make their ids resolvable (lint GEO_ID_REGION,
 * validator ORPHAN_GEO, shard builder level 'region'). Idempotent; --revert removes them. The 'nebraska' reference pool is included (the pooled files carry rows for it: the all-state partition total).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const XW = path.join(ROOT, 'public', 'data', 'geo_crosswalk.json');
// atomic write with retries: Windows refuses to open a file another process (a test run, an editor) holds
function write(rows) { for (let a = 0; a < 20; a++) { try { fs.writeFileSync(XW + '.tmp', JSON.stringify(rows)); fs.renameSync(XW + '.tmp', XW); return; } catch (e) { if (a === 19) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500); } } }
const cw = JSON.parse(fs.readFileSync(XW, 'utf8'));
const base = cw.filter((e) => e.geography_type !== 'region');
if (process.argv.includes('--revert')) { write(base); console.log(`removed ${cw.length - base.length} region entries`); process.exit(0); }
const pools = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_rural_classification.json'), 'utf8')).pools;
const regions = Object.entries(pools).map(([k, p]) => ({ geography_id: `rural_pool:${k}`, geography_type: 'region', name: p.label, parent_county: '', parent_cbsa: '', pooled: true }));
write([...base, ...regions]);
console.log(`crosswalk ${cw.length} -> ${base.length + regions.length} (${regions.length} region entries)`);
