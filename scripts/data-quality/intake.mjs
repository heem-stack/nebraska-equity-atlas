#!/usr/bin/env node
/**
 * Intake sweep: runs `validate.mjs --file` (strict) on every public/data/geo_indicators_*.json that is NOT wired yet
 * (or on the files named with --only=substr), two at a time, and writes reports/intake.json: { file: {ok, errors:[...]} }.
 *   node scripts/data-quality/intake.mjs [--only=housing_acs5] [--all-unwired]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA_DIR, __dirname, ROOT, urlOf } from './lib.mjs';
import { extractWiring } from '../audits/extract-wiring.mjs';

const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').split('=')[1];
const wired = new Set(extractWiring().map((w) => w.url));
const files = fs.readdirSync(DATA_DIR).filter((f) => /^geo_indicators_.*\.json$/.test(f) && !wired.has('/data/' + f) && (!only || f.includes(only)));
const outPath = path.join(__dirname, 'reports', 'intake.json');
const res = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const run = (f) => new Promise((resolve) => {
  const tmp = path.join(__dirname, 'reports', `.intake-${process.pid}-${f}.json`);
  const p = spawn(process.execPath, ['--max-old-space-size=4000', path.join(__dirname, 'validate.mjs'), '--file', path.join(DATA_DIR, f), '--json', tmp], { cwd: ROOT, stdio: 'ignore' });
  p.on('exit', (code) => {
    let j = null; try { j = JSON.parse(fs.readFileSync(tmp, 'utf8')); fs.unlinkSync(tmp); } catch {}
    resolve({ f, ok: code === 0, mtime: fs.statSync(path.join(DATA_DIR, f)).mtimeMs, failing: (j?.failing ?? []).slice(0, 12).map((x) => ({ cls: x.cls, ind: x.ind, measure: x.measure, count: x.count, sample: String(x.sample ?? '').slice(0, 160) })), warnClasses: j ? Object.fromEntries(Object.entries(j.byCls).filter(([, v]) => v.severity !== 'error').map(([k, v]) => [k, v.count])) : null });
  });
});
const queue = files.filter((f) => !(res[f] && res[f].mtime === fs.statSync(path.join(DATA_DIR, f)).mtimeMs && res[f].registryStamp === fs.statSync(path.join(DATA_DIR, 'indicator_registry.json')).mtimeMs));
let pass = 0, fail = 0;
await Promise.all([0, 1].map(async () => {
  while (queue.length) {
    const f = queue.shift();
    const r = await run(f);
    res[f] = { ...r, registryStamp: fs.statSync(path.join(DATA_DIR, 'indicator_registry.json')).mtimeMs };
    r.ok ? pass++ : fail++;
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${f}${r.ok ? '' : '  ' + r.failing.map((x) => `${x.cls}${x.ind ? ':' + x.ind : ''}(${x.count})`).join(' ')}`);
    fs.writeFileSync(outPath, JSON.stringify(res));
  }
}));
console.log(`intake: ${pass} pass, ${fail} fail, ${files.length} unwired files total`);
