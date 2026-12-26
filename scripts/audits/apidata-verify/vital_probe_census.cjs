'use strict';
/** Live availability test: ACS birth/fertility/marital-event tables and PEP components for Nebraska by geography level and vintage. Key-safe (http.cjs). */
const { get, redact } = require('./lib/http.cjs');
const key = ['key', 'CENSUS_API_KEY'];
const out = { acs: {}, pep: {}, groups: {} };

async function tryGet(url, params) {
  try { return await get(url, { params, secretParam: key, retries: 2, timeoutMs: 120000 }); } catch (e) { return { __err: redact(e.message).slice(0, 140) }; }
}
const nonNull = (rows, i) => rows.slice(1).filter((r) => r[i] !== null && r[i] !== '' && !String(r[i]).startsWith('-666')).length;

(async () => {
  // table metadata (what do the tables contain)
  for (const g of ['B13016', 'B13002', 'B13002A', 'B13002B', 'B13002I', 'B13010', 'B12501', 'B12502', 'B12503', 'B12504', 'B12505', 'B09001']) {
    const d = await get(`https://api.census.gov/data/2023/acs/acs5/groups/${g}.json`, { retries: 1 }).catch((e) => ({ __err: String(e.message).slice(0, 100) }));
    out.groups[g] = d.__err ? d.__err : Object.entries(d.variables || {}).filter(([k]) => /E$/.test(k)).slice(0, 12).map(([k, v]) => `${k}: ${v.label}`);
  }
  // availability per vintage and geography: acs5 (2009-2024), pull the first estimate of each table
  const tables = { B13016: 'B13016_001E', B13002: 'B13002_001E', B13002B: 'B13002B_001E', B13002H: 'B13002H_001E', B13002I: 'B13002I_001E', B12501: 'B12501_001E', B12503: 'B12503_001E', B12505: 'B12505_001E' };
  const geos = [['state', { for: 'state:31' }], ['county', { for: 'county:*', in: 'state:31' }], ['place', { for: 'place:*', in: 'state:31' }], ['zcta', { for: 'zip code tabulation area:*' }], ['tract', { for: 'tract:*', in: 'state:31 county:*' }]];
  for (const [t, v] of Object.entries(tables)) {
    out.acs[t] = {};
    for (const y of [2010, 2012, 2014, 2016, 2018, 2019, 2021, 2023, 2024]) {
      const cell = {};
      for (const [gn, gp] of geos) {
        if (gn === 'zcta' && y < 2011) { cell[gn] = 'n/a<2011'; continue; }
        const p = { get: `NAME,${v}`, ...gp };
        const d = await tryGet(`https://api.census.gov/data/${y}/acs/acs5`, p);
        cell[gn] = d.__err ? `ERR ${d.__err.slice(0, 60)}` : `${d.length - 1} rows/${nonNull(d, 1)} nonnull`;
        // ZCTA national pull returns all US: only keep count of NE (zip 68xxx-69xxx)
        if (gn === 'zcta' && !d.__err) cell[gn] = `${d.slice(1).filter((r) => /^6[89]/.test(String(r[r.length - 1]))).length} NE ZCTAs`;
      }
      out.acs[t][y] = cell;
    }
  }
  // sample values: state births by race 2023 (women 15-50 with birth past 12 months)
  const sv = {};
  for (const t of ['B13002', 'B13002A', 'B13002B', 'B13002C', 'B13002D', 'B13002E', 'B13002F', 'B13002G', 'B13002H', 'B13002I']) {
    const d = await tryGet('https://api.census.gov/data/2023/acs/acs5', { get: `${t}_001E,${t}_001M,${t}_002E`, for: 'state:31' });
    sv[t] = d.__err ? d.__err : d[1].slice(0, 3);
  }
  out.stateValues2023 = sv;
  // 1-year availability for B13016 / B12501 state+county+place
  out.acs1 = {};
  for (const y of [2019, 2022, 2023, 2024]) {
    const r = {};
    for (const [gn, gp] of geos.slice(0, 3)) { const d = await tryGet(`https://api.census.gov/data/${y}/acs/acs1`, { get: 'NAME,B13016_001E', ...gp }); r[gn] = d.__err ? d.__err.slice(0, 60) : `${d.length - 1} rows`; }
    out.acs1[y] = r;
  }
  // PEP components: births/deaths by county
  const pepTests = [
    ['2019/pep/components', { get: 'NAME,BIRTHS,DEATHS,DATE_CODE', for: 'county:*', in: 'state:31' }],
    ['2019/pep/population', { get: 'NAME,POP,BIRTHS,DEATHS,DATE_CODE', for: 'county:*', in: 'state:31' }],
    ['2023/pep/population', { get: 'NAME,POP,BIRTHS,DEATHS', for: 'county:*', in: 'state:31' }],
    ['2024/pep/population', { get: 'NAME,POP,BIRTHS,DEATHS', for: 'county:*', in: 'state:31' }],
    ['2023/pep/components', { get: 'NAME,BIRTHS,DEATHS', for: 'county:*', in: 'state:31' }],
    ['2025/pep/population', { get: 'NAME,POP,BIRTHS,DEATHS', for: 'county:*', in: 'state:31' }],
    ['2025/pep/charv', { get: 'POP,POPGROUP', for: 'county:*', in: 'state:31', YEAR: '2024', AGE: '0000', SEX: '0', HISP: '0' }],
  ];
  for (const [path, p] of pepTests) {
    const d = await tryGet(`https://api.census.gov/data/${path}`, p);
    out.pep[path] = d.__err ? d.__err : { rows: d.length - 1, hdr: d[0].slice(0, 8), sample: d[1] };
  }
  const fs = require('fs');
  fs.writeFileSync(process.argv[2] || 'vital_probe_census.json', JSON.stringify(out, null, 1));
  console.log('written');
})().catch((e) => console.error(redact(e.stack || e.message)));
