'use strict';
/**
 * Registry-driven inventory of non-ACS sources: counts per source family, pipeline scripts, access status, and the
 * list of registry series that carry NO source string (legacy fold series with no lineage). Writes stat-apidata-parts/inventory-registry.md
 * and records the no-lineage groups as unverified-no-lineage.
 */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../lib/http.cjs');

const FAM = [
  ['FBI Crime Data Explorer (api.data.gov gateway + keyless mirror)', /FBI|UCR|CDE|NIBRS/i, 'verified (fbi_state, fbi_county, fbi_county2); fold series unverifiable', 'scripts/data-pull/justice/02,03,07,07b,07e,07f,12,17,22,23'],
  ['Census ACS / decennial / CPS (ACS = stat-census)', /American Community Survey|ACS|Census 2010 SF1|PL 94|Decennial|Current Population|CPS/i, 'ACS: stat-census; non-ACS: census_nonacs module', 'scripts/data-pull/{demographics,economics,education,housing,health_social_infra,justice}/'],
  ['Census PEP', /PEP|Population Estimates/i, 'census_nonacs', 'scripts/data-pull/demographics/pep_charv.mjs, justice/01'],
  ['Census SAIPE/SAHIE/QWI/CBP/ABS/Nonemployer/LODES/PUMS', /SAIPE|SAHIE|QWI|Quarterly Workforce|County Business|Annual Business|Nonemployer|LODES|LEHD|PUMS/i, 'census_nonacs', 'scripts/data-pull/economics/*.py'],
  ['BLS LAUS', /BLS|Bureau of Labor|LAUS/i, 'census_nonacs (BLS flat files / API v1)', 'scripts/data-pull/economics/bls_laus.py'],
  ['CDC PLACES / BRFSS / NCHS / WONDER', /BRFSS|PLACES|NCHS|CDC|WONDER|National Vital/i, 'cdc_health', 'scripts/data-pull/health_social_infra/pull_*.py'],
  ['Education (CRDC, NCES CCD, NAEP, College Scorecard, NSCAS)', /Civil Rights Data|CRDC|NCES|NAEP|Scorecard|Department of Education|Nebraska Department of Education/i, 'education (Scorecard keyed via api.data.gov)', 'scripts/data-pull/education/*, justice/08, 21'],
  ['HMDA (CFPB)', /HMDA|CFPB/i, 'hmda', 'scripts/data-pull/housing/hmda.mjs'],
  ['KIDS COUNT (AECF)', /Casey|KidsCount|KIDS COUNT/i, 'other_sources (Cloudflare-protected: likely unverified)', 'fold files'],
  ['BJS / Vera / OJJDP / Stanford Open Policing / Lincoln PD', /BJS|Justice Statistics|Vera|OJJDP|Stanford|Lincoln Police/i, 'other_sources', 'scripts/data-pull/justice/18, 24'],
  ['EAC EAVS', /EAC|EAVS/i, 'other_sources', 'scripts/data-pull/justice/09b-d'],
  ['National Equity Atlas / ALICE / COI / CHR / HUD PIT / EEO-1 / Opportunity Atlas / ICPSR', /National Equity Atlas|ALICE|Child Opportunity|County Health Rankings|Point-in-Time|EEO|Opportunity Atlas|ICPSR/i, 'other_sources', 'fold files and justice/08b, 24'],
];

async function run({ ledger, log }) {
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
  const ids = Object.keys(reg);
  const rows = []; const used = new Set();
  for (const [name, re, status, scripts] of FAM) {
    const m = ids.filter((k) => !used.has(k) && re.test(reg[k].source || ''));
    m.forEach((k) => used.add(k));
    rows.push({ name, n: m.length, status, scripts, sample: m.slice(0, 3).join(', ') });
  }
  const noSource = ids.filter((k) => !reg[k].source);
  const other = ids.filter((k) => reg[k].source && !used.has(k));
  const byFile = {};
  for (const k of noSource) { const f = (reg[k].files || ['(none)']).join('+'); (byFile[f] ||= []).push(k); }
  let md = `# stat-apidata registry inventory (generated ${new Date().toISOString().slice(0, 10)})\n\nRegistry series: ${ids.length}. Series with no source string (no lineage): ${noSource.length}. Uncategorised sources: ${other.length}.\n\n| Source family | Registry series | Verification route | Pipeline scripts |\n|---|---|---|---|\n`;
  for (const r of rows) md += `| ${r.name} | ${r.n} | ${r.status} | ${r.scripts} |\n`;
  md += `\n## Series with no source string (legacy fold; no generator in scripts/): ${noSource.length}\n\n`;
  for (const [f, a] of Object.entries(byFile)) md += `- ${f}: ${a.length} (${a.slice(0, 8).join(', ')}${a.length > 8 ? ', ...' : ''})\n`;
  md += `\n## Registry series with other sources (not matched above): ${other.length}\n\n`;
  const srcCount = {}; for (const k of other) srcCount[reg[k].source] = (srcCount[reg[k].source] || 0) + 1;
  for (const [s, n] of Object.entries(srcCount).sort((a, b) => b[1] - a[1]).slice(0, 40)) md += `- ${s.slice(0, 140)}: ${n}\n`;
  const out = path.join('C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports\\stat-apidata-parts', 'inventory-registry.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, md);
  for (const [f, a] of Object.entries(byFile)) {
    ledger.recordUnverified('registry_no_lineage', { indicator: `${a.length} series in ${f}`, ids: a.slice(0, 60), reason: 'Registry entry has no source string and no generator in scripts/: lineage unknown, cannot be verified against any API; the site must label these as unverified legacy values.', best_published_source: 'unknown: needs owner lineage' });
  }
  log(`inventory: ${ids.length} series, ${noSource.length} without source, ${other.length} other`);
}
module.exports = { run };
