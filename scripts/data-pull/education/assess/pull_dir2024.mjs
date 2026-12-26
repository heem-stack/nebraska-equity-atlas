import { getJson } from './lib.mjs';
const r = await getJson('https://educationdata.urban.org/api/v1/schools/ccd/directory/2024/?fips=31', { tries: 7, timeoutMs: 175000 });
console.log(r.status, r.json?.count, r.json?.results?.length, r.json?.next);
