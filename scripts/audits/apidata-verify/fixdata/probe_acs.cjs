'use strict';
const http = require('../lib/http.cjs');
(async () => {
  for (const y of [2025, 2024, 2023]) {
    try {
      const r = await http.get(`https://api.census.gov/data/${y}/acs/acs5`, { params: { get: 'B03002_001E', for: 'state:31' }, secretParam: ['key', 'CENSUS_API_KEY'] });
      console.log(y, JSON.stringify(r));
    } catch (e) { console.log(y, 'ERR', http.redact(e.message).slice(0, 100)); }
  }
})();
