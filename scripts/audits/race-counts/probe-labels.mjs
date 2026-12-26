import './lib/boot.mjs';
import { groupLabels } from '../census-verify/lib/api.mjs';
const l = await groupLabels(Number(process.argv[2]), 'acs5', process.argv[3]);
for (const [k, v] of Object.entries(l).slice(0, 14)) console.log(k, v);
