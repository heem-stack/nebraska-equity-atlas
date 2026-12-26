'use strict';
/**
 * stat-apidata-fixdata (justice family): BJS Nebraska state-level corrections counts by race, years the source publishes but the site does not serve.
 *   - NPS prisoners under state jurisdiction (Prisoners in 2015, 2016, 2017 and 2021 appendix race tables; the 2021 bundle exists at
 *     bjs.ojp.gov/sites/g/files/xyckuh236/files/media/document/p21st.zip, which the shipped pull said was unavailable)
 *   - Annual Probation and Parole Survey 2010 (Probation and Parole in the United States, 2010, appendix tables 7 and 17)
 * Same ids, labels, race basis and rate definition as scripts/data-pull/justice/18_bjs_state.py (rate = count / Census PEP all-age population of the
 * same non-Hispanic race group or Hispanic any race). Tables were fetched into gate-scratch\...\justice_bjs (see README); nothing is written to the repo.
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const BJS = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/justice_bjs';
const PKG = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/stat-apidata-fixdata/bjs_state_back';
const BY = 'stat-apidata-fixdata';
function parseCsv(txt) { const rows = []; let row = [], f = '', q = false; txt = txt.replace(/^\uFEFF/, '');
  for (let i = 0; i < txt.length; i++) { const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c; }
  if (f || row.length) { row.push(f); rows.push(row); } return rows; }
const read = (p) => parseCsv(fs.readFileSync(p, 'latin1'));
function num(s) { s = String(s).trim().replace(/,/g, ''); if (/^-?\d+(\.0+)?$/.test(s)) return [Number(s), null]; if (s.startsWith('<')) return [null, 'low_n']; return [null, 'api_no_estimate']; }
function neRow(rows) { const hi = rows.findIndex((r) => r.some((c) => ['Jurisdiction', 'Region and jurisdiction'].includes(c.trim()))); const ne = rows.find((r) => r.slice(0, 3).some((c) => c.trim().startsWith('Nebraska'))); return [rows[hi], ne]; }
const RL = { all: ['00', 'All'], white: ['01', 'White'], black: ['02', 'Black'], hispanic: ['03', 'Hispanic/Latino'], asian: ['04', 'Asian'], aian: ['05', 'American Indian/Alaska Native'], nhpi: ['06', 'Native Hawaiian/Pacific Islander'], multiracial: ['07', 'Multiracial'], other: ['08', 'Other'], unknown: ['08', 'Unknown'] };
const KIND = { prisoners: ['nea_cj_bjs_prisoners', 'Prisoners under state jurisdiction (BJS NPS), Dec 31'], probation: ['nea_cj_bjs_probation', 'Adults on probation (BJS APS), Dec 31'], parole: ['nea_cj_bjs_parole', 'Adults on parole (BJS APS), Dec 31'] };

(async () => {
  const key = ['key', 'CENSUS_API_KEY'];
  // ---- numerators
  const data = {}; const src = {};
  const PRIS = { 2015: 'p15/p15at03.csv', 2016: 'p16/p16t21.csv', 2017: 'p17/p17at02.csv', 2021: 'p21st/p21stat01.csv' };
  const PRN = { white: 'White', black: 'Black', hispanic: 'Hispanic', aian: 'American Indian', asian: 'Asian', nhpi: 'Native Hawaiian', multiracial: 'Two or more', other: 'Other', unknown: ['Unknown', 'Not known'] };
  for (const [y, f] of Object.entries(PRIS)) {
    const [h, ne] = neRow(read(path.join(BJS, f))); const d = {};
    const hx = h.map((c) => c.trim()); const off = 0; // header and data rows are column-aligned (header merges leave blank cells)
    const val = (i) => ne[i + off];
    d.all = num(val(hx.indexOf('Total')));
    for (const [slug, nm] of Object.entries(PRN)) { const names = [].concat(nm); const i = hx.findIndex((c) => names.some((n) => c.startsWith(n))); d[slug] = num(val(i)); }
    data['prisoners|' + y] = d; src['prisoners|' + y] = f;
  }
  // 2010 probation / parole: table columns White, Black, Hispanic, AIAN, Asian, NHPI, Two+, Unknown (mutually exclusive, sum = total)
  for (const [kind, f] of [['probation', 'ppus10/ppus10at07.csv'], ['parole', 'ppus10/ppus10at17.csv']]) {
    const rows = read(path.join(BJS, f)); const [h, ne] = neRow(rows); const hx = h.map((c) => c.trim());
    const off = 0;
    const g = (pref) => { const i = hx.findIndex((c) => c.startsWith(pref)); return ne[i + off]; };
    const parts = { white: g('White'), black: g('Black'), hispanic: g('Hispanic'), aian: g('American Indian'), asian: g('Asian'), nhpi: g('Native Hawaiian'), two: g('Two or more'), unknown: g('Unknown') };
    const d = { all: num(ne[hx.findIndex((c) => /population/i.test(c)) + off]), white: num(parts.white), black: num(parts.black), hispanic: num(parts.hispanic), unknown: num(parts.unknown) };
    const comp = ['aian', 'asian', 'nhpi', 'two'].map((k) => num(parts[k])); // 'other' = AIAN + Asian + NHPI + 2+ (as the served 2021-2024 probation/parole 'Other' group)
    d.other = comp.every((c) => c[0] != null) ? [comp.reduce((a, c) => a + c[0], 0), null] : [null, 'api_no_estimate'];
    d._other_raw = comp.reduce((a, c) => a + (c[0] || 0), 0); d._other_missing = ['aian', 'asian', 'nhpi', 'two'].filter((k, i) => comp[i][0] == null);
    data[kind + '|2010'] = d; src[kind + '|2010'] = f;
  }
  // ---- denominators (Census PEP, Nebraska, all ages): non-Hispanic race alone + Hispanic any race
  const den = {};
  const R19 = { 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi', 6: 'multiracial' };
  for (const [hisp, tag] of [['1', 'nh'], ['2', 'hisp']]) {
    const rows = await http.get('https://api.census.gov/data/2019/pep/charagegroups', { params: { get: 'POP,RACE,DATE_CODE', HISP: hisp, AGEGROUP: '0', for: 'state:31' }, secretParam: key });
    const ix = Object.fromEntries(rows[0].map((h, i) => [h, i]));
    for (const r of rows.slice(1)) { const yr = 2007 + +r[ix.DATE_CODE]; if (![2010, 2015, 2016, 2017].includes(yr)) continue;
      if (tag === 'nh' && R19[+r[ix.RACE]]) (den[yr] ||= {})[R19[+r[ix.RACE]]] = +r[ix.POP];
      if (tag === 'hisp' && r[ix.RACE] === '0') (den[yr] ||= {}).hispanic = +r[ix.POP];
      if (tag === 'nh' && r[ix.RACE] === '0') (den[yr] ||= {})._nh_total = +r[ix.POP]; }
  }
  const PG = { '002': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi', '102': 'multiracial' };
  for (const hisp of ['1', '2']) {
    const rows = await http.get('https://api.census.gov/data/2025/pep/charv', { params: { get: 'POP,POPGROUP,MONTH', YEAR: '2021', AGE: '0000', SEX: '0', HISP: hisp, for: 'state:31' }, secretParam: key });
    const ix = Object.fromEntries(rows[0].map((h, i) => [h, i]));
    for (const r of rows.slice(1)) { if (r[ix.MONTH] !== '7') continue; const g = r[ix.POPGROUP];
      if (hisp === '1' && PG[g]) (den[2021] ||= {})[PG[g]] = +r[ix.POP]; if (hisp === '2' && g === '001') (den[2021] ||= {}).hispanic = +r[ix.POP]; if (hisp === '1' && g === '001') (den[2021] ||= {})._nh_total = +r[ix.POP]; }
  }
  for (const y of Object.keys(den)) den[y].all = (den[y]._nh_total || 0) + (den[y].hispanic || 0);

  // ---- rows
  const rows = []; const SRC = 'BJS';
  for (const [k, d] of Object.entries(data).sort()) {
    const [kind, ys] = k.split('|'); const y = +ys; const [pre, lab] = KIND[kind];
    for (const [slug, cell] of Object.entries(d)) { if (slug.startsWith('_')) continue; const [v, why] = cell;
      let flag = 'race_non_hispanic_except_hispanic_group' + (kind !== 'prisoners' && slug === 'other' ? '; other_includes_asian_aian_nhpi_multiracial_combined' : '');
      if (kind !== 'prisoners' && slug === 'other' && v == null) flag += `; component_not_known_in_source: ${d._other_missing.join('+')}`;
      const mk = (id, label, unit, value, extra) => { const r = { indicator_id: id, indicator: label, domain: 'criminal_justice', geo_type: 'state', geography_level: 'state', geography_id: '31', geo_code_long: '31', geography_name: 'Nebraska', race_group: slug, raceth: RL[slug][0], raceth_label: RL[slug][1], year: y, period: String(y), value, unit, suppressed: value == null, source: SRC, vintage: `${kind === 'prisoners' ? 'Prisoners in ' : 'Probation and Parole in the United States, '}${y}`, pulled_by: BY, ...extra };
        if (value == null) r.suppression_reason = why || 'api_no_estimate'; if (!r.quality_flag) delete r.quality_flag; for (const kk of Object.keys(r)) if (r[kk] === undefined) delete r[kk]; rows.push(r); };
      mk(pre + '_count', lab + ' - count', 'count', v, { quality_flag: flag, ...(kind !== 'prisoners' && slug === 'other' && v == null ? { raw_value_suppressed: d._other_raw } : {}) });
      if (den[y] && den[y][slug] && !['other', 'unknown'].includes(slug)) { const pop = den[y][slug]; const rv = v == null ? null : Math.round(v / pop * 1e5 * 10) / 10;
        mk(pre + '_rate_per100k', lab.replace(' (BJS', ' per 100,000 residents of the same race (BJS'), 'per_100k', rv, { numerator: v == null ? undefined : v, denominator: pop, quality_flag: flag + '; all_ages_denominator_not_adult_pop' + (v != null && v < 20 ? '; small_count_lt20_unstable' : '') }); }
    }
  }
  fs.mkdirSync(PKG, { recursive: true });
  fs.writeFileSync(path.join(PKG, 'rows.json'), JSON.stringify(rows));
  const kb = Math.round(Buffer.byteLength(JSON.stringify(rows)) / 1024);
  const summary = { rows: rows.length, kb, files: src, by_year: {} };
  for (const r of rows) { const kk = `${r.indicator_id.replace(/_(count|rate_per100k)$/, '')}|${r.year}`; summary.by_year[kk] = (summary.by_year[kk] || 0) + 1; }
  fs.writeFileSync(path.join(PKG, '_build_stats.json'), JSON.stringify({ ...summary, den }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  for (const k of Object.keys(data)) console.log(k, JSON.stringify(Object.fromEntries(Object.entries(data[k]).filter(([a]) => !a.startsWith('_')).map(([a, b]) => [a, b[0] ?? b[1]]))));
})().catch((e) => { console.error('FAILED', http.redact(e.message)); process.exit(1); });
