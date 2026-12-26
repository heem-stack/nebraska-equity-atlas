import { layout } from '../lib/labels.mjs';
for (const y of [2010, 2014, 2019, 2021, 2022, 2024]) {
  const l = await layout('acs5', y, 'B05005');
  console.log(y, l ? [...l.byPath.keys()].filter((k) => k.split('!!').length <= 3).sort().join(' | ') : 'none');
}
