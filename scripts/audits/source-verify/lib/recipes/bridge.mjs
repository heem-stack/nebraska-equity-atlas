// source-verify / lib / recipes / bridge.mjs: a long-lived Python worker (py_worker.py) that runs a pull generator's OWN predicate code against the labels of one vintage.
// Used for generators whose selectors are Python functions (medicaid health insurance, vital births): the manifest records the lines the generator itself resolves.
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../paths.mjs';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'py_worker.py');

export function openBridge({ dir, bridge }) {
  const child = spawn('python', ['-I', WORKER], { stdio: ['pipe', 'pipe', 'pipe'], cwd: path.join(ROOT, dir) });
  const rl = readline.createInterface({ input: child.stdout });
  const waiting = [];
  let stderr = '';
  rl.on('line', (l) => { const w = waiting.shift(); if (w) { try { w.resolve(JSON.parse(l)); } catch (e) { w.reject(new Error('bridge: bad line ' + l.slice(0, 120))); } } });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('exit', (code) => { for (const w of waiting.splice(0)) w.reject(new Error(`python bridge exited (${code}): ${stderr.slice(-400)}`)); });
  const send = (obj) => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); child.stdin.write(JSON.stringify(obj) + '\n'); });
  child.stdin.write(JSON.stringify({ dir: path.join(ROOT, dir), bridge }) + '\n');
  return {
    list: async () => (await send({ op: 'list' })).instances,
    resolve: (i, table, labels) => send({ op: 'resolve', i, table, labels }),
    close: () => { try { child.stdin.end(); } catch { /* already closed */ } },
  };
}
