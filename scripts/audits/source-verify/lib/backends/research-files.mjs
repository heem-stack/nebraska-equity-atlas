// source-verify / lib / backends / research-files.mjs   (Wave 2B: research bulk files, registry of the ORIGINAL official files)
// One entry per original file the research backend reads: the publisher URL, where the local byte-identical copy lives, and what the publisher answered to a HEAD request on 2026-12-28
// (Content-Length, Last-Modified): `agree` = the local size equals the publisher's Content-Length. Nothing here reads a file: the readers fingerprint what they open.
// Local copies are the raw response bodies the project's pull scripts stored under the sha1 of the request URL (the scripts keep the response body unchanged, so a stored body IS the
// published file); the COI and Opportunity Atlas files are the manual downloads of the publisher's own links.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from '../paths.mjs';
import { fingerprint } from './wave2b-common.mjs';

export const ENV_CACHE = process.env.RESEARCH_ENV_CACHE || 'C:/Users/meeha/gate-scratch/stat-verify/topic-environment/cache';
export const VD_CACHE = process.env.RESEARCH_VD_CACHE || path.join(ROOT, 'scripts', 'data-pull', '.cache', 'vital_deaths');
export const COI_DIR = process.env.RESEARCH_COI_DIR || 'C:/Users/meeha/Desktop/State of Black Nebraska/procedure data/trackC/Housing/r9_extra/coi30_2024';
export const OA_FILE = process.env.RESEARCH_OA_FILE || path.join(ROOT, 'scripts', 'data-pull', '.cache', 'justice', 'oi', 'county_outcomes_simple.csv');
export const CHECKED_UTC = '2026-12-28';

/** name the project's pull helpers give a cached body: sha1 of the request URL plus '?' (empty query), .bin */
export const cacheName = (url) => crypto.createHash('sha1').update(url + '?').digest('hex') + '.bin';

// ---- CDC/ATSDR Social Vulnerability Index (svi.cdc.gov): Nebraska state files (tract) and Nebraska county files, releases 2010 .. 2022
export const SVI_YEARS = [2010, 2014, 2016, 2018, 2020, 2022];
export const sviUrl = (year, level) => (level === 'tract' ? `https://svi.cdc.gov/Documents/Data/${year}/csv/states/Nebraska.csv` : `https://svi.cdc.gov/Documents/Data/${year}/csv/states_counties/Nebraska_county.csv`);
const SVI_HEAD = {
  '2010/tract': [410057, 'Wed, 10 May 2023 18:48:11 GMT'], '2010/county': [61323, 'Wed, 10 May 2023 19:05:12 GMT'],
  '2014/tract': [438171, 'Wed, 10 May 2023 18:12:07 GMT'], '2014/county': [73415, 'Wed, 10 May 2023 18:28:18 GMT'],
  '2016/tract': [380398, 'Tue, 16 May 2023 20:31:50 GMT'], '2016/county': [65213, 'Tue, 16 May 2023 20:32:10 GMT'],
  '2018/tract': [317006, 'Mon, 28 Aug 2023 21:33:04 GMT'], '2018/county': [53378, 'Mon, 28 Aug 2023 21:32:45 GMT'],
  '2020/tract': [393839, 'Thu, 20 Jul 2023 20:36:18 GMT'], '2020/county': [65245, 'Thu, 20 Jul 2023 20:36:00 GMT'],
  '2022/tract': [396154, 'Mon, 25 Nov 2024 19:55:25 GMT'], '2022/county': [65790, 'Mon, 25 Nov 2024 19:55:19 GMT'],
};
// ---- CDC/ATSDR Environmental Justice Index (eji.cdc.gov): Nebraska CSV zips, releases 2022 and 2024
export const EJI_YEARS = [2022, 2024];
export const ejiUrl = (year) => `https://eji.cdc.gov/Documents/Data/${year}/${year}_CSV/EJI_${year}_Nebraska_CSV.zip`;
const EJI_HEAD = { 2022: [171693, 'Tue, 03 Dec 2024 16:22:37 GMT'], 2024: [205609, 'Tue, 03 Dec 2024 16:31:13 GMT'] };
// ---- County Health Rankings & Roadmaps (University of Wisconsin Population Health Institute) national analytic files, releases 2010 .. 2025, supplemental 2026-03-25, and the trends file
const D = 'https://www.countyhealthrankings.org/sites/default/files/';
const M = D + 'media/document/';
export const CHR_RELEASES = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 'supp2026'];
export const CHR_URL = {
  2010: D + 'analytic_data2010.csv', 2011: D + 'analytic_data2011.csv', 2012: D + 'analytic_data2012.csv', 2013: D + 'analytic_data2013.csv', 2014: D + 'analytic_data2014.csv',
  2015: D + 'analytic_data2015.csv', 2016: D + 'analytic_data2016.csv', 2017: D + 'analytic_data2017.csv', 2018: D + 'analytic_data2018_0.csv', 2019: M + 'analytic_data2019.csv',
  2020: M + 'analytic_data2020_0.csv', 2021: M + 'analytic_data2021.csv', 2022: M + 'analytic_data2022.csv', 2023: M + 'analytic_data2023_0.csv', 2024: M + 'analytic_data2024.csv',
  2025: M + 'analytic_data2025_v3.csv', supp2026: M + 'analytic_supplement_20260325%5B1%5D.csv',
};
export const CHR_TRENDS_URL = M + 'chr_trends_csv_2025.csv';
const CHR_HEAD = {
  2010: [2318447, 'Wed, 08 Jan 2020 02:41:20 GMT'], 2011: [3319887, 'Wed, 08 Jan 2020 02:41:20 GMT'], 2012: [4331255, 'Wed, 08 Jan 2020 02:41:20 GMT'], 2013: [5539133, 'Wed, 08 Jan 2020 02:41:20 GMT'],
  2014: [6105883, 'Wed, 08 Jan 2020 02:41:21 GMT'], 2015: [6446238, 'Wed, 08 Jan 2020 02:41:21 GMT'], 2016: [6450733, 'Wed, 08 Jan 2020 02:41:21 GMT'], 2017: [7121304, 'Wed, 08 Jan 2020 02:41:21 GMT'],
  2018: [7829269, 'Wed, 08 Jan 2020 02:53:03 GMT'], 2019: [8238746, 'Fri, 17 Jan 2020 21:02:48 GMT'], 2020: [12165941, 'Tue, 30 Jan 2024 22:32:39 GMT'], 2021: [12481406, 'Thu, 09 Nov 2023 16:26:03 GMT'],
  2022: [12763323, 'Wed, 08 Nov 2023 21:47:18 GMT'], 2023: [12528929, 'Mon, 06 Nov 2023 22:18:05 GMT'], 2024: [12792857, 'Wed, 20 Mar 2024 00:34:56 GMT'], 2025: [13085361, 'Wed, 19 Nov 2025 19:16:28 GMT'],
  supp2026: [10821950, 'Wed, 25 Mar 2026 23:13:35 GMT'], trends: [60386144, 'Thu, 06 Mar 2025 15:59:41 GMT'],
};
// ---- Child Opportunity Index 3.0-2024 (diversitydatakids.org, Brandeis University): ZIP-code files. The publisher page links its public Globus endpoint; the two zips were downloaded from it on 2026-09-19.
export const COI_PAGE = 'https://www.diversitydatakids.org/research-library/child-opportunity-index-30-2024-zip-code-data';
export const COI_BASE = 'https://g-c49abb.63b05.8540.data.globus.org/public/COI%203.0-2024/';
export const COI_FILES = {
  overall: { name: 'coi30_2024_zip_overall_domains.zip', url: COI_BASE + 'ZIP%20codes%2C%20overall%20index%20and%20domains%20(COI%203.0-2024).zip', head: [50021160, null] },
  sub: { name: 'coi30_2024_zip_subdomains.zip', url: COI_BASE + 'ZIP%20codes%2C%20subdomains%20(COI%203.0-2024).zip', head: [173229026, null] },
};
// ---- Opportunity Atlas (Opportunity Insights): county_outcomes_simple.csv
export const OA_URL = 'https://opportunityinsights.org/wp-content/uploads/2018/10/county_outcomes_simple.csv';
const OA_HEAD = [1731009, 'Mon, 01 Oct 2018 06:16:56 GMT'];

const entry = ({ key, name, url, local, head, publisher, series }) => ({ key, name, url, local: local.replace(/\\/g, '/'), head_content_length: head[0], head_last_modified: head[1], publisher, series });
/** every original file of the research backend (existence is not checked here) */
export function registry() {
  const out = [];
  for (const y of SVI_YEARS) for (const level of ['tract', 'county']) {
    const url = sviUrl(y, level);
    out.push(entry({ key: `svi/${y}/${level}`, name: `svi_${y}_${level === 'tract' ? 'Nebraska' : 'Nebraska_county'}.csv`, url, local: path.join(ENV_CACHE, cacheName(url)), head: SVI_HEAD[`${y}/${level}`], publisher: 'CDC/ATSDR (svi.cdc.gov)', series: ['nea_env_svi_*'] }));
  }
  for (const y of EJI_YEARS) { const url = ejiUrl(y); out.push(entry({ key: `eji/${y}`, name: `EJI_${y}_Nebraska_CSV.zip`, url, local: path.join(ENV_CACHE, cacheName(url)), head: EJI_HEAD[y], publisher: 'CDC/ATSDR (eji.cdc.gov)', series: ['nea_env_eji_*'] })); }
  for (const r of CHR_RELEASES) { const url = CHR_URL[r]; out.push(entry({ key: `chr/${r}`, name: decodeURIComponent(url.split('/').pop()), url, local: path.join(VD_CACHE, cacheName(url)), head: CHR_HEAD[r], publisher: 'County Health Rankings & Roadmaps (countyhealthrankings.org)', series: r === 2025 ? ['nea_vital_chr_*', 'nea_health_chr_*'] : ['nea_vital_chr_*'] })); }
  out.push(entry({ key: 'chr/trends', name: 'chr_trends_csv_2025.csv', url: CHR_TRENDS_URL, local: path.join(VD_CACHE, cacheName(CHR_TRENDS_URL)), head: CHR_HEAD.trends, publisher: 'County Health Rankings & Roadmaps (countyhealthrankings.org)', series: ['nea_vital_chr_premature_death_trend', 'nea_vital_chr_alcohol_impaired_driving_deaths_pct'] }));
  for (const [k, f] of Object.entries(COI_FILES)) out.push(entry({ key: `coi/${k}`, name: f.name, url: f.url, local: path.join(COI_DIR, f.name), head: f.head, publisher: 'Diversitydatakids.org / Brandeis University (Child Opportunity Index 3.0-2024)', series: ['coi30_*'] }));
  out.push(entry({ key: 'oa/county_outcomes', name: 'county_outcomes_simple.csv', url: OA_URL, local: OA_FILE, head: OA_HEAD, publisher: 'Opportunity Insights (Opportunity Atlas)', series: ['nea_cj_oa_incarceration_rate_p25_pct'] }));
  return out;
}
const REG = new Map(registry().map((e) => [e.key, e]));
/** the entry of a key (throws for an unknown key) */
export const fileOf = (key) => { const e = REG.get(key); if (!e) throw new Error('unknown research file ' + key); return e; };
/** local path of a key; null when the file is not on this machine */
export const localOf = (key) => { const e = fileOf(key); return fs.existsSync(e.local) ? e.local : null; };

/** fingerprint block of the files a run used: { name, local_path, size, sha256, publisher_url, publisher: { content_length, last_modified, checked_utc, agree }, series, original_official_file } */
export function fingerprintBlock(keys) {
  return [...new Set(keys)].sort().map((k) => {
    const e = fileOf(k); const fp = fingerprint(e.local);
    return { name: e.name, local_path: e.local, size: fp.size, sha256: fp.sha256, publisher_url: e.url, publisher: { content_length: e.head_content_length, last_modified: e.head_last_modified, source: e.publisher, checked_utc: CHECKED_UTC, agree: fp.size === e.head_content_length }, series: e.series, original_official_file: true };
  });
}
