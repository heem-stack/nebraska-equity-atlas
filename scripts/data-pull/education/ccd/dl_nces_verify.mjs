// Downloads the NCES raw CCD files used as the INDEPENDENT verification path (different publisher endpoint, file format and parser than the Urban API).
import { download } from './download.mjs';
const B = 'https://nces.ed.gov/ccd/';
const urls = [
 // membership (enrollment by race/sex/grade): wide format 2014-15, long format 2016-17+
 'data/zip/ccd_sch_052_1415_w_0216161a_txt.zip', 'data/zip/ccd_sch_052_1617_l_2a_11212017_CSV.zip', 'data/zip/ccd_SCH_052_1920_l_1a_082120.zip', 'data/zip/ccd_sch_052_2425_l_1a_073025.zip',
 // lunch program eligibility
 'data/zip/ccd_sch_033_1415_w_0216161a_txt.zip', 'data/zip/ccd_sch_033_1617_l_2a_11212017.zip', 'data/zip/ccd_sch_033_1920_l_1a_082120.zip', 'data/zip/ccd_sch_033_2324_l_1a_073124.zip',
 // staff
 'data/zip/ccd_sch_059_1415_w_0216161a_txt.zip', 'data/zip/ccd_sch_059_1617_l_2a_11212017.zip', 'data/zip/ccd_sch_059_1920_l_1a_082120.zip', 'data/zip/ccd_sch_059_2425_l_1a_073025.zip',
 // directory
 'data/zip/ccd_sch_029_1415_w_0216601a_txt.zip', 'data/zip/ccd_sch_029_1617_w_1a_11212017_csv.zip', 'data/zip/ccd_sch_029_1920_w_1a_082120.zip', 'data/zip/ccd_sch_029_2425_w_1a_073025.zip',
 // LEA directory (EL/IDEA counts via the CCD LEA files where published) and LEA staff
 'data/zip/ccd_lea_059_1920_l_1a_082120.zip', 'data/zip/ccd_lea_059_2324_l_1a_073124.zip',
];
for (const u of urls) { try { const r = await download(B + u, 'nces-raw'); console.log(u.split('/').pop(), r.cached ? 'cached' : (r.bytes / 1e6).toFixed(1) + ' MB', r.status ?? ''); } catch (e) { console.log(u, 'ERR', e.message); } await new Promise((r) => setTimeout(r, 700)); }
