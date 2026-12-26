import { naep } from './naep_api.mjs';
const base = { type:'data', subject:'MAT', grade:4, subscale:'MRPCM', jurisdiction:'NE,NP', Year:'2024', QCData:'true' };
let r = await naep({ ...base, variable:'SDRACE+SLUNCH3', stattype:'MN:MN,ALC:AP' });
console.log(r.status, (r.result||[]).length, r.raw?r.raw.slice(0,300):'');
for (const x of (r.result||[]).slice(0,40)) console.log(x.jurisdiction,x.stattype,x.variable,x.varValue,x.varValueLabel,x.value&&Math.round(x.value*10)/10,x.cellN,x.isStatDisplayable,x.errorFlag);
r = await naep({ ...base, variable:'SLUNCH3', stattype:'MN:MN,RP:RP,ALC:BB,ALC:AB,ALC:AP,ALC:AD,ALD:BA,ALD:PR,SD:SD,PC:P1,PC:P2,PC:P5,PC:P7,PC:P9' });
console.log(r.status, (r.result||[]).length, r.raw?r.raw.slice(0,300):'');
const ne=(r.result||[]).filter(x=>x.jurisdiction==='NE'); for (const x of ne) console.log(x.stattype,x.varValue,x.varValueLabel,x.value,x.stdError,x.cellN,x.isStatDisplayable,x.errorFlag);
