#!/usr/bin/env node
/**
 * source-verify / build-manifest.mjs  -  regenerate manifest/source-manifest.json (committed) from the registry + pull-generator specs + origin-rules.json.
 *   node scripts/audits/source-verify/build-manifest.mjs
 * Needs python on PATH (census-verify reads the health_social_infra specs.py through it). No network, no key.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildManifest } from './lib/manifest.mjs';
import { MANIFEST_DIR, atomicWrite } from './lib/paths.mjs';

const { entries, unclassified, generated } = await buildManifest();
const ids = Object.keys(entries).sort();
const lines = ids.map((id) => '  ' + JSON.stringify(id) + ': ' + JSON.stringify(entries[id]));
const text = `{\n"version": 1,\n"generated_by": "scripts/audits/source-verify/build-manifest.mjs",\n"counts": ${JSON.stringify({ series: ids.length, ...generated, backend_acs: ids.filter((i) => entries[i].origin.backend === 'acs').length, unclassified: unclassified.length })},\n"entries": {\n${lines.join(',\n')}\n}\n}\n`;
atomicWrite(path.join(MANIFEST_DIR, 'source-manifest.json'), text);
console.log('manifest written:', ids.length, 'series;', JSON.stringify(generated), 'unclassified', unclassified.length);
if (unclassified.length) fs.writeFileSync(path.join(MANIFEST_DIR, 'unclassified.txt'), unclassified.join('\n') + '\n');
