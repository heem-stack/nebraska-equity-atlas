'use strict';
/**
 * Package 3: legislator_population_basis. Mutually exclusive Nebraska population shares from ACS 5-year B03002.
 * Usage: node build_population_basis.cjs <outDir> [vintage ...]   (default vintages 2024 2023)
 * Output: <outDir>/population_basis_<vintage>.json (key-free).
 */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const OUT = process.argv[2] || '.';
const VINT = process.argv.slice(3).length ? process.argv.slice(3) : ['2024', '2023'];
const VARS = { total: '001', white_nh: '003', black_nh: '004', aian_nh: '005', asian_nh: '006', nhpi_nh: '007', other_alone_nh: '008', two_plus_nh: '009', hispanic: '012' };
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const y of VINT) {
    const get = Object.values(VARS).flatMap((v) => [`B03002_${v}E`, `B03002_${v}M`]).join(',');
    const r = await http.get(`https://api.census.gov/data/${y}/acs/acs5`, { params: { get, for: 'state:31' }, secretParam: ['key', 'CENSUS_API_KEY'] });
    const row = Object.fromEntries(r[0].map((h, i) => [h, r[1][i]]));
    const est = {}, moe = {};
    for (const [k, v] of Object.entries(VARS)) { est[k] = Number(row[`B03002_${v}E`]); moe[k] = Number(row[`B03002_${v}M`]); }
    const parts = ['white_nh', 'black_nh', 'aian_nh', 'asian_nh', 'nhpi_nh', 'other_alone_nh', 'two_plus_nh', 'hispanic'];
    const sum = parts.reduce((a, k) => a + est[k], 0);
    const pct = Object.fromEntries(Object.keys(est).map((k) => [k, (est[k] / est.total) * 100]));
    fs.writeFileSync(path.join(OUT, `population_basis_${y}.json`), JSON.stringify({ vintage: `ACS ${Number(y) - 4}-${y} 5-year`, table: 'B03002', geo: 'Nebraska (state:31)', est, moe, pct, partsSumEqualsTotal: sum === est.total, partsSum: sum }, null, 1));
    console.log(y, 'total', est.total, 'sum parts', sum, JSON.stringify(Object.fromEntries(Object.entries(pct).map(([k, v]) => [k, +v.toFixed(3)]))));
  }
})();
