/**
 * scripts/fetch-legislation.mjs
 *
 * Data-analyst pipeline: fetch ALL Nebraska bills from LegiScan and write to
 * public/data/legislation_bills.json.
 *
 * Usage:
 *   node --env-file=.env.local scripts/fetch-legislation.mjs
 *
 * Requires LEGISCAN_API_KEY in environment (server-side only — NEVER expose to browser).
 *
 * Strategy:
 *   1. getSessionList → find Nebraska sessions (non-special, 2023+)
 *   2. getMasterListRaw → get every bill's change_hash for each session
 *   3. Compare change_hash against existing JSON to skip unchanged bills
 *   4. getBill (rate-limited) → fetch full details for new/changed bills only
 *   5. Verify count matches master list; report any gaps
 *   6. Write updated JSON preserving all bill fields
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT_PATH = join(ROOT, 'public', 'data', 'legislation_bills.json');

// ── LegiScan API helpers ──────────────────────────────────────────────────────

const API_KEY = process.env.LEGISCAN_API_KEY;
if (!API_KEY) {
  console.error('ERROR: LEGISCAN_API_KEY is not set.');
  console.error('Run with: node --env-file=.env.local scripts/fetch-legislation.mjs');
  process.exit(1);
}

/** Delay ms (default 60ms ≈ 16 req/s, well under LegiScan limits). */
const sleep = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/** Call LegiScan REST API. Throws on HTTP or status errors. */
async function legiScan(op, params = {}) {
  const url = new URL('https://api.legiscan.com/');
  url.searchParams.set('key', API_KEY);
  url.searchParams.set('op', op);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`HTTP ${res.status} calling ${op}`);
  const json = await res.json();
  if (json.status !== 'OK') throw new Error(`LegiScan error on ${op}: ${json.alert?.message ?? json.status}`);
  return json;
}

/** Retry up to 3 times with exponential back-off. */
async function legiScanRetry(op, params = {}, retries = 3) {
  let delay = 500;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await legiScan(op, params);
    } catch (err) {
      if (attempt === retries) throw err;
      console.warn(`  Retry ${attempt}/${retries} for ${op}:`, err.message);
      await sleep(delay);
      delay *= 2;
    }
  }
}

// ── Status-code mapping (LegiScan numeric → human label) ─────────────────────

function mapStatus(code) {
  switch (Number(code)) {
    case 1:  return 'Introduced';
    case 2:  return 'Introduced';   // Engrossed / in committee
    case 3:  return 'Passed';       // Enrolled (sent to governor)
    case 4:  return 'Passed';       // Passed
    case 5:  return 'Passed';       // Signed into law
    case 6:  return 'Dead/Failed';
    case 7:  return 'Dead/Failed';  // Vetoed / pocket vetoed
    case 11: return 'Passed';       // Sent to Governor
    default: return 'Introduced';
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Load existing bill JSON (keyed by id) for change detection. */
function loadExisting() {
  if (!existsSync(OUT_PATH)) return new Map();
  try {
    const arr = JSON.parse(readFileSync(OUT_PATH, 'utf8'));
    return new Map(arr.map((b) => [String(b.id), b]));
  } catch {
    return new Map();
  }
}

/** Extract the most useful bill fields from a LegiScan getBill response. */
function transformBill(bill, sessionName) {
  const history = Array.isArray(bill.history) ? bill.history : [];
  const sponsors = Array.isArray(bill.sponsors) ? bill.sponsors : [];
  const subjects = Array.isArray(bill.subjects) ? bill.subjects : [];

  return {
    id:              String(bill.bill_id),
    number:          bill.bill_number ?? '',
    bill_type:       bill.bill_type ?? 'B',
    chamber:         'Legislature',
    session:         sessionName,
    title:           bill.title ?? '',
    summary:         bill.description || bill.title || '',
    status:          mapStatus(bill.status),
    status_code:     String(bill.status ?? 1),
    status_date:     bill.status_date ?? '',
    introduced:      history[0]?.date ?? bill.status_date ?? '',
    sponsor:         sponsors[0]?.name ?? '',
    equity_flag:     false,
    keywords_raw:    bill.keywords ?? '',
    domains:         subjects.map((s) => (s.subject_name ?? '').toLowerCase()),
    last_action:     history.at(-1)?.action ?? '',
    last_action_date: history.at(-1)?.date ?? '',
    url:             bill.url ?? '',
  };
}

// ── Main pipeline ─────────────────────────────────────────────────────────────

async function main() {
  console.log('=== LegiScan Nebraska Legislation Fetch ===\n');
  const existing = loadExisting();
  console.log(`Existing bills in JSON: ${existing.size}`);

  // ── 1. Get session list for Nebraska ──────────────────────────────────────
  console.log('\n[1] Fetching Nebraska session list...');
  const sessionsResp = await legiScan('getSessionList', { state: 'NE' });
  const allSessions = sessionsResp.sessions ?? [];

  // Keep non-special sessions from 2023+ (adjust range to include older sessions if needed)
  const sessions = allSessions.filter(
    (s) => s.special === 0 && Number(s.year_start) >= 2023
  );
  console.log('Relevant sessions:');
  sessions.forEach((s) => console.log(`  ${s.session_id}: ${s.session_name} (${s.year_start}–${s.year_end})`));

  if (sessions.length === 0) {
    console.error('No matching sessions found. Adjust year filter.');
    process.exit(1);
  }

  // ── 2. Get master list for each session ───────────────────────────────────
  const masterLists = [];
  let masterTotal = 0;

  for (const session of sessions) {
    console.log(`\n[2] getMasterListRaw for session ${session.session_id} (${session.session_name})...`);
    await sleep();
    const resp = await legiScanRetry('getMasterListRaw', { id: session.session_id });
    const masterlist = resp.masterlist ?? {};

    // Filter out non-bill entries (the response has a 'session' metadata key)
    const billEntries = Object.values(masterlist).filter(
      (entry) => typeof entry === 'object' && 'bill_id' in entry
    );
    console.log(`  Bills in master list: ${billEntries.length}`);
    masterTotal += billEntries.length;
    masterLists.push({ session, billEntries });
  }

  console.log(`\nTotal bills across sessions: ${masterTotal}`);

  // ── 3. Determine which bills need a getBill fetch ─────────────────────────
  const toFetch = [];
  const keepFromExisting = [];

  for (const { session, billEntries } of masterLists) {
    for (const entry of billEntries) {
      const id = String(entry.bill_id);
      const existingBill = existing.get(id);
      if (existingBill && existingBill._change_hash === entry.change_hash) {
        // Unchanged — reuse existing data
        keepFromExisting.push(existingBill);
      } else {
        toFetch.push({ id, entry, session });
      }
    }
  }

  console.log(`Bills unchanged (reusing): ${keepFromExisting.length}`);
  console.log(`Bills to fetch from API:   ${toFetch.length}`);

  // ── 4. Fetch full bill details for new/changed bills ─────────────────────
  const fetched = [];
  let errors = 0;

  for (let i = 0; i < toFetch.length; i++) {
    const { id, entry, session } = toFetch[i];
    await sleep(60); // ≈ 16 req/s

    try {
      const resp = await legiScanRetry('getBill', { id });
      const bill = resp.bill;
      const transformed = transformBill(bill, session.session_name);
      transformed._change_hash = entry.change_hash; // store for future change detection
      fetched.push(transformed);
    } catch (err) {
      console.warn(`  [!] Bill ${id}: ${err.message}`);
      errors++;
    }

    if ((i + 1) % 100 === 0 || i === toFetch.length - 1) {
      console.log(`  Progress: ${i + 1}/${toFetch.length} fetched | ${errors} errors`);
    }
  }

  // ── 5. Merge and verify ───────────────────────────────────────────────────
  const allBills = [...keepFromExisting, ...fetched];

  console.log('\n=== DATA-ANALYST VERIFICATION ===');
  console.log(`Master list total:  ${masterTotal}`);
  console.log(`Bills in output:    ${allBills.length}`);
  console.log(`Fetch errors:       ${errors}`);

  const gap = masterTotal - allBills.length;
  if (gap !== 0) {
    console.warn(`[!] GAP: ${Math.abs(gap)} bills ${gap > 0 ? 'missing' : 'extra'} vs master list`);
  } else {
    console.log('[✓] Count matches master list — no gaps');
  }

  // Status distribution
  const statuses = {};
  allBills.forEach((b) => { statuses[b.status] = (statuses[b.status] ?? 0) + 1; });
  console.log('Status distribution:', JSON.stringify(statuses));

  // Session distribution
  const sessionCounts = {};
  allBills.forEach((b) => { sessionCounts[b.session] = (sessionCounts[b.session] ?? 0) + 1; });
  console.log('Session distribution:', JSON.stringify(sessionCounts));

  if (errors > 0) {
    console.warn(`\n[!] ${errors} bills had fetch errors and are missing from output.`);
    console.warn('    Re-run the script to retry; unchanged bills will be skipped.');
  }

  // ── 6. Write output ───────────────────────────────────────────────────────
  // Remove internal _change_hash before writing (not part of the public schema)
  const output = allBills.map(({ _change_hash: _, ...b }) => b);
  // Restore _change_hash on disk for future change detection
  writeFileSync(OUT_PATH, JSON.stringify(allBills, null, 2));
  console.log(`\n[✓] Written ${allBills.length} bills to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error('\nFATAL:', err.message);
  process.exit(1);
});
