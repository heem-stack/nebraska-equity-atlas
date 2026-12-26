import { naep } from './naep_api.mjs';
import fs from 'node:fs';
const years = { MAT:[1990,1992,1996,2000,2003,2005,2007,2009,2011,2013,2015,2017,2019,2022,2024], RED:[1992,1994,1998,2002,2003,2005,2007,2009,2011,2013,2015,2017,2019,2022,2024], SCI:[1996,2000,2005,2009,2011,2015,2019,2024], WRI:[1998,2002,2007,2011] };
const out = {};
for (const [s, ys] of Object.entries(years)) for (const c of [1,2]) for (const y of ys) {
  for (const ysmp of (y<=2000 || (s==='MAT'&&y<=2000) ? [`${y}R2`, `${y}`] : [`${y}`])) {
    let r; try { r = await naep({ type:'independentvariables', subject:s, cohort:c, Year:ysmp }); } catch(e){ continue; }
    const txt = r.raw || JSON.stringify(r);
    const names = [...txt.matchAll(/"varName":"([^"]+)"/gi)].map(m=>m[1]);
    if (!names.length) continue;
    const labs = {}; for (const m of txt.matchAll(/"varName":"([^"]+)","shortLabel":"([^"]*)"/gi)) labs[m[1]] = m[2];
    out[`${s}|c${c}|${ysmp}`] = { n: names.length, demo: names.filter(n=>/LUNCH|RACE|PARED|UTOL|IEP|LEP|GENDER|SCHTYPE|SLUNCH|DISAB|ELL|SEX|CENSREG|^SD|^SL|SCHTYP/i.test(n)).map(n=>n+'='+labs[n]) };
  }
}
fs.writeFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/varnames.json', JSON.stringify(out,null,1));
console.log(Object.keys(out).length);
