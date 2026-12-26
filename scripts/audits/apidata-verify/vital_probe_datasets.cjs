'use strict';
/** For candidate data.cdc.gov datasets: columns, Nebraska row count, years, race values, geography detail. No key needed. */
const { get, redact } = require('./lib/http.cjs');
const IDS = process.argv.slice(3);
const NE = ['Nebraska', 'NE', '31'];
(async () => {
  const out = {};
  for (const id of IDS) {
    const o = out[id] = {};
    try {
      const meta = await get(`https://data.cdc.gov/api/views/${id}.json`, { retries: 2 });
      o.name = meta.name; o.updated = meta.rowsUpdatedAt ? new Date(meta.rowsUpdatedAt * 1000).toISOString().slice(0, 10) : null;
      o.cols = (meta.columns || []).map((c) => c.fieldName);
    } catch (e) { o.err = redact(e.message).slice(0, 80); continue; }
    const cols = o.cols;
    const stateCol = cols.find((c) => /^(state|jurisdiction|location_?desc|locationdesc|location|state_name|stateabbr|geography|area|state_abbreviation|jurisdiction_of_occurrence|state_fips)$/i.test(c)) || cols.find((c) => /state|jurisd|location/i.test(c));
    o.stateCol = stateCol;
    let where = null;
    for (const v of NE) { try { const r = await get(`https://data.cdc.gov/resource/${id}.json`, { params: { $limit: 2, $where: `${stateCol} = '${v}'` }, retries: 1 }); if (r.length) { where = `${stateCol} = '${v}'`; break; } } catch (e) { /* try next */ } }
    o.where = where;
    if (!where) { try { const s = await get(`https://data.cdc.gov/resource/${id}.json`, { params: { $limit: 2 }, retries: 1 }); o.sample = s[0]; } catch (e) { o.err2 = redact(e.message).slice(0, 80); } continue; }
    try {
      const cnt = await get(`https://data.cdc.gov/resource/${id}.json`, { params: { $select: 'count(*)', $where: where } }); o.neRows = cnt[0] && cnt[0].count;
      const rows = await get(`https://data.cdc.gov/resource/${id}.json`, { params: { $limit: 3, $where: where } }); o.sample = rows[0];
      for (const c of cols) {
        if (/race|hispanic|origin|ethnic|group|stratification/i.test(c) && !/county|fips/i.test(c)) {
          const d = await get(`https://data.cdc.gov/resource/${id}.json`, { params: { $select: `${c}, count(*)`, $group: c, $where: where, $limit: 40 } }).catch(() => []);
          o['vals_' + c] = d.map((x) => x[c]).slice(0, 25);
        }
        if (/^(year|year_?\w*|data_year|time_period|yearstart|yearend|end_?date|start_date|date)$/i.test(c)) {
          const d = await get(`https://data.cdc.gov/resource/${id}.json`, { params: { $select: `min(${c}) as mn, max(${c}) as mx`, $where: where } }).catch(() => []);
          o['range_' + c] = d[0];
        }
      }
    } catch (e) { o.err3 = redact(e.message).slice(0, 80); }
  }
  require('fs').writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
  for (const [id, o] of Object.entries(out)) console.log(id, '|', (o.name || o.err || '').slice(0, 60), '|NE rows', o.neRows, '|where', o.where, '|', Object.entries(o).filter(([k]) => k.startsWith('range_')).map(([k, v]) => k + ':' + JSON.stringify(v)).join(' ').slice(0, 120));
})();
