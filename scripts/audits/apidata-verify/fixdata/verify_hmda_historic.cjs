'use strict';
/** Independent re-check of hmda_historic_2010_2017/rows.json: re-parse the raw publisher CSV in Node (separate code path from the python generator)
 *  and compare state 'all' / black(applicant race 1 = Black alone, no other race, no co-applicant minority conflicts is NOT used: only 'all' and 'hispanic-any-ethnicity-applicant-1' totals) plus county 'all'. */
const { spawn } = require('child_process'); const fs = require('fs'); const readline = require('readline'); const path = require('path');
const CACHE = 'C:\\Users\\meeha\\gate-scratch\\stat-verify\\stat-apidata\\hmda_hist';
const PKG = 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports\\stat-apidata-fixdata\\hmda_historic_2010_2017';
const rows = JSON.parse(fs.readFileSync(path.join(PKG, 'rows.json'), 'utf8'));
const idx = new Map(rows.map((r) => [`${r.indicator_id}|${r.geography_id}|${r.race_group}|${r.year}`, r]));
function parse(line) { const out = []; let i = 0; const n = line.length; while (i < n) { if (line[i] === '"') { let j = i + 1, s = ''; while (j < n) { if (line[j] === '"') { if (line[j + 1] === '"') { s += '"'; j += 2; continue; } break; } s += line[j++]; } out.push(s); i = j + 2; } else { let j = line.indexOf(',', i); if (j < 0) j = n; out.push(line.slice(i, j)); i = j + 1; } } return out; }
(async () => {
  const res = [];
  for (const y of [2017, 2014, 2010]) {
    const p = spawn('unzip', ['-p', path.join(CACHE, `hmda_${y}_ne_all-records_labels.zip`)]);
    const rl = readline.createInterface({ input: p.stdout }); let hdr = null; const A = {}; const bump = (k, a) => { A[k] = A[k] || [0, 0, 0, 0]; if (a === '1') A[k][0]++; else if (a === '2') A[k][1]++; else A[k][2]++; };
    for await (const line of rl) {
      if (!hdr) { hdr = parse(line); continue; }
      const f = parse(line); const g = (n) => f[hdr.indexOf(n)];
      const act = g('action_taken'); if (!['1', '2', '3'].includes(act)) continue;
      bump('31|all', act); const cc = g('county_code'); if (cc) bump('31' + cc.padStart(3, '0') + '|all', act);
      // applicant white alone, no co-applicant minority: 5 only in race1, nothing else, co-applicant race1 in (5,8,6,7)
      const aR = [1, 2, 3, 4, 5].map((i) => g('applicant_race_' + i)).filter(Boolean); const cR = [1, 2, 3, 4, 5].map((i) => g('co_applicant_race_' + i)).filter(Boolean);
      if (aR.length === 1 && aR[0] === '5' && cR.every((c) => ['5', '8', '6', '7'].includes(c)) && !cR.includes('5') === false || (aR.length === 1 && aR[0] === '5' && cR.length && cR.every((c) => ['8', '6', '7'].includes(c)))) bump('31|white_simple', act);
      if (aR.length === 1 && aR[0] === '3' && cR.every((c) => ['3', '8', '6', '7'].includes(c))) bump('31|black_simple', act);
    }
    for (const [k, [n1, n2, n3]] of Object.entries(A)) {
      const [geo, grp] = k.split('|'); if (grp === 'white_simple' || grp === 'black_simple') { res.push({ y, k, note: 'subset check only', dec: n1 + n2 + n3 }); continue; }
      const dec = n1 + n2 + n3; const r1 = idx.get(`hmda_loan_decisions|${geo}|all|${y}`), r2 = idx.get(`hmda_originations|${geo}|all|${y}`), r3 = idx.get(`hmda_denial_rate|${geo}|all|${y}`);
      res.push({ y, geo, dec, pkgDec: r1 && r1.value, orig: n1, pkgOrig: r2 && r2.value, denial: dec >= 100 ? Math.round(10000 * n3 / dec) / 100 : null, pkgDenial: r3 && r3.value, ok: !!r1 && r1.value === dec && r2.value === n1 && (r3.suppressed ? dec < 100 : Math.abs(r3.value - Math.round(10000 * n3 / dec) / 100) < 1e-9) });
    }
  }
  const cmp = res.filter((r) => 'ok' in r);
  fs.writeFileSync(path.join(PKG, 'validation_independent_recheck.json'), JSON.stringify({ method: 'independent node re-parse of raw CFPB CSVs (years 2017, 2014, 2010): state + all counties, group all', compared: cmp.length, mismatches: cmp.filter((r) => !r.ok).length, sample: cmp.slice(0, 20), mismatchRows: cmp.filter((r) => !r.ok), subsetNotes: res.filter((r) => r.note) }, null, 1));
  console.log('compared', cmp.length, 'bad', cmp.filter((r) => !r.ok).length);
})();
