import { layout } from '../lib/labels.mjs';
for (const y of [2016, 2024]) {
  const l = await layout('acs5', y, 'C16001');
  console.log(y, [...new Set([...l.byPath.keys()].map((k) => k.split('!!').slice(0, 2).join('!!')))].sort().join(' | '));
}
