// Probe: which subject x grade x year x sample has a Nebraska (NE) and national public (NP) all-student mean.
import { naep } from './naep_api.mjs';
import fs from 'node:fs';
const subj = { MAT:['MRPCM','MWPCM'], RED:['RRPCM'], SCI:['SRPCM','SRPUV'], WRI:['WRIRP'], CIV:['CIVRP'], HIS:['HRPCM'], GEO:['GRPCM'], TEL:['TRPUN'], ECN:['ERPCM'], MUS:['MUSRP'], VIS:['VISRP'], VOC:['VOCRP'] };
const out = {};
const OUT = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/matrix_total.json';
for (const [s, scales] of Object.entries(subj)) for (const sc of scales) for (const g of [4,8,12]) {
  for (let y = 1990; y <= 2025; y++) {
    const samples = y <= 2012 && ['MAT','RED','SCI','WRI'].includes(s) ? [String(y), y + 'R2'] : [String(y)];
    for (const ys of samples) {
      let r;
      try { r = await naep({ type:'data', subject:s, grade:g, subscale:sc, variable:'TOTAL', jurisdiction:'NE,NP', stattype:'MN:MN', Year: ys }); }
      catch (e) { out[`${s}|${sc}|g${g}|${ys}`] = { err: String(e).slice(0,100) }; continue; }
      const res = Array.isArray(r.result) ? r.result : [];
      if (res.length) out[`${s}|${sc}|g${g}|${ys}`] = res.map(x => ({ j:x.jurisdiction, v:x.value, d:x.isStatDisplayable, e:x.errorFlag, smp:x.sample }));
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log('done', s, sc, g, Object.keys(out).length);
}
console.log('ALL DONE');
