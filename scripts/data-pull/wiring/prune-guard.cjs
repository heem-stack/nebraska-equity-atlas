/**
 * prune-guard.cjs -- the safety decision for prune-pages-sources.mjs. Plain CommonJS so both the
 * .mjs script and jest can load it.
 *
 * INCIDENT (2026-12-20): a scratch build ran `CF_PAGES=1 npm run build` in a copy whose public/data
 * was a Windows JUNCTION to the real folder; the prune step MOVED all 229 registered source files out
 * of the real public/data. Rules that make that impossible now:
 *
 *  1. REFUSE unless <root>/public and <root>/public/data are real directories (lstat: not a symlink or
 *     junction -- Node reports Windows junctions as symbolic links) and realpath(public/data) lies inside
 *     realpath(<root>).
 *  2. Destructive MOVE only on a real Cloudflare Pages build: CF_PAGES is set AND CF_PAGES_COMMIT_SHA is
 *     set (Cloudflare's build system sets it; nobody sets it by hand in a scratch build) AND the
 *     explicit opt-in is present: PAGES_PRUNE_CONFIRM=1, or the Cloudflare marker above counts as that
 *     opt-in. A bare CF_PAGES=1 (what scratch builds use) is NOT enough.
 *  3. Outside Cloudflare's CI the script never deletes or moves anything: with PAGES_PRUNE_CONFIRM=1 it
 *     COPIES the sources into .pages-excluded/ (to inspect what would be pruned), otherwise it is a no-op.
 */
const fs = require('fs');
const path = require('path');

function isLink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** @returns {{ mode: 'none'|'copy'|'move'|'refuse', reasons: string[] }} */
function assessPrune({ root, env }) {
  const reasons = [];
  const pagesBuild = !!env.CF_PAGES;
  const confirm = env.PAGES_PRUNE_CONFIRM === '1';
  const cloudflareCI = pagesBuild && !!env.CF_PAGES_COMMIT_SHA;

  if (!pagesBuild && !confirm) return { mode: 'none', reasons: ['not a Pages build and no PAGES_PRUNE_CONFIRM: nothing to do'] };

  // physical-safety checks apply to every mode that touches files
  const publicDir = path.join(root, 'public');
  const dataDir = path.join(publicDir, 'data');
  if (isLink(root)) reasons.push(`working copy root is a symlink/junction: ${root}`);
  if (isLink(publicDir)) reasons.push(`public/ is a symlink/junction: ${publicDir}`);
  if (isLink(dataDir)) reasons.push(`public/data is a symlink/junction: ${dataDir}`);
  let realRoot = null; let realData = null;
  try { realRoot = fs.realpathSync(root); } catch { reasons.push(`cannot resolve root: ${root}`); }
  try { realData = fs.realpathSync(dataDir); } catch { reasons.push(`public/data does not exist: ${dataDir}`); }
  if (realRoot && realData && !inside(realData, realRoot)) reasons.push(`public/data resolves outside the working copy: ${realData} is not inside ${realRoot}`);
  if (reasons.length) return { mode: 'refuse', reasons };

  if (cloudflareCI) return { mode: 'move', reasons: ['real Cloudflare Pages build (CF_PAGES + CF_PAGES_COMMIT_SHA)'] };
  if (confirm) return { mode: 'copy', reasons: ['outside Cloudflare CI: copy only, nothing is removed from public/data'] };
  return { mode: 'none', reasons: ['CF_PAGES is set but this is not a real Cloudflare build (no CF_PAGES_COMMIT_SHA) and PAGES_PRUNE_CONFIRM is not 1: keeping all files'] };
}

module.exports = { assessPrune, isLink, inside };
