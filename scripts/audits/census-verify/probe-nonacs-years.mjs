#!/usr/bin/env node
/** census-verify / probe-nonacs-years.mjs - first and last year the Census API publishes for the non-ACS products the site serves (Nebraska state level probe). Output: <reports>/stat-census-nonacs-first-year.csv */
import fs from 'node:fs';
import path from 'node:path';
import { API, censusGet } from './lib/census-client.mjs';
const REPORTS = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const ok = async (u) => { const r = await censusGet(u); return !!r && r.length > 1; };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const P = [
  ['SAHIE (health insurance, timeseries/healthins/sahie)', range(2000, 2025), (y) => ok(`${API}/timeseries/healthins/sahie?get=NAME,PCTUI_PT&for=state:31&time=${y}&AGECAT=0&SEXCAT=0&IPRCAT=0&RACECAT=0`), 'state; county the same years; race detail (RACECAT 1-7) at state only'],
  ['SAIPE (poverty, timeseries/poverty/saipe)', range(1989, 2025), (y) => ok(`${API}/timeseries/poverty/saipe?get=NAME,SAEPOVRTALL_PT&for=state:31&time=${y}`), 'state and county, all races only'],
  ['CBP (County Business Patterns, /data/Y/cbp)', range(1986, 2024), async (y) => { for (const n of ['NAICS2017', 'NAICS2022', 'NAICS2012', 'NAICS2007', 'NAICS2002', 'SIC']) if (await ok(`${API}/${y}/cbp?get=NAME,ESTAB&for=state:31&${n === 'SIC' ? 'SIC=-' : n + '=00'}`)) return true; return false; }, 'state and county; no race detail'],
  ['Nonemployer Statistics (/data/Y/nonemp)', range(1997, 2024), async (y) => { for (const n of ['NAICS2022', 'NAICS2017', 'NAICS2012', 'NAICS2007', 'NAICS2002']) if (await ok(`${API}/${y}/nonemp?get=NAME,NESTAB&for=state:31&${n}=00`)) return true; return false; }, 'state and county; no race detail'],
  ['ABS employer firms (abscs)', range(2014, 2025), async (y) => { for (const n of ['NAICS2022', 'NAICS2017']) if (await ok(`${API}/${y}/abscs?get=NAME,FIRMPDEMP&for=state:31&${n}=00&RACE_GROUP=00&SEX=001&VET_GROUP=001&ETH_GROUP=001`)) return true; return false; }, 'state; county from the 2022 vintage; race of owner'],
  ['ABS nonemployer (absnesd)', range(2014, 2025), async (y) => { for (const n of ['NAICS2022', 'NAICS2017']) if (await ok(`${API}/${y}/absnesd?get=NAME,FIRMNOPD&for=state:31&${n}=00&RACE_GROUP=00&SEX=001&VET_GROUP=001&ETH_GROUP=001`)) return true; return false; }, 'state; county from the 2022 vintage; race of owner'],
  ['PEP charv (population by race, vintage 2025)', range(2018, 2026), (y) => ok(`${API}/${y}/pep/charv?get=NAME,POP&for=state:31&MONTH=7&SEX=0&AGE=0000&POPGROUP=001&HISP=0&UNIVERSE=R`), 'vintage 2025 carries July 1 2020-2025; earlier vintages use other endpoints (pep/charagegroups, pep/population)'],
  ['Decennial PL 94-171 (/data/Y/dec/pl)', [2000, 2010, 2020], (y) => ok(`${API}/${y}/dec/pl?get=NAME&for=state:31`), 'census years only; 2000 table names differ'],
  ['Decennial DHC (/data/2020/dec/dhc) and SF1 2010', [2000, 2010, 2020], (y) => ok(y === 2020 ? `${API}/2020/dec/dhc?get=NAME,H4_001N&for=state:31` : `${API}/${y}/dec/sf1?get=NAME,H004001&for=state:31`), 'census years only'],
  ['QWI (timeseries/qwi/sa, all industries)', range(1995, 2026), (y) => ok(`${API}/timeseries/qwi/sa?get=Emp&year=${y}&quarter=1&ownercode=A05&industry=00&sex=0&agegrp=A00&education=E0&for=state:31`), 'state and county; race detail via qwi/rh'],
];
const rows = ['product,first_year_published,last_year_published,n_years,years_listed,note'];
for (const [name, years, fn, note] of P) {
  const pub = [];
  for (const y of years) if (await fn(y)) pub.push(y);
  rows.push([`"${name}"`, pub[0] ?? '', pub.length ? pub[pub.length - 1] : '', pub.length, pub.join(' '), `"${note}"`].join(','));
  console.log(name, pub[0], pub[pub.length - 1], pub.length);
}
fs.writeFileSync(path.join(REPORTS, 'stat-census-nonacs-first-year.csv'), rows.join('\n') + '\n');
