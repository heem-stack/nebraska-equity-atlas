const served = require('../lib/served.cjs');
const re = new RegExp(process.argv[2], 'i');
const lvl = process.argv[3] || 'state', id = process.argv[4] || '31';
const s = served.loadServed(lvl, id);
const by = {};
for (const r of s.rows) if (re.test(r.indicator_id)) { (by[r.indicator_id] = by[r.indicator_id] || []).push(r); }
for (const [k, rows] of Object.entries(by)) {
  const yrs = [...new Set(rows.map(r => r.year))].sort(); const races = [...new Set(rows.map(r => r.race))];
  console.log(k, '|', rows[0].label, '|', rows[0].unit, '| n=' + rows.length, '| yrs', yrs.join(','), '| races', races.join(','), '| src', rows[0].srcIdx);
}
if (process.argv[5]) for (const r of by[process.argv[5]] || []) console.log(JSON.stringify(r));
