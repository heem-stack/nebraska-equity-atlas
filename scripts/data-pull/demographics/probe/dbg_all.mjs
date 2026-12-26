import { runTable } from '../lib/acs_engine.mjs';
import { SPECS } from '../specs/acs_specs.mjs';
const specs = SPECS.filter((s) => s.id === 'acs5_b01001_pct_18_to_24');
for (const sv of ['acs1', 'acs5']) {
  const { rows, cov } = await runTable(sv, 'B01001', specs, 'state', 2022, new Set());
  console.log(sv, rows.map((r) => r.race_group + ':' + r.value).join(' '), JSON.stringify(cov).slice(0, 300));
}
