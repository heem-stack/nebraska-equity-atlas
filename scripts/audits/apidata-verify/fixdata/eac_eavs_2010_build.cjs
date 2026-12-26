'use strict';
/**
 * stat-apidata-fixdata (justice family): EAC EAVS 2010 (first EAVS general-election survey with county-level NE data; served series start at 2012).
 * Source files (eac.gov, public release): 2010EAVS_A_Final.xls (Section A, NVRA registration) and "Final EAVS Data - Sections C to F_EXCEL.zip"
 * (C absentee/mail, E provisional, F participation). Extracted Nebraska rows (93 counties) -> gate-scratch\...\justice_eac\y2010\ne2010.json.
 * Same ids/labels/derivations as scripts/data-pull/justice/09b_eac_eavs.py + 09d (2012): A1a registered, F1a voters, C1a mail sent, C1b mail returned, E1a provisional;
 * negative EAVS codes (-999999 etc.) -> suppressed, never zero-filled; state = sum of the 93 county jurisdictions only when every county reported.
 */
const fs = require('fs'); const path = require('path');
const http = require('../lib/http.cjs');
const PKG = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/stat-apidata-fixdata/eac_eavs_2010';
const ne = JSON.parse(fs.readFileSync('C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/justice_eac/y2010/ne2010.json', 'utf8'));
const IND = {
  nea_civ_eac_registered_voters_count: ['Registered voters (EAC EAVS, all races)', 'count'],
  nea_civ_eac_voters_count: ['Voters who participated in the November general election (EAC EAVS, all races)', 'count'],
  nea_civ_eac_turnout_of_registered_pct: ['Turnout: participating voters as a share of registered voters (EAC EAVS, all races)', 'percent'],
  nea_civ_eac_mail_ballots_returned_pct: ['Mail ballots returned as a share of mail ballots sent (EAC EAVS, all races)', 'percent'],
  nea_civ_eac_provisional_ballots_count: ['Provisional ballots cast (EAC EAVS, all races)', 'count'] };
const num = (x) => (typeof x === 'number' && x >= 0 ? x : null);
(async () => {
  const names = {}; for (const r of (await http.get('https://api.census.gov/data/2023/acs/acs5', { params: { get: 'NAME', for: 'county:*', in: 'state:31' }, secretParam: ['key', 'CENSUS_API_KEY'] })).slice(1)) names['31' + r[2]] = r[0].replace(', Nebraska', '');
  const by = {};
  const put = (t, src, cols) => { for (const r of ne[t].ne) { const f = String(r.FIPSCode).slice(0, 5); (by[f] ||= { _j: r.Jurisdiction }); for (const [k, c] of Object.entries(cols)) by[f][k] = num(r[c]); } };
  put('A', 'A', { A1a: 'QA1a' }); put('F', 'F', { F1a: 'QF1a' }); put('C', 'C', { C1a: 'QC1a', C1b: 'QC1b' }); put('E', 'E', { E1a: 'QE1a' });
  const missing = Object.keys(names).filter((f) => !by[f]); if (missing.length) throw new Error('counties missing: ' + missing.join(','));
  const vals = (d) => { const a = d.A1a, f = d.F1a, c1a = d.C1a, c1b = d.C1b, e = d.E1a;
    const t = a && f != null && f <= a ? Math.round(f / a * 1e4) / 100 : null; const tw = t == null && a && f != null ? 'high_moe' : null;
    const m = c1a && c1b != null && c1b <= c1a ? Math.round(c1b / c1a * 1e4) / 100 : null;
    return { nea_civ_eac_registered_voters_count: [a ?? null, null], nea_civ_eac_voters_count: [f ?? null, null], nea_civ_eac_turnout_of_registered_pct: [t, tw], nea_civ_eac_mail_ballots_returned_pct: [m, null], nea_civ_eac_provisional_ballots_count: [e ?? null, null] }; };
  const rows = [];
  const emit = (gid, name, level, [v, why], ind, extra) => { const [lab, unit] = IND[ind]; const r = { indicator_id: ind, indicator: lab, domain: 'civic', geo_type: level, geography_level: level, geography_id: gid, geo_code_long: gid, geography_name: name, race_group: 'all', raceth: '00', raceth_label: 'All', year: 2010, period: '2010', value: v, unit, suppressed: v == null, source: 'EAC EAVS', vintage: '2010 EAVS public release', pulled_by: 'stat-apidata-fixdata' };
    if (v == null) r.suppression_reason = why || 'api_no_estimate'; if (extra) Object.assign(r, extra); rows.push(r); };
  for (const f of Object.keys(names).sort()) for (const [ind, cell] of Object.entries(vals(by[f]))) emit(f, names[f], 'county', cell, ind);
  const ssum = (k) => { const xs = Object.keys(names).map((f) => by[f][k]); return xs.every((x) => x != null) ? xs.reduce((a, b) => a + b, 0) : null; };
  const sd = { A1a: ssum('A1a'), F1a: ssum('F1a'), C1a: ssum('C1a'), C1b: ssum('C1b'), E1a: ssum('E1a') };
  for (const [ind, cell] of Object.entries(vals(sd))) emit('31', 'Nebraska', 'state', cell, ind, cell[0] != null ? { quality_flag: 'state_is_sum_of_93_county_jurisdictions' } : undefined);
  fs.mkdirSync(PKG, { recursive: true }); fs.writeFileSync(path.join(PKG, 'rows.json'), JSON.stringify(rows));
  const kb = Math.round(Buffer.byteLength(JSON.stringify(rows)) / 1024);
  const sup = rows.filter((r) => r.suppressed); const by_ind = {}; for (const r of rows) { (by_ind[r.indicator_id] ||= { values: 0, suppressed: 0 })[r.suppressed ? 'suppressed' : 'values']++; }
  const st = { rows: rows.length, kb, suppressed: sup.length, by_ind, state: Object.fromEntries(rows.filter((r) => r.geography_id === '31').map((r) => [r.indicator_id, r.value])), sums: sd, suppressed_counties: [...new Set(sup.filter((r) => r.geography_level === 'county').map((r) => r.geography_id + ':' + r.indicator_id))].slice(0, 40) };
  fs.writeFileSync(path.join(PKG, '_build_stats.json'), JSON.stringify(st, null, 1)); console.log(JSON.stringify(st, null, 1));
})().catch((e) => { console.error('FAILED', http.redact(e.message)); process.exit(1); });
