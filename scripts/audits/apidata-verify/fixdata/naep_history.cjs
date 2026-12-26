'use strict';
/** NAEP Nebraska state-by-race 2011-2022 back-fill (grades 4/8, math/reading). Open NAEP DataService, no key. */
const { http, served, row, writePackage, servedValue } = require('./_common.cjs');
const NAEP = 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx';
const RACE = { white: 'white', black: 'black', hispanic: 'hispanic', 'american indian/alaska native': 'aian', 'two or more races': 'multiracial', 'asian/pacific islander': 'asian_pi' };
const YEARS = [2011, 2013, 2015, 2017, 2019, 2022, 2024];
const LAB = { math: 'mathematics', reading: 'reading' };
const SRC = 'NCES, National Assessment of Educational Progress (NAEP) Data Service, mean scale score (stattype MN:MN)';
(async () => {
  const rows = [], optional = [], check = [], compare = [];
  for (const [subj, scale] of [['mathematics', 'MRPCM'], ['reading', 'RRPCM']]) for (const gr of [4, 8]) {
    const iid = `education.naep_grade${gr}_${subj === 'mathematics' ? 'math' : 'reading'}_race`;
    const label = `NAEP grade ${gr} ${subj === 'mathematics' ? 'math' : 'reading'} score`;
    for (const yr of YEARS) {
      const cells = {};
      for (const variable of ['SDRACE', 'TOTAL']) {
        const d = await http.get(NAEP, { params: { type: 'data', subject: subj, grade: gr, subscale: scale, variable, jurisdiction: 'NE', stattype: 'MN:MN', Year: yr }, timeoutMs: 60000 });
        for (const x of d.result || []) {
          const k = variable === 'TOTAL' ? 'all' : RACE[String(x.varValueLabel).toLowerCase()];
          if (!k) continue;
          cells[k] = { v: x.value, ok: x.isStatDisplayable === 1 && x.value < 900 };
        }
      }
      for (const [k, c] of Object.entries(cells)) {
        const base = { indicator_id: iid, indicator: label, domain: 'education', geography_level: 'state', geography_id: '31', geography_name: 'Nebraska', race_group: k === 'asian_pi' ? 'asian' : k, year: yr, unit: 'index', source: SRC, vintage: String(yr) };
        const mk = (extra) => row({ ...base, ...extra });
        const r = c.ok ? mk({ value: Math.round(c.v * 1e6) / 1e6, quality_flag: k === 'asian_pi' ? 'naep_asian_pacific_islander_combined_not_asian_alone' : (k === 'all' ? null : 'naep_school_reported_race_trend_variable') })
          : mk({ suppressed: true, suppression_reason: 'reporting_standards_not_met', quality_flag: k === 'asian_pi' ? 'naep_asian_pacific_islander_combined_not_asian_alone' : 'naep_school_reported_race_trend_variable' });
        if (k === 'asian_pi') { optional.push(r); continue; }
        const sv = servedValue('state', '31', iid, k, yr);
        if (sv !== undefined) { compare.push({ iid, k, yr, served: sv.value, source: c.ok ? c.v : null, match: sv.value !== null && c.ok && Math.abs(sv.value - c.v) < 1e-6 }); continue; } // already served
        rows.push(r);
      }
    }
  }
  const dir = writePackage('naep_state_race_history', {
    'rows.json': rows, 'rows_optional_asian_pi.json': optional, 'recheck_vs_served_2024.json': compare,
  });
  console.log(dir, 'rows', rows.length, 'optional', optional.length, 'served-compare', compare.length, 'mismatch', compare.filter((c) => !c.match).length);
})().catch((e) => { console.error(e.message); process.exit(1); });
