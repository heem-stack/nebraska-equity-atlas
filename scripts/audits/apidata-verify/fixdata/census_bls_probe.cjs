'use strict';
// Probe (read-only): which years/geos each non-ACS Census product publishes for Nebraska. Keys handled by lib/http.cjs only.
const { http } = require('./_common.cjs');
const L = require('../sources/census_nonacs_lib.cjs');
const B = 'https://api.census.gov/data';
async function tryq(label, url, p) {
  try { const j = await L.cget(http, url, p); console.log('OK ', label, j ? (j.length - 1) + ' rows; ' + JSON.stringify(j.slice(0, 2)).slice(0, 220) : 'empty(204)'); return j; }
  catch (e) { console.log('ERR', label, e.message.slice(0, 120)); return null; }
}
(async () => {
  const which = process.argv[2] || 'all';
  if (which === 'all' || which === 'saipe') for (const y of [2005, 2010, 2011, 2014, 2025, 2026]) await tryq('saipe ' + y, B + '/timeseries/poverty/saipe', { get: 'NAME,SAEPOVRTALL_PT,SAEMHI_PT', for: 'county:055', in: 'state:31', time: String(y) });
  if (which === 'all' || which === 'cbp') for (const y of [2008, 2009, 2010, 2011, 2012, 2013, 2014, 2024]) {
    const nv = y >= 2017 ? 'NAICS2017' : y >= 2012 ? 'NAICS2012' : y >= 2008 ? 'NAICS2007' : 'NAICS2002';
    await tryq('cbp ' + y, `${B}/${y}/cbp`, { get: 'ESTAB,EMP,PAYANN', for: 'county:055', in: 'state:31', [nv]: '00' });
  }
  if (which === 'all' || which === 'nonemp') for (const y of [2008, 2009, 2010, 2011, 2012, 2013, 2014, 2025]) {
    const nv = y >= 2022 ? 'NAICS2022' : y >= 2017 ? 'NAICS2017' : y >= 2012 ? 'NAICS2012' : 'NAICS2007';
    await tryq('nonemp ' + y, `${B}/${y}/nonemp`, { get: 'NESTAB,NRCPTOT', for: 'county:055', in: 'state:31', [nv]: '00' });
  }
  if (which === 'all' || which === 'sahie') for (const y of [2006, 2008, 2009, 2010, 2011, 2014, 2025]) await tryq('sahie ' + y, B + '/timeseries/healthins/sahie', { get: 'NAME,PCTUI_PT,NUI_PT,PCTUI_MOE,RACECAT', for: 'state:31', time: String(y), AGECAT: '0', SEXCAT: '0', IPRCAT: '0', RACECAT: '1' });
  if (which === 'all' || which === 'abs') for (const y of [2017, 2018, 2025, 2026]) await tryq('abscs ' + y, `${B}/${y}/abscs`, { get: 'FIRMPDEMP,RACE_GROUP', for: 'state:31', RACE_GROUP: '40', ETH_GROUP: '001', SEX: '001', VET_GROUP: '001', NAICS2022: '00', YEAR: String(y) });
  if (which === 'all' || which === 'qwi') for (const t of ['2009-Q4', '2010-Q1', '2012-Q1', '2014-Q4', '2025-Q3', '2025-Q4', '2026-Q1']) await tryq('qwi ' + t, B + '/timeseries/qwi/rh', { get: 'Emp,EarnS,HirA,Sep', for: 'state:31', time: t, ownercode: 'A05', industry: '00', race: 'A2', ethnicity: 'A0', sex: '0', agegrp: 'A00', education: 'E0', firmage: '0', firmsize: '0' });
  if (which === 'all' || which === 'dec') {
    await tryq('sf1 2010 H16', B + '/2010/dec/sf1', { get: 'NAME,H16_001N,H16_002N', for: 'state:31' });
    await tryq('sf1 2010 H16A', B + '/2010/dec/sf1', { get: 'NAME,H16A001,H16A002', for: 'state:31' });
    await tryq('sf1 2010 H4', B + '/2010/dec/sf1', { get: 'NAME,H4001,H4002', for: 'state:31' });
    await tryq('sf1 2010 HCT', B + '/2010/dec/sf1', { get: 'NAME,HCT001001,HCT002001', for: 'state:31' });
  }
  if (which === 'all' || which === 'pep') {
    await tryq('pep 2019 charagegroups', B + '/2019/pep/charagegroups', { get: 'NAME,POP,AGEGROUP', for: 'county:055', in: 'state:31', YEAR: '1' });
    await tryq('pep 2019 charagegroups all', B + '/2019/pep/charagegroups', { get: 'NAME,POP,AGEGROUP,RACE,HISP,DATE_CODE', for: 'state:31', AGEGROUP: '0' });
    await tryq('pep 2020 charagegroups', B + '/2020/pep/charagegroups', { get: 'NAME,POP', for: 'state:31' });
    await tryq('pep 2019 population', B + '/2019/pep/population', { get: 'NAME,POP,DATE_CODE', for: 'county:055', in: 'state:31' });
    await tryq('pep 2021 charv', B + '/2021/pep/charv', { get: 'NAME,POP', for: 'state:31', YEAR: '2020', MONTH: '7', POPGROUP: '4', HISP: '0', AGE: '0000' });
  }
})();
