import { naep } from './naep_api.mjs';
const r = await naep({ type:'independentvariables', subject:'MAT', cohort:1, Year:'2024' });
console.log(String(r.raw||JSON.stringify(r)).slice(0,1500));
const r3 = await naep({ type:'independentvariables', subject:'mathematics', cohort:1, Year:'2019,2024' });
console.log(String(r3.raw||JSON.stringify(r3)).slice(0,1500));
