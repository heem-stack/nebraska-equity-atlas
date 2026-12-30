// source-verify / lib / backends / cdc2-soda-brfss.mjs   (Wave 3B)
// CDC BRFSS Prevalence Data (data.cdc.gov dttw-5yxu), Nebraska state, by race / ethnicity: the `brfss_q.<questionid>[.<response>]` series of
// scripts/data-pull/health_social_infra/pull_brfss.py (ported: the topic skip list, the single-outcome response rule, MULTI responses, the id slug, the race map and the
// n < 100 suppression). A cell with an unweighted n under 100 (or no sample size) is served hidden although the origin publishes a value: reproduced as suppressByRule.
// The legacy `cdc_brfss_*`, `nea_health_brfss_*` and `brfss.ever_*` fold series have no generator and are not claimed here (they stay backend_pending, reason in the report).
import { sodaFamily, fnum, rnd, SCALE_95_TO_90, slugify, idxPut, entryKey } from './cdc2-soda-core.mjs';

export const BRFSS_DS = 'dttw-5yxu';
export const BRFSS_2010_DS = 'y4ft-s73h';
const RACE2010 = { Overall: 'all', 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', Hispanic: 'hispanic', 'Multiracial, non-Hispanic': 'multiracial', 'Other, non-Hispanic': 'other' };
const Q2010 = ['_RFMAM2Y', '_MAM502Y', '_RFPAP32', '_RFSIGM2', '_RFPSA2Y', '_RFBLDS2'];
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const SKIP_TOPICS = new Set(['Age', 'Education', 'Employment', 'Income', 'Marital Status', 'Number of Children', 'Race', 'Rent/Own Home', 'Sex']);
const RACE = { Overall: 'all', 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', Hispanic: 'hispanic', 'Asian, non-Hispanic': 'asian', 'American Indian or Alaskan Native, non-Hispanic': 'aian', 'Native Hawaiian or other Pacific Islander, non-Hispanic': 'nhpi', 'Multiracial, non-Hispanic': 'multiracial', 'Other, non-Hispanic': 'other' };
const NEG = /^(no\b|not |did not|do not|does not|have not|have never|never|zero|good or better|one or more|normal|eligible respondent, does not)/i;
const MULTI = {
  DIABETE: ['Yes'], CHECKUP1: ['Within the past year'], _MENT14D: ['14+ days when mental health not good'], _PHYS14D: ['14+ days when physical health not good'], _CHOLCH: ['Checked in past 5 years'], _BMI5CAT: ['Obese (BMI 30.0 - 99.8)'], CHCVIS: ['Yes'],
  _CRCREC1: ['Received one or more of the recommended CRC tests within the recommended time interval'], _CRCREC2: ['Received one or more of the recommended CRC tests within the recommended time interval'], _CRCREC3: ['Received one or more of the recommended CRC tests within the recommended time interval'],
  _RFBLDS4: ['Had a blood stool test in the past year'], _RFBLDS5: ['Had a blood stool test in the past year'], _RFBLDS6: ['Had a blood stool test in the past year'],
  _CHOLCHK: ['Checked in past 5 years'], PERSDOC: ['Yes, only one'], TETANUS: ['Yes, Tdap'],
};
export const isBrfssQId = (id) => /^brfss_q\./.test(id);

function publishedResponses(qid, responses) {
  for (const [pre, rs] of Object.entries(MULTI)) if (qid.startsWith(pre)) { const low = new Map(responses.map((r) => [r.toLowerCase(), r])); return rs.map((x) => low.get(x.toLowerCase())).filter((x) => x !== undefined); }
  const keep = responses.filter((r) => !NEG.test(r.trim()));
  return responses.length === 2 && keep.length === 1 ? keep : [];
}
/** python sorted() on strings: code point order */
const sortedStrings = (a) => [...a].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

export function buildBrfssIndex(raw) {
  const idx = new Map(); const data = raw.get('brfss') ?? []; const skipped = [];
  const byQ = new Map();
  for (const x of data) { const k = `${x.topic}\u0000${x.questionid}`; (byQ.get(k) ?? byQ.set(k, new Set()).get(k)).add(x.response); }
  const wanted = new Map();
  for (const [k, rs] of byQ) { const [topic, qid] = k.split('\u0000'); if (SKIP_TOPICS.has(topic)) continue; const pr = publishedResponses(qid, sortedStrings(rs)); if (!pr.length) { skipped.push(qid); continue; } for (const r of pr) wanted.set(`${qid}\u0000${r.toLowerCase()}`, [topic, r]); }
  for (const x of data) {
    const w = wanted.get(`${x.questionid}\u0000${String(x.response ?? '').toLowerCase()}`); if (!w) continue;
    const race = own(RACE, x.break_out); if (!race) continue;
    const [, resp] = w; const iid = `brfss_q.${slugify(x.questionid)}${resp.toLowerCase() === 'yes' ? '' : '.' + slugify(resp).slice(0, 40)}`;
    const y = Number(x.year); const v = x.data_value; const nTxt = x.sample_size; const n = nTxt === undefined || nTxt === null || nTxt === '' ? null : Math.trunc(Number(nTxt));
    const noValue = v === undefined || v === null || v === '';
    const lo = fnum(x.confidence_limit_low); const hi = fnum(x.confidence_limit_high);
    const hidden = noValue || n === null || n < 100;
    const value = noValue ? null : rnd(Number(v), 2);
    idxPut(idx, iid, entryKey('state', '31', y, race), { level: 'state', value, moe: !hidden && lo !== null && hi !== null ? rnd(((hi - lo) / 2) * SCALE_95_TO_90, 2) : null, ci: !hidden && lo !== null && hi !== null, suppressByRule: value !== null && hidden ? 'brfss_unweighted_n_under_100' : null, request: `data.cdc.gov/resource/${BRFSS_DS}.json NE year=${y} questionid=${x.questionid} response=${x.response} break_out=${x.break_out}` });
  }
  // 2010 cancer-screening rows (pull_brfss_2010_cancer.py): BRFSS Prevalence Data 2010 and prior (y4ft-s73h); n = Yes + No sample sizes of the same race group, the rule is the same (n < 100 hides)
  const by = new Map();
  for (const x of raw.get('brfss2010') ?? []) { const race = own(RACE2010, x.break_out); if (!race) continue; const k = `${x.questionid}\u0000${x.break_out}`; (by.get(k) ?? by.set(k, new Map()).get(k)).set(x.response, x); }
  for (const [k, resp] of by) {
    const [qid, bo] = k.split('\u0000'); const yes = resp.get('Yes'); const no = resp.get('No'); if (!yes || !no) { skipped.push(qid); continue; }
    const n = Math.trunc(Number(yes.sample_size)) + Math.trunc(Number(no.sample_size)); const v = yes.data_value; const noValue = v === undefined || v === null || v === '';
    const lo = fnum(yes.confidence_limit_low); const hi = fnum(yes.confidence_limit_high); const hidden = noValue || !(n >= 100);
    const iid = 'brfss_q.' + qid.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    idxPut(idx, iid, entryKey('state', '31', 2010, RACE2010[bo]), { level: 'state', value: noValue ? null : rnd(Number(v), 2), moe: !hidden && lo !== null && hi !== null ? rnd(((hi - lo) / 2) * SCALE_95_TO_90, 2) : null, ci: !hidden && lo !== null && hi !== null, suppressByRule: !noValue && hidden ? 'brfss_unweighted_n_under_100' : null, request: `data.cdc.gov/resource/${BRFSS_2010_DS}.json NE year=2010 questionid=${qid} break_out=${bo} (Yes + No sample sizes)` });
  }
  idx.skipped = { questions_not_published: skipped.length };
  return idx;
}
const requests = [
  { key: 'brfss', dataset: BRFSS_DS, where: "locationabbr='NE'", order: 'year,topicid,questionid,responseid,breakoutid', levels: ['state'], label: 'BRFSS Prevalence Data, Nebraska' },
  { key: 'brfss2010', dataset: BRFSS_2010_DS, where: "locationabbr='NE' AND year='2010' AND break_out_category in ('Overall','Race/Ethnicity') AND questionid in ('" + Q2010.join("','") + "')", order: 'questionid,break_out,response', levels: ['state'], label: 'BRFSS Prevalence Data (2010 and prior), Nebraska 2010' },
];
export const BRFSS_FAMILY = sodaFamily({ name: 'brfss-q', claims: isBrfssQId, requests, build: buildBrfssIndex });

export function brfssRecipe(id, e) {
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/dttw-5yxu.json', dataset: 'CDC BRFSS Prevalence Data, Nebraska' },
    request: { template: "https://data.cdc.gov/resource/dttw-5yxu.json?$where=locationabbr='NE'&$order=year,topicid,questionid,responseid,breakoutid&$limit=50000&$offset={page}", note: 'SODA is keyless; two pages cover the 60,793 Nebraska rows; the 2010 cancer-screening rows (_RFMAM2Y, _MAM502Y, _RFPAP32, _RFSIGM2, _RFPSA2Y, _RFBLDS2) come from y4ft-s73h (BRFSS Prevalence Data 2010 and prior, one request, n = Yes + No sample sizes; pull_brfss_2010_cancer.py)' },
    vintage: { rule: 'served year = the BRFSS survey year of the record' },
    geography: { levels: ['state'], note: 'BRFSS prevalence is published for the state only' },
    selection: { id_rule: 'brfss_q.<slug(questionid)>[.<slug(response)[:40]>]; one id per (questionid, published response); topics Age, Education, Employment, Income, Marital Status, Number of Children, Race, Rent/Own Home and Sex skipped; the single non-negated response of a two-response question, or the MULTI response list', race: 'Overall and the eight non-Hispanic / Hispanic groups of the source' },
    transform: { id: 'published_value', formula: 'data_value rounded to 2 decimals; hidden (low_n) when the unweighted sample size is under 100 or missing' },
    rounding: { decimals: Number.isInteger(e?.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_confidence_interval', fields: ['moe'], note: 'moe = (limit_high - limit_low) / 2 x 1.645 / 1.96, rounded to 2 decimals' },
    generator: ['scripts/data-pull/health_social_infra/pull_brfss.py', 'scripts/data-pull/cancer/pull_brfss_2010_cancer.py'],
  };
}
