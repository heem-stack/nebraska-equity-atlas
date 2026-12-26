'use strict';
/** Whole-shard sanity scan over every geography for the non-ACS indicators: sentinels, negatives, percents above 100, duplicate cells. No network. */
const fs = require('fs');
const path = require('path');
const RE = /^(abs_|bls_laus|cbp_|civic\.voter|dec_|demographics\.pep|demographics\.sahie|economics\.abs|health\.sahie|lodes_|nea_business_revenue|nea_civ_cps|nea_cj_gq|nea_demographics_pep|nea_demographics_sahie|nea_economics_quarterly|nea_voter_turnout|nea\.qwi|nonemployer|pep_v2025|qwi|sahie_|saipe_|acs5_c27007_medicaid|acs5_b27003_public|acs5_b25044_no_vehicle)/;

async function run({ ledger, served, log }) {
  let rows = 0, geos = 0; const SENT = new Set([-666666666, -999999999, -888888888, -222222222, -333333333, -555555555, -777777777]);
  for (const lvl of ['state', 'county', 'place', 'zcta', 'tract']) {
    const dir = path.join(served.SHARDS, lvl); if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const id = f.replace('.json', ''); const s = served.loadServed(lvl, id); if (!s) continue; geos++;
      const seen = new Map();
      for (const r of s.rows) {
        if (!RE.test(r.indicator_id)) continue;
        rows++;
        const v = r.value; const u = String(r.unit || '');
        const key = `${r.indicator_id}|${r.race}|${r.year}|${r.meas}`;
        if (seen.has(key)) { ledger.record({ family: 'shard scan dupcheck', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'served shard', geo_level: lvl, geo_id: id, race: r.race, year: r.year, served: 2, source_value: 1, unit: 'count', candidates: {}, pipeline_step: 'shard build', proposed_fix: 'dedupe' }); }
        seen.set(key, true);
        if (v === null || v === undefined) continue;
        let bad = null;
        if (SENT.has(v)) bad = 'sentinel';
        else if (v < 0 && !/change/.test(r.indicator_id) && !/change/.test(u)) bad = 'negative';
        else if (/percent/.test(u) && !/change/.test(r.indicator_id) && v > 100) bad = 'percent_over_100';
        else if (!Number.isFinite(v)) bad = 'non_finite';
        if (bad) ledger.record({ family: 'shard scan range', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'served shard', geo_level: lvl, geo_id: id, race: r.race, year: r.year, served: v, source_value: bad === 'sentinel' ? null : 0, unit: u === 'percent' ? 'percent' : 'count', candidates: {}, pipeline_step: 'shard build', proposed_fix: 'null + suppressed' });
        else ledger.record({ family: 'shard scan range', series_id: r.indicator_id, indicator_id: r.indicator_id, source: 'served shard', geo_level: lvl, geo_id: id, race: r.race, year: r.year, served: v, source_value: v, unit: 'count', candidates: {}, pipeline_step: '', proposed_fix: '' });
      }
      if (lvl !== 'state') served.clearCache();
    }
  }
  log(`scan: ${geos} geographies, ${rows} rows`);
}
module.exports = { run };
