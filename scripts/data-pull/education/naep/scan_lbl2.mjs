import { naep } from './naep_api.mjs';
const r = await naep({ type:'independentvariables', subject:'MAT', cohort:1, Year:'2024' });
const t = r.raw||'';
for (const m of t.matchAll(/"varName":"([^"]+)","shortLabel":"([^"]*)"/g)) if (/exclu|particip|accom|response|sample|weight|rate/i.test(m[1]+m[2])) console.log(m[1],'|',m[2]);
