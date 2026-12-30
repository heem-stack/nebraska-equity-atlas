// source-verify / lib / recipes / util.mjs: helpers shared by the ACS recipe adapters (generator declaration -> verifier spec).
// An adapter READS the pull generator's own declaration (a Python spec module run through python, or a JS spec module imported) and emits census-verify style specs,
// so the numbers are never typed twice. Selectors become label regexes over the census-verify normalised label ('Total|Male|Under 5 years', colons removed).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from '../paths.mjs';

/** run a snippet of Python (isolated mode) in a folder of pull specs and return the JSON it prints. The snippet reads declarations only: no network, no key. */
export function pyJson(dir, code) {
  const pre = `import sys, json\nsys.path.insert(0, ${JSON.stringify(path.join(ROOT, dir))})\n`;
  const out = execFileSync('python', ['-I', '-c', pre + code], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out.trim().split('\n').pop());
}

/** escape a literal label segment for use inside a regex */
export const esc = (s) => String(s).replace(/[.*+?^${}()[\]\\|/]/g, '\\$&');

/**
 * a Python label regex of the disability / health pulls ("Total:!!Male:!!18 to 34 years:!!With a hearing difficulty", full match against the label with 'Estimate!!'
 * removed and colons dropped) -> census-verify item { rx } over the normalised label (colons removed, '!!' -> '|')
 */
export function pyLabelRx(rx) {
  const t = String(rx).replace(/(?<!\?):/g, '').replace(/12-months/g, '12[- ]months').replace(/\[\^!\]/g, '[^|]').replace(/!!/g, '\\|');
  return { rx: '^(?:' + t + ')$' };
}

/** exact label path ('Total!!Male!!Under 5 years') -> item { rx } (literal match, case-insensitive, colons dropped) */
export function pathItem(p) {
  const one = (x) => String(x).replace(/:/g, '').split('!!').map((seg) => esc(seg.replace(/\s+/g, ' ').trim())).join('\\|');
  const alts = Array.isArray(p) ? p : [p];
  return { rx: '^(?:' + alts.map(one).join('|') + ')$' };
}
