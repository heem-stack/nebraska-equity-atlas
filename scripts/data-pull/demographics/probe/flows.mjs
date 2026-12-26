import { get, API } from '../lib/client.mjs';
for (const y of [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022]) {
  try { const r = await get(`${API}/${y}/acs/flows?get=FULL1_NAME,FULL2_NAME,MOVEDIN,MOVEDOUT,MOVEDNET,MOVEDIN_M,MOVEDNET_M&for=county:055&in=state:31`, { allow404: true }); console.log(y, r ? (r.length - 1) + ' rows ' + JSON.stringify(r[1]) : 'NA'); } catch (e) { console.log(y, 'ERR', String(e.message).slice(0, 80)); }
}
