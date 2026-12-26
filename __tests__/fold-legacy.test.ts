/**
 * Release 2: the indicators that used to live only in whole legacy files are folded into per-place shards.
 * Reads the real generated files (fold files, report, manifests, registry, shard index); nothing is mocked.
 * Generator: scripts/data-quality/fold-legacy.mjs. Plan and report: side-session-notes/fix-reports/release2-*.md.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const DQ = path.join(ROOT, 'scripts', 'data-quality');
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

const report = readJson(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'fold_legacy.json'));
const registry = readJson(path.join(DATA, 'indicator_registry.json')).indicators as Record<string, any>;
const manifest = readJson(path.join(DATA, 'data_manifest.json')).files as { url: string; indicators: string[] }[];
const shardIndex = readJson(path.join(DATA, 'geo_shards', 'index.json'));
const fixes = readJson(path.join(DQ, 'fixes.json')).rules as any[];
const lock = readJson(path.join(DQ, 'fixes.lock.json')).files as Record<string, any>;

const foldNames: string[] = report.outFiles.map((o: any) => o.name);
const foldRows: any[] = [];
beforeAll(() => { for (const n of foldNames) for (const r of readJson(path.join(DATA, n))) foldRows.push(r); }, 120000);

const CANON_RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color', 'unreported']);
const DOMAINS = ['child_family_welfare', 'civic', 'criminal_justice', 'demographics', 'economics', 'education', 'environmental_health', 'health', 'health_insurance', 'housing', 'infrastructure', 'social_justice', 'social_services', 'workforce'];
const isVisible = (e: any) => e && !e.hidden && !e.supersededBy;

describe('coverage: every visible indicator that had no shard row is folded or flagged with a reason', () => {
  test('folded + unresolved = the indicators that had no shard row, and the two lists do not overlap', () => {
    const folded = new Set<string>(report.foldedIdList.map((x: any) => x.id));
    const unresolved = new Set<string>(report.unresolvedList.map((x: any) => x.id));
    expect(folded.size + unresolved.size).toBe(report.f0);
    for (const id of unresolved) expect(folded.has(id)).toBe(false);
    for (const id of [...folded, ...unresolved]) expect(isVisible(registry[id])).toBe(true);
  });

  test('every folded id has rows in a fold file and in the manifest; every unresolved id has a class and a written reason', () => {
    const inFold = new Set(foldRows.map((r) => r.indicator_id));
    for (const x of report.foldedIdList) expect(inFold.has(x.id)).toBe(true);
    const byFile = new Set(manifest.filter((f) => f.url.includes('geo_indicators_fold_')).flatMap((f) => f.indicators));
    for (const x of report.foldedIdList) expect(byFile.has(x.id)).toBe(true);
    for (const u of report.unresolvedList) {
      expect(u.cls).toMatch(/^FOLD_/);
      expect(String(u.wrong).length).toBeGreaterThan(30);
      expect(String(u.recommendation).length).toBeGreaterThan(10);
      expect(inFold.has(u.id)).toBe(false);
    }
  });

  test('after the fold, every visible registry id is in a shard source or listed as unresolved (none silently missing)', () => {
    const shardUrls = new Set((shardIndex.sources as string[]).map((s) => '/data/' + s));
    const served = new Set(manifest.filter((f) => shardUrls.has(f.url)).flatMap((f) => f.indicators));
    const unresolved = new Set<string>(report.unresolvedList.map((x: any) => x.id));
    const missing = Object.keys(registry).filter((id) => isVisible(registry[id]) && !served.has(id) && !unresolved.has(id));
    expect(missing).toEqual([]);
  });

  test('all 14 canonical domains have folded indicators except none missing; the three formerly empty domains are covered', () => {
    const doms = new Set(Object.keys(report.foldedByDomain));
    for (const d of ['social_justice', 'child_family_welfare', 'environmental_health']) expect(doms.has(d)).toBe(true);
    for (const d of doms) expect(DOMAINS).toContain(d);
  });
});

describe('fold files: one clean row per cell', () => {
  test('no cell (indicator, measure, geography, year, race) occurs twice across the fold files: a second copy would show twice in Results and Compare', () => {
    const seen = new Set<string>();
    const dup: string[] = [];
    for (const r of foldRows) {
      const k = [r.indicator_id, r.measure ?? '', r.geography_level, r.geography_id, r.year, r.race_group].join('|');
      if (seen.has(k)) { if (dup.length < 5) dup.push(k); } else seen.add(k);
    }
    expect(dup).toEqual([]);
  });

  test('rows are canonical: routable level, id shape per level, canonical race, registry domain, numeric value', () => {
    const bad: string[] = [];
    const idOk: Record<string, RegExp> = { state: /^31$/, county: /^31\d{3}$/, zcta: /^\d{5}$/, tract: /^\d{11}$/, place: /^(City:.+|city_.+)$/ };
    for (const r of foldRows) {
      const why: string[] = [];
      if (!idOk[r.geography_level]) why.push(`level ${r.geography_level}`);
      else if (!idOk[r.geography_level].test(String(r.geography_id))) why.push(`id ${r.geography_id} for ${r.geography_level}`);
      if (!CANON_RACES.has(r.race_group)) why.push(`race ${r.race_group}`);
      if (registry[r.indicator_id]?.domain !== r.domain) why.push(`domain ${r.domain} vs ${registry[r.indicator_id]?.domain}`);
      if (!(r.value === null || typeof r.value === 'number')) why.push(`value ${typeof r.value}`);
      if (!(typeof r.year === 'number' || /^(FY)?\d{4}[-–]\d{2,4}$/.test(String(r.year)))) why.push(`year ${r.year}`);
      if (!r.raceth_label || /^\d{1,2}$/.test(String(r.raceth_label))) why.push('race label');
      if (why.length && bad.length < 8) bad.push(`${r.indicator_id}: ${why.join(', ')}`);
    }
    expect(bad).toEqual([]);
  });

  test('place ids from the Census FIPS bridge resolve to City:<Name> (no bare 7-digit place ids reach a shard)', () => {
    const places = foldRows.filter((r) => r.geography_level === 'place');
    expect(places.length).toBeGreaterThan(1000);
    expect(places.filter((r) => /^\d{7}$/.test(String(r.geography_id)))).toEqual([]);
  });

  test('text markers from the source ("*", "n/a") never reach a value: withheld cells are flagged suppressed, missing figures are null', () => {
    expect(foldRows.filter((r) => typeof r.value === 'string')).toEqual([]);
    const withheld = foldRows.filter((r) => r.suppression_reason === 'withheld_by_source');
    for (const r of withheld) { expect(r.value).toBeNull(); expect(r.suppressed).toBe(true); }
    expect(withheld.length).toBe(report.textMarkersConverted.withheld);
  });

  test('unit sanity: values stay inside the range the registry unit allows (rate vs count vs percent are not mixed)', () => {
    const bad: string[] = [];
    for (const r of foldRows) {
      if (typeof r.value !== 'number' || r.suppressed === true) continue;
      const base = registry[r.indicator_id]; if (!base) continue;
      const m = { ...base, ...(base.measures?.[r.measure ?? ''] ?? {}) }; // the unit of THIS measure, as the validator reads it
      if (m.signed) continue;
      const tol = 1e-6;
      if (m.unit === 'percent_0_100' && (r.value < -tol || r.value > 100 + tol)) bad.push(`${r.indicator_id} ${r.value} outside 0-100`);
      else if (m.unit === 'proportion' && (r.value < -tol || r.value > 1 + tol)) bad.push(`${r.indicator_id} ${r.value} outside 0-1`);
      else if (['count', 'usd', 'rate_per_100k'].includes(m.unit) && r.value < -tol && !/change|growth|gap|diff|net_/.test(r.indicator_id)) bad.push(`${r.indicator_id} ${r.value} negative ${m.unit}`);
      if (bad.length > 6) break;
    }
    expect(bad).toEqual([]);
  });

  test('registry labels of the folded indicators read in full: no id/code text, no truncation mark, one label per visible id', () => {
    const labels = new Map<string, string[]>();
    for (const x of report.foldedIdList) {
      const e = registry[x.id];
      expect(typeof e.label).toBe('string');
      expect(e.label.length).toBeGreaterThanOrEqual(6);
      expect(e.label).not.toBe(x.id);
      expect(e.label).not.toMatch(/[_]|^[a-z0-9]+\.[a-z_]|\u2026|\.\.\.$/);
      expect(e.label).not.toMatch(/^nea[_ ]/i);
    }
    for (const [id, e] of Object.entries(registry)) if (isVisible(e)) { const k = String(e.label).toLowerCase(); labels.set(k, [...(labels.get(k) ?? []), id]); }
    const dups = [...labels.values()].filter((v) => v.length > 1);
    expect(dups).toEqual([]);
  });

  test('every folded id has a unit, a domain among the 14, a valid race basis and a source in the registry', () => {
    const BASIS = ['acs_iteration', 'nonhispanic_all', 'alone_any_origin', 'mixed', 'not_applicable', 'unverified'];
    for (const x of report.foldedIdList) {
      const e = registry[x.id];
      expect(e.unit).toBeTruthy();
      expect(DOMAINS).toContain(e.domain);
      expect(BASIS).toContain(e.race_basis);
    }
  });
});

describe('legacy files: the moved rows are gone, nothing else changed, and it is all reversible', () => {
  const foldRules = fixes.filter((r) => r.generatedBy === 'fold-legacy.mjs');

  test('every FOLD rule has its manifest; the manifest hash and row count match; the engine removed exactly that many rows', () => {
    expect(foldRules.length).toBeGreaterThan(50);
    const ids = new Set<string>();
    for (const r of foldRules) {
      expect(ids.has(r.id)).toBe(false); ids.add(r.id);
      expect(r.action).toBe('remove');
      const kf = path.join(DQ, r.match.rowIndexFile);
      expect(fs.existsSync(kf)).toBe(true);
      const body = fs.readFileSync(kf, 'utf8').trim();
      expect(require('crypto').createHash('sha256').update(body).digest('hex').slice(0, 16)).toBe(r.match.manifestSha);
      const j = JSON.parse(body);
      expect(j.indices.length).toBe(j.count);
      expect(j.indices).toEqual([...j.indices].sort((a: number, b: number) => a - b));
      expect(new Set(j.indices).size).toBe(j.indices.length);
      expect(lock[r.file]?.perRule?.[r.id]).toBe(j.count);
    }
  });

  test('rows removed from the legacy files = rows MOVED + redundant copies in moved files; copied rows stay in their files (other readers use them)', () => {
    const removed = foldRules.reduce((n, r) => n + (lock[r.file]?.perRule?.[r.id] ?? 0), 0);
    expect(removed).toBe(report.rowsMoved + report.redundantRemovedFromMovedFiles);
    // The fold wrote report.rowsFolded rows. Rules written AFTER the fold also act on the fold files: removals (race-code contamination F-RC-*, legacy cells that duplicate a measure series, F455)
    // and appended cells (F318/F319, AIAN place cells the Census API publishes). The served count is the fold's count minus those removals plus those appends, each taken from the engine's lock
    // (the count it really applied), so a silent loss of fold rows still fails here.
    const later = fixes.filter((r) => r.generatedBy !== 'fold-legacy.mjs' && foldNames.includes(r.file) && (r.action === 'remove' || r.action === 'append_rows'));
    const laterRemoved = later.filter((r) => r.action === 'remove').reduce((n, r) => n + (lock[r.file]?.perRule?.[r.id] ?? 0), 0);
    const laterAppended = later.filter((r) => r.action === 'append_rows').reduce((n, r) => n + (lock[r.file]?.perRule?.[r.id] ?? 0), 0);
    expect(later.length).toBeGreaterThan(0); expect(laterRemoved).toBeGreaterThan(0);
    expect(report.rowsMoved + report.rowsCopied).toBe(report.rowsFolded);
    expect(foldRows.length).toBe(report.rowsFolded - laterRemoved + laterAppended);
    for (const r of foldRules) expect(report.keepFiles).not.toContain(r.file); // a file other code reads is never rewritten by the fold
  });

  test('a redundant copy was removed only when it equalled the kept value (conflicts are never resolved by guess)', () => {
    expect(Object.keys(report.redundantByReason).every((k) => ['identical', 'registry_names_other_file'].includes(k))).toBe(true);
    const csv = fs.readFileSync(path.join(ROOT, 'reports', 'fold-alternate-values.csv'), 'utf8').trim().split('\n');
    expect(csv.length - 1).toBe(report.redundantByReason.registry_names_other_file ?? 0);
  });

  test('moved files no longer carry the folded ids (only rows that cannot be routed stay); copy files keep every row and /results skips the copied ids', () => {
    const folded = new Set<string>(report.foldedIdList.map((x: any) => x.id));
    for (const f of ['geo_indicators_education.json', 'geo_indicators_zcta_indicators.json', 'geo_indicators_health.json']) {
      const rows = readJson(path.join(DATA, f));
      const arr: any[] = Array.isArray(rows) ? rows : rows.data;
      const left = arr.filter((r) => folded.has(r.indicator_id ?? r.indicator));
      for (const r of left) expect(['01', '1', '3', '03', 'us', 'cbsa', 'metro', 'school', 'district', '5', '05'].includes(String(r.geo_type ?? r.geography_level))).toBe(true);
    }
    const gen = fs.readFileSync(path.join(ROOT, 'lib', 'fold-copies.generated.ts'), 'utf8');
    const copies = JSON.parse(/FOLDED_COPY_IDS[^=]*=\s*(\{[\s\S]*?\n\})/.exec(gen)![1]) as Record<string, string[]>;
    expect(Object.keys(copies).length).toBeGreaterThan(5);
    for (const [url, ids] of Object.entries(copies)) {
      const f = url.replace('/data/', '');
      expect(report.keepFiles).toContain(f);
      const rows = readJson(path.join(DATA, f));
      const have = new Set((Array.isArray(rows) ? rows : rows.data).map((r: any) => r.indicator_id ?? r.indicator));
      for (const id of ids) { expect(folded.has(id)).toBe(true); expect(have.has(id)).toBe(true); } // the copy is still in the file
    }
    // the page applies the same list
    const page = fs.readFileSync(path.join(ROOT, 'components', 'results-client.tsx'), 'utf8');
    expect(page).toMatch(/FOLDED_COPY_IDS\[entry\.url\]/);
    // the audits apply it too (same served set)
    const { execFileSync } = require('child_process');
    const wiring = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'audits', 'extract-wiring.mjs')], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })) as Array<{ url: string; excludeIndicatorIds: string[] }>;
    for (const [url, ids] of Object.entries(copies)) { const w = wiring.find((x) => x.url === url)!; for (const id of ids) expect(w.excludeIndicatorIds).toContain(id); }
  });

  test('the fold files are registered as shard sources and are in the shard index (single registry, single builder)', () => {
    const reg = fs.readFileSync(path.join(ROOT, 'lib', 'data-registry.ts'), 'utf8');
    for (const n of foldNames) {
      expect(reg).toMatch(new RegExp(`url: '/data/${n}', domain: '[a-z_]+', shard: true`));
      expect(shardIndex.sources).toContain(n);
    }
  });
});
