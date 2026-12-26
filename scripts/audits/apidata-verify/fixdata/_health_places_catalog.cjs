'use strict';
const http = require('../lib/http.cjs');
(async () => {
  for (const q of ['PLACES: Local Data for Better Health', 'PLACES Census Tract Data', 'PLACES County Data', 'PLACES ZIP Code Tabulation Area', 'PLACES Place Data']) {
    const d = await http.get('https://api.us.socrata.com/api/catalog/v1', { params: { domains: 'data.cdc.gov', q, only: 'datasets', limit: 40 } });
    for (const r of d.results) { const n = r.resource.name; if (/PLACES/i.test(n)) console.log(r.resource.id, '|', n, '|', (r.resource.updatedAt || '').slice(0, 10), '|', r.resource.description.slice(0,0)); }
  }
})();
