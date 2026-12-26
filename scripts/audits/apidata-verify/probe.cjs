'use strict';
/** Reachability probe: one tiny request per source family. Prints status only (no keys, no bodies). */
const { get, hasSecret, ENV_NAMES, redact } = require('./lib/http.cjs');

const probes = [
  ['FBI CDE state arrests (api.data.gov)', 'https://api.usa.gov/crime/fbi/cde/arrest/state/NE/all', { params: { from: '01-2019', to: '12-2019', type: 'totals' }, secretParam: ['API_KEY', 'DATA_GOV_API_KEY'] }],
  ['FBI CDE agency list NE', 'https://api.usa.gov/crime/fbi/cde/agency/byStateAbbr/NE', { secretParam: ['API_KEY', 'DATA_GOV_API_KEY'] }],
  ['College Scorecard (api.data.gov)', 'https://api.data.gov/ed/collegescorecard/v1/schools', { params: { 'school.state': 'NE', _per_page: 1, _fields: 'id,school.name' }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] }],
  ['Census SAIPE timeseries', 'https://api.census.gov/data/timeseries/poverty/saipe', { params: { get: 'NAME,SAEPOVALL_PT,SAEMHI_PT', for: 'state:31', time: '2022' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['Census PEP charv 2023', 'https://api.census.gov/data/2023/pep/charv', { params: { get: 'NAME,POP', for: 'state:31', YEAR: '2023', MONTH: '7', AGEGROUP: '0', RACE: '1', HISP: '0', SEX: '0' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['Census QWI sa', 'https://api.census.gov/data/timeseries/qwi/sa', { params: { get: 'Emp,EarnS', for: 'state:31', time: '2022-Q1', sex: '0', agegrp: 'A00', race: 'A1', ethnicity: 'A0', education: 'E0', ownercode: 'A00', industry: '00', seasonadj: 'U' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['Census CBP 2022', 'https://api.census.gov/data/2022/cbp', { params: { get: 'ESTAB,EMP,PAYANN', for: 'state:31', NAICS2017: '00' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['Census SAHIE', 'https://api.census.gov/data/timeseries/healthins/sahie', { params: { get: 'NAME,PCTUI_PT', for: 'state:31', time: '2022', RACECAT: '0', AGECAT: '0', SEXCAT: '0', IPRCAT: '0' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['Census nonemp', 'https://api.census.gov/data/2021/nonemp', { params: { get: 'NESTAB,NRCPTOT', for: 'state:31', NAICS2017: '00' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['Census ABS', 'https://api.census.gov/data/2022/abstcb', { params: { get: 'NAME,FIRMPDEMP,EMP', for: 'state:31', NAICS2017: '00', RACE_GROUP: '00', SEX: '001', ETH_GROUP: '001', VET_GROUP: '001' }, secretParam: ['key', 'CENSUS_API_KEY'] }],
  ['CDC PLACES county (Socrata)', 'https://data.cdc.gov/resource/swc5-untb.json', { params: { $limit: 1, stateabbr: 'NE' } }],
  ['CDC BRFSS prevalence dttw-5yxu', 'https://data.cdc.gov/resource/dttw-5yxu.json', { params: { $limit: 1, locationabbr: 'NE' } }],
  ['CDC NCHS mortality', 'https://data.cdc.gov/resource/bi63-dtpu.json', { params: { $limit: 1 } }],
  ['CFPB HMDA data browser', 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations', { params: { states: 'NE', years: '2023', actions_taken: '1' } }],
  ['BLS LAUS v1 (public)', 'https://api.bls.gov/publicAPI/v1/timeseries/data/LASST310000000000003', { params: { startyear: '2022', endyear: '2023' } }],
  ['USAspending', 'https://api.usaspending.gov/api/v2/references/toptier_agencies/', {}],
  ['Urban Ed Data (CCD)', 'https://educationdata.urban.org/api/v1/schools/ccd/enrollment/2021/grade-99/?fips=31&race=99&sex=99&per_page=1', {}],
  ['KidsCount data API', 'https://datacenter.aecf.org/rest/v1/data/10195', {}],
  ['LegiScan', 'https://api.legiscan.com/', { params: { op: 'getSessionList', state: 'NE' }, secretParam: ['key', 'LEGISCAN_API_KEY'] }],
  ['health.gov HP2030 API', 'https://health.gov/myhealthfinder/api/v4/topicsearch.json', { params: { lang: 'en', keyword: 'diabetes' } }],
  ['Congress.gov (api.data.gov)', 'https://api.congress.gov/v3/bill', { params: { limit: 1, format: 'json' }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] }],
  ['HUD user API (token)', 'https://www.huduser.gov/hudapi/public/fmr/statedata/NE', { secretParam: ['header:Authorization', 'HUD_API_TOKEN'] }],
];

(async () => {
  console.log('env var names:', ENV_NAMES().join(', '));
  for (const [name, url, opts] of probes) {
    try {
      const j = await get(url, { ...opts, retries: 2, timeoutMs: 40000, noCache: true });
      const shape = Array.isArray(j) ? `array[${j.length}]` : typeof j === 'object' ? `object{${Object.keys(j).slice(0, 6).join(',')}}` : typeof j;
      console.log(`OK    ${name}: ${shape}`);
    } catch (e) {
      console.log(`FAIL  ${name}: ${redact(e.message).slice(0, 160)}`);
    }
  }
})();
