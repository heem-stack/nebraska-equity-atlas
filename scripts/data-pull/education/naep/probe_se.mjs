import { naep } from './naep_api.mjs';
const base = { type:'data', subject:'MAT', grade:4, subscale:'MRPCM', variable:'SDRACE', jurisdiction:'NE', Year:'2024' };
for (const extra of [{stattype:'MN:MN', ShowDetails:'true'},{stattype:'MN:MN', QCData:'true'},{stattype:'MN:MN,ALC:AP', QCData:'true'}]) {
  const r = await naep({ ...base, ...extra });
  console.log(JSON.stringify(extra), r.status, (r.result||[]).length, r.raw?r.raw.slice(0,200):'');
  if ((r.result||[]).length) { console.log(JSON.stringify(r.result[0])); console.log(JSON.stringify(r.result[3])); }
}
