import { naep } from './naep_api.mjs';
const r = await naep({ type:'independentvariables', subject:'MAT', cohort:1, Year:'2024' });
const t = r.raw||'';
for (const m of t.matchAll(/"varName":"([^"]+)","shortLabel":"([^"]*)", "longLabel":"([^"]*)"/g)) if (/lunch|NSLP|eligib|poverty|CEP|econom|school location|urban|IEP|English|disab|race/i.test(m[2]+m[3])) console.log(m[1],'|',m[2]);
const r2 = await naep({ type:'independentvariables', subject:'MAT', cohort:2, Year:'2024' });
for (const m of (r2.raw||'').matchAll(/"varName":"([^"]+)","shortLabel":"([^"]*)"/g)) if (/PARED|lunch|NSLP|eligib|UTOL|parent/i.test(m[1]+m[2])) console.log('g8',m[1],'|',m[2]);
