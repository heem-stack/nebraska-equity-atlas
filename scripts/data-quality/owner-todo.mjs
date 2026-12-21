#!/usr/bin/env node
/** owner-todo.mjs -- writes owner-metadata-todo-<owner>.md (SOURCE_MISSING, RACE_BASIS_UNVERIFIED, VALUE_TWIN) into the session notes folder. Read-only on public/data. */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ROOT, __dirname as DQDIR } from './lib.mjs';

const NOTES = process.env.DQ_NOTES_DIR ?? 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574';
const SCR = process.env.DQ_SCRATCH ?? 'C:/Users/meeha/AppData/Local/Temp/claude/s/990799691233/scratchpad';
const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const rowSrc = JSON.parse(fs.readFileSync(path.join(DQDIR, '.row-sources.json'), 'utf8'));
const races = JSON.parse(fs.readFileSync(path.join(SCR, 'row-races.json'), 'utf8'));
const twins = JSON.parse(fs.readFileSync(path.join(SCR, 'value-twins2.json'), 'utf8'));

// owner: provider manifest membership first, then domain
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const ownerOfManifest = (f) => /^(economics|workforce)/i.test(f) ? 'econ' : /^(housing|demographics|education)/i.test(f) ? 'housing-edu' : /^(health|social|infra)/i.test(f) ? 'health' : /^(justice|civic)/i.test(f) ? 'justice' : null;
const idOwner = {};
for (const f of fs.readdirSync(MAN)) {
  if (!f.endsWith('.json')) continue;
  const o = ownerOfManifest(f); if (!o) continue;
  let j; try { j = JSON.parse(fs.readFileSync(path.join(MAN, f), 'utf8')); } catch { continue; }
  const tbl = j.indicators && typeof j.indicators === 'object' && !Array.isArray(j.indicators) ? j.indicators : j;
  for (const k of Object.keys(tbl)) if (reg[k] && !idOwner[k]) idOwner[k] = o;
}
const byDomain = { economics: 'econ', workforce: 'econ', housing: 'housing-edu', education: 'housing-edu', demographics: 'housing-edu', health: 'health', health_insurance: 'health', child_family_welfare: 'health', infrastructure: 'health', social_services: 'health', environmental_health: 'health', criminal_justice: 'justice', civic: 'justice', social_justice: 'justice' };
const owner = (id) => idOwner[id] ?? byDomain[reg[id]?.domain] ?? 'justice';
const OWNERS = { econ: 'data-gap-econ', 'housing-edu': 'data-gap-housing-edu', health: 'data-gap-health', justice: 'data-gap-justice' };

const evidenceFor = (id, e) => {
  const t = `${id} ${e.label} ${(e.files ?? []).join(' ')}`.toLowerCase();
  if (/brfss/.test(t)) return 'BRFSS publishes mutually exclusive race-ethnicity categories (White non-Hispanic, Black non-Hispanic, Hispanic ...): quote the category list of the pull (the _RACE / _RACEPRV calculated variable or the Socrata `break_out` values) -> nonhispanic_all if every group is "non-Hispanic" except Hispanic.';
  if (/nibrs|fbi|arrest/.test(t)) return 'FBI NIBRS/UCR reports race (White, Black, AIAN, Asian, NHPI) and ethnicity (Hispanic or Latino) as separate fields: unless the pull cross-classifies them, the basis is alone_any_origin; quote the CDE `Arrestee Race`/`Ethnicity` handling in the pull script.';
  if (/mortality|death|(^|_)cdc_mort|heart|stroke|homicide|suicide/.test(t)) return 'CDC WONDER / NCHS: race "single race" with a separate Hispanic-origin field; quote the dataset column description or category labels (they say non-Hispanic when it is the basis).';
  if (/crdc|ccd|naep|nscas|school|enrollment|suspension|discipline|gifted|algebra|calculus|physics|chemistry|biology|ap_/.test(t)) return 'Schools: CRDC/CCD use seven mutually exclusive categories (Hispanic any race; six non-Hispanic races) -> nonhispanic_all; NAEP/NSCAS: quote the reporting-category definition (NAEP: race/ethnicity with Hispanic as its own category). Cite the data dictionary page.';
  if (/qwi/.test(t)) return 'QWI reports race alone (A1-A5, A7) and ethnicity (A1 not Hispanic / A2 Hispanic) as separate dimensions: if the pull uses race x ethnicity=Not Hispanic for the six races and Hispanic separately -> nonhispanic_all; if race alone ignores ethnicity -> alone_any_origin. Quote the pull parameters.';
  if (/acs|b\d{5}|census/.test(t)) return 'ACS: give the table and race-iteration letters (B..I). Iteration H = White alone, not Hispanic; I = Hispanic; B..G = alone any origin (-> acs_iteration). One API `concept` string per table (api.census.gov/data/<year>/acs/acs5/groups/<TABLE><letter>.json) settles it.';
  return 'Quote the source documentation of the race/ethnicity categories (and say whether Hispanic is a separate category and whether single-race groups exclude Hispanics); attach the URL or the category list from the pull.';
};
const suggest = (rl) => {
  if (!rl || !rl.length) return 'no race rows found (only totals?) -> not_applicable';
  const L = rl.map((x) => String(x).toLowerCase());
  const nh = L.filter((x) => /non-?hispanic|not hispanic/.test(x)).length;
  const hisp = L.some((x) => /hispanic|latino/.test(x));
  const only = L.every((x) => /^(all|all races|ne state avg(erage)?|total|overall|ne_state_avg)$/.test(x));
  if (only) return 'only an all-groups row -> not_applicable';
  if (nh >= 2 && hisp) return 'labels carry "non-Hispanic" plus Hispanic -> nonhispanic_all (labels are the evidence)';
  if (L.some((x) => /alone/.test(x)) && !hisp) return 'labels say "alone" and there is no Hispanic row -> alone_any_origin (Hispanic origin not tabulated)';
  if (hisp) return 'a Hispanic row exists next to bare race names -> ambiguous: acs_iteration (White NH only) or nonhispanic_all; needs the source definition';
  return 'no Hispanic row, bare race names -> alone_any_origin or nonhispanic_all; needs the source definition';
};

const out = {}; for (const o of Object.keys(OWNERS)) out[o] = { src: [], rb: [], tw: [] };
for (const [id, e] of Object.entries(reg)) {
  if (e.supersededBy) continue;
  const o = owner(id);
  const miss = !e.source || /^other$/i.test(String(e.source).trim());
  const rr = races[id] ?? { races: [], years: [], levels: [] };
  const yrs = rr.years?.length && rr.years[1] ? `${rr.years[0]}-${rr.years[1]}` : (e.vintage ?? '');
  if (miss) out[o].src.push({ id, label: e.label, files: (e.files ?? []).slice(0, 3).join(', '), years: yrs, hint: Object.keys(rowSrc[id]?.sources ?? {}).slice(0, 3).join(' / ') || '(no row-level source field)' });
  if (e.race_basis === 'unverified') out[o].rb.push({ id, label: e.label, files: (e.files ?? []).slice(0, 2).join(', '), races: (rr.races ?? []).join(' ; '), note: e.race_basis_note ?? '', suggest: suggest(rr.races), evidence: evidenceFor(id, e) });
}
for (const t of twins) {
  const a = reg[t.a], b = reg[t.b]; if (!a || !b) continue;
  if (a.supersededBy === t.b || b.supersededBy === t.a) continue;
  const small = t.sampledA <= t.sampledB ? t.a : t.b, big = small === t.a ? t.b : t.a;
  const rec = t.fractionOfSmaller >= 0.99 && Math.min(t.sampledA, t.sampledB) / Math.max(t.sampledA, t.sampledB) < 0.9
    ? `SUPERSEDE: ${small} looks like a subset of ${big} (100% of its sampled cells are in the larger id). Verify with \`node scripts/data-quality/supersession-pair.mjs ${small} ${big} --abs=0.6\`; if oldOnly = 0, tell data-integrity and ${small} gets supersededBy: ${big}.`
    : t.fractionOfSmaller >= 0.99 ? `KEEP ONE: the two ids are the same series (${(t.fractionOfSmaller * 100).toFixed(0)}% identical). Pick the keeper (the one with the clearer label and more cells), tell data-integrity, the other gets supersededBy.`
    : `REVIEW: ${(t.fractionOfSmaller * 100).toFixed(0)}% of the smaller id's sampled cells are identical but each id has cells the other lacks; keep both but make the labels differ (different vintage/source) OR supersede only after a supersession-pair run shows 0 old-only cells.`;
  const row = { a: t.a, b: t.b, la: a.label, lb: b.label, shared: t.shared, frac: t.fractionOfSmaller, rec };
  const oa = owner(t.a), ob = owner(t.b);
  out[oa].tw.push({ ...row, other: oa === ob ? '' : `(other id owned by ${OWNERS[ob]})` });
  if (ob !== oa) out[ob].tw.push({ ...row, other: `(other id owned by ${OWNERS[oa]})` });
}

const esc = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ');
for (const [o, v] of Object.entries(out)) {
  const L = [];
  L.push(`# Metadata owed by ${OWNERS[o]} (generated ${new Date().toISOString().slice(0, 10)} by data-integrity)`);
  L.push('', `Metadata only: no data file changes, no shard rebuild. Counts: ${v.src.length} ids without a source, ${v.rb.length} ids with an unverified race basis, ${v.tw.length} value-twin pairs.`);
  L.push('', '## How to answer', 'Write ONE file in this notes folder named `owner-answers-' + OWNERS[o] + '.json` (data-integrity reads it with `node scripts/data-quality/apply-owner-answers.mjs <file>`, registers it, rebuilds the registry once):', '```json', JSON.stringify({ source: { '<indicator id>': 'U.S. Census Bureau, American Community Survey 5-year estimates, table B19013 (2009-2024)' }, race_basis: { '<indicator id>': { code: 'acs_iteration', verified: true, why: 'api.census.gov ... concept "MEDIAN HOUSEHOLD INCOME ... (WHITE ALONE, NOT HISPANIC OR LATINO)"; B..G alone any origin; I Hispanic', table: 'B19013' } }, twins: { '<old id>': { supersededBy: '<keeper id>', why: 'supersession-pair: all cells covered' } } }, null, 1), '```');
  L.push('', 'Rules: `source` = publisher + series (+ table/ vintage when known), plain language; never a file name or internal pull id. `race_basis.code` is one of: `acs_iteration` (White = non-Hispanic iteration H, Hispanic = iteration I, the rest alone any origin; groups overlap, never sum), `nonhispanic_all` (all groups non-Hispanic except Hispanic; mutually exclusive), `alone_any_origin` (race alone, Hispanic origin not separated), `mixed` (differs by measure), `not_applicable` (no race groups). `verified: true` only with evidence you can quote (Census API concept string, dataset category list, documentation URL); otherwise give the code you believe and `verified: false`.');
  L.push('', 'Equivalent direct forms, if you prefer to hand me edits: `scripts/data-quality/registry-overrides.json` `{"indicators": {"<id>": {"source": "...", "why": "..."}}}`; `scripts/data-quality/race-basis-overrides.json` `{"ids": {"<id>": {"code": "...", "verified": true, "why": "...", "table": "..."}}}`; or a `source` / `race_basis` key on the id in your provider manifest (`scripts/data-pull/manifests/<yours>_registry.json`). Worked examples already in the repo: `nea_cj_jail_population_count` in `integrity_indicator_metadata.json` (source in the manifest), `health.heart_disease` in race-basis-overrides.json (row labels as evidence).');
  L.push('', `## (a) Ids with no source (${v.src.length})`, '', '| id | label | files | years | hint from the rows |', '|---|---|---|---|---|');
  for (const x of v.src.sort((a, b) => a.id.localeCompare(b.id))) L.push(`| ${esc(x.id)} | ${esc(x.label)} | ${esc(x.files)} | ${esc(x.years)} | ${esc(x.hint)} |`);
  L.push('', `## (b) Ids with unverified race basis (${v.rb.length})`, '', '| id | label | race labels in the rows | what the rows suggest | evidence that would settle it |', '|---|---|---|---|---|');
  for (const x of v.rb.sort((a, b) => a.id.localeCompare(b.id))) L.push(`| ${esc(x.id)} | ${esc(x.label)} | ${esc(x.races)} | ${esc(x.suggest)} | ${esc(x.evidence)} |`);
  L.push('', `## (d) Value twins (${v.tw.length})`, '', 'Two ids carry the same numbers (>= 90% of the smaller id\'s sampled cells identical). Recommendation per pair:', '', '| id A | id B | identical | recommendation |', '|---|---|---|---|');
  for (const x of v.tw) L.push(`| ${esc(x.a)} (${esc(x.la)}) | ${esc(x.b)} (${esc(x.lb)}) ${esc(x.other)} | ${(x.frac * 100).toFixed(0)}% (${x.shared} sampled) | ${esc(x.rec)} |`);
  fs.writeFileSync(path.join(NOTES, `owner-metadata-todo-${OWNERS[o]}.md`), L.join('\n') + '\n');
  console.log(o, 'src', v.src.length, 'rb', v.rb.length, 'tw', v.tw.length);
}
