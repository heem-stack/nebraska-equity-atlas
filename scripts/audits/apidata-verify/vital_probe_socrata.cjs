'use strict';
/** Catalog search of data.cdc.gov (Socrata, no key) for vital-statistics datasets. */
const { get, redact } = require('./lib/http.cjs');
const Q = process.argv.slice(3).length ? process.argv.slice(3) : ['leading causes of death', 'life expectancy', 'natality births', 'infant mortality', 'maternal mortality', 'drug overdose death counts', 'provisional death counts race', 'COVID-19 deaths race Hispanic origin state', 'mortality by race and Hispanic origin state', 'birth rate race state', 'low birth weight', 'USALEEP census tract', 'age-adjusted death rate', 'sudden infant death', 'teen births', 'firearm', 'suicide'];
(async () => {
  const seen = new Map();
  for (const q of Q) {
    try {
      const d = await get('https://api.us.socrata.com/api/catalog/v1', { params: { domains: 'data.cdc.gov', search_context: 'data.cdc.gov', q, only: 'datasets', limit: 12 }, retries: 2 });
      for (const r of d.results || []) {
        const id = r.resource.id; if (seen.has(id)) continue;
        const cols = (r.resource.columns_name || []).join('|').toLowerCase();
        seen.set(id, { id, name: r.resource.name, updated: (r.resource.data_updated_at || '').slice(0, 10), rows: null, state: /state|jurisdiction|location/.test(cols), county: /county|fips/.test(cols), race: /race|hispanic|ethnic/.test(cols), tract: /tract/.test(cols), q, cols: cols.slice(0, 160) });
      }
    } catch (e) { console.log('ERR', q, redact(e.message).slice(0, 80)); }
  }
  require('fs').writeFileSync(process.argv[2], JSON.stringify([...seen.values()], null, 1));
  console.log(seen.size, 'datasets');
})();
