"""CDC BRFSS Prevalence Data (data.cdc.gov dttw-5yxu) -> Nebraska state-level prevalence by race/ethnicity, 2011-2023, with a CORRECT join key.

ROOT CAUSE of the 402 conflicting `cdc_brfss_*` rows (data-quality fix F35): the legacy extract keyed rows by TOPIC (e.g. "Binge Drinking")
and dropped questionid + response. BRFSS renumbers its calculated variables when the definition changes (_RFBING5 -> _RFBING6,
_RFMAM2Y women 40+ vs _MAM5021 women 50-74, DIABETE3 -> DIABETE4 ...), and every question also has a Yes AND a No row, so one
topic/geo/race/year carried 2-3 different values. This script keys every value by (questionid, response, race, year) -- the dataset's real
primary key (0 duplicates over 60,793 NE rows) -- and publishes one indicator per (questionid, published response).

Race groups are the source's own non-Hispanic race categories + Hispanic (matches docs/data-standard.md); BRFSS is published for the STATE only
(source-level: no county/place/ZIP/tract). Suppressed: unweighted n < 100 (low_n) or no published estimate (api_no_estimate).
Output: public/data/geo_indicators_health_cdc_brfss_state_2011_2025.json, scripts/data-pull/manifests/health_cdc_brfss_indicator_metadata.json,
scripts/data-pull/manifests/health_cdc_brfss.json (incl. legacy-id supersession map). Cached; no key needed.
"""
import collections, json, os, re, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c

HB, LB, N = 'higher_better', 'lower_better', 'neutral'
SKIP_TOPICS = {'Age', 'Education', 'Employment', 'Income', 'Marital Status', 'Number of Children', 'Race', 'Rent/Own Home', 'Sex'}
RACE = {'Overall': ('all', 'All'), 'White, non-Hispanic': ('white', 'White'), 'Black, non-Hispanic': ('black', 'Black'), 'Hispanic': ('hispanic', 'Latino'),
        'Asian, non-Hispanic': ('asian', 'Asian American'), 'American Indian or Alaskan Native, non-Hispanic': ('aian', 'Native American'),
        'Native Hawaiian or other Pacific Islander, non-Hispanic': ('nhpi', 'Pacific Islander'), 'Multiracial, non-Hispanic': ('multiracial', 'Mixed/other'),
        'Other, non-Hispanic': ('other', 'Other')}
NEG = re.compile(r"^(no\b|not |did not|do not|does not|have not|have never|never|zero|good or better|one or more|normal|eligible respondent, does not)", re.I)
MULTI = {  # questionid prefix -> responses to publish (multi-category questions); anything else with >2 responses is skipped and logged
    'DIABETE': ['Yes'], 'CHECKUP1': ['Within the past year'], '_MENT14D': ['14+ days when mental health not good'], '_PHYS14D': ['14+ days when physical health not good'],
    '_CHOLCH': ['Checked in past 5 years'], '_BMI5CAT': ['Obese (BMI 30.0 - 99.8)'], 'CHCVIS': ['Yes'],
    '_CRCREC1': ['Received one or more of the recommended CRC tests within the recommended time interval'], '_CRCREC2': ['Received one or more of the recommended CRC tests within the recommended time interval'],
    '_CRCREC3': ['Received one or more of the recommended CRC tests within the recommended time interval'],
    '_RFBLDS4': ['Had a blood stool test in the past year'], '_RFBLDS5': ['Had a blood stool test in the past year'], '_RFBLDS6': ['Had a blood stool test in the past year'],
    '_CHOLCHK': ['Checked in past 5 years'], 'PERSDOC': ['Yes, only one'], 'TETANUS': ['Yes, Tdap']}
HB_TOPICS = {'Aerobic Activity', 'Blood Stool Test', 'Cholesterol Checked', 'Colonoscopy', 'Dental Visit', 'Exercise', 'Flu Shot', 'Health Care Coverage', 'Last Checkup',
             'Mammogram', 'Pap Test', 'PSA Test', 'Personal Care Provider', 'Physical Activity Index', 'Pneumonia Vaccination', 'Seatbelt Use', 'Shingle Vaccination',
             'Sigmoidoscopy', 'Strength Activity', 'Tetanus Shot', 'USPSTF Recommendations', 'Under 65 Coverage', 'Had CAT/CT Chest Scan'}
NEUTRAL_TOPICS = {'Alcohol Consumption', 'HIV Test', 'Internet', 'Veteran Status'}
LEGACY = {  # legacy cdc_brfss_<x> (topic-keyed, conflicting) -> BRFSS topics that now carry it per question version
    'cdc_brfss_cancer': ['Other Cancer', 'Skin Cancer'], 'cdc_brfss_cardiovascular': ['Cardiovascular Disease'], 'cdc_brfss_physical_inactivity': ['Exercise'],
    'cdc_brfss_mammogram': ['Mammogram'], 'cdc_brfss_smoking': ['Current Smoker Status'], 'cdc_brfss_alcohol_consumption': ['Alcohol Consumption'],
    'cdc_brfss_asthma': ['Asthma'], 'cdc_brfss_depression': ['Depression'], 'cdc_brfss_diabetes': ['Diabetes'], 'cdc_brfss_disability': ['Disability status']}


def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', s.lower()).strip('_')


def fetch():
    out, off = [], 0
    while True:
        q = urllib.parse.urlencode({'$where': "locationabbr='NE'", '$limit': '50000', '$offset': str(off), '$order': 'year,topicid,questionid,responseid,breakoutid'})
        d = c.http_json('https://data.cdc.gov/resource/dttw-5yxu.json?' + q)
        out += d; off += 50000
        if len(d) < 50000: return out


def published_responses(qid, responses):
    for pre, rs in MULTI.items():
        if qid.startswith(pre):
            low = {r.lower(): r for r in responses}
            return [low[x.lower()] for x in rs if x.lower() in low]
    keep = [r for r in responses if not NEG.match(r.strip())]
    return keep if len(responses) == 2 and len(keep) == 1 else []


def clean_q(q):
    q = re.sub(r'\s*\(variable calculated from one or more BRFSS questions\)', '', q)
    return re.sub(r'\s+', ' ', q).strip().rstrip('?')


def main():
    data = fetch()
    by_q = collections.defaultdict(set)
    for x in data: by_q[(x['topic'], x['questionid'])].add(x['response'])
    wanted, skipped = {}, []
    for (topic, qid), rs in by_q.items():
        if topic in SKIP_TOPICS: continue
        pr = published_responses(qid, sorted(rs))
        if not pr: skipped.append({'topic': topic, 'questionid': qid, 'responses': sorted(rs), 'reason': 'multi-category / no single outcome response; not published'}); continue
        for r in pr: wanted[(qid, r.lower())] = (topic, r)
    years_of = collections.defaultdict(set)
    for x in data:
        k = (x['questionid'], x['response'].lower())
        if k in wanted and x['break_out_category'] in ('Race/Ethnicity', 'Overall') and x.get('data_value') not in (None, ''): years_of[k].add(int(x['year']))
    meta, rows, seen = {}, [], set()
    qtext = {}
    for x in data: qtext.setdefault(x['questionid'], clean_q(x['question']))
    for x in data:
        k = (x['questionid'], x['response'].lower())
        if k not in wanted or x['break_out'] not in RACE: continue
        topic, resp = wanted[k]
        qid = x['questionid']
        yrs = sorted(years_of[k]) or [int(x['year'])]
        iid = f"brfss_q.{slug(qid)}" + ('' if resp.lower() == 'yes' else '.' + slug(resp)[:40])
        lab = qtext[qid][:120] + ('' if resp.lower() == 'yes' else f' - {resp}')[:60] + f' ({yrs[0]}-{yrs[-1]}) (%)' if yrs[0] != yrs[-1] else qtext[qid][:120] + ('' if resp.lower() == 'yes' else f' - {resp}')[:60] + f' ({yrs[0]}) (%)'
        direction = HB if topic in HB_TOPICS else N if topic in NEUTRAL_TOPICS else LB
        if topic in ('Fruit Consumption', 'Vegetable Consumption'): direction = LB
        meta.setdefault(iid, {'label': lab, 'topic': topic, 'questionid': qid, 'response': resp, 'direction': direction, 'years': yrs, 'question': x['question']})
        rg, rl = RACE[x['break_out']]
        y = int(x['year'])
        key = (iid, y, rg)
        if key in seen: raise SystemExit(f'duplicate key {key}: join key is not unique')
        seen.add(key)
        v, n = x.get('data_value'), x.get('sample_size')
        n = int(float(n)) if n not in (None, '') else None
        row = {'indicator_id': iid, 'indicator': lab, 'domain': 'health', 'geography_id': '31', 'geography_level': 'state', 'geography_name': 'Nebraska',
               'race_group': rg, 'raceth_label': rl}
        if v in (None, '') or n is None or n < 100:
            row.update({'value': None, 'unit': 'percent', 'year': y, 'suppressed': True, 'suppression_reason': 'api_no_estimate' if v in (None, '') else 'low_n'})
            if n is not None: row['denominator'] = n
        else:
            lo, hi = x.get('confidence_limit_low'), x.get('confidence_limit_high')
            row.update({'value': round(float(v), 2), 'unit': 'percent', 'year': y})
            if lo not in (None, '') and hi not in (None, ''):
                moe = round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 2); row['moe'] = moe
                if float(v) > 0 and (moe / 1.645) / float(v) > 0.4: row['low_reliability'] = True
            row['denominator'] = n; row['suppressed'] = False
        row['source'] = f'BRFSS-{y}'
        rows.append(row)
    rows.sort(key=lambda r: (r['indicator_id'], r['year'], r['race_group']))
    fn = f"geo_indicators_health_cdc_brfss_state_{min(r['year'] for r in rows)}_{max(r['year'] for r in rows)}.json"
    os.environ['ALLOW_OVERWRITE_OWN'] = '1'
    c.write_json(fn, rows)
    md = {i: {'label': m['label'], 'domain': 'health', 'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1, 'direction': m['direction'], 'comparableAcrossRaces': True,
              'definition': f"BRFSS question {m['questionid']} ({m['topic']}): {clean_q(m['question'])}; response '{m['response']}'. State of Nebraska, by race/ethnicity (non-Hispanic race groups + Hispanic), BRFSS crude prevalence. One id per BRFSS variable version: CDC renumbers the variable when the definition changes, so versions are separate ids and are never joined.",
              'source': 'CDC BRFSS Prevalence Data (data.cdc.gov dttw-5yxu)', 'vintage': f"{m['years'][0]}-{m['years'][-1]}"} for i, m in sorted(meta.items())}
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_cdc_brfss_indicator_metadata.json'), md, indent=1)
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_cdc_brfss.json'), {'domain': 'health_cdc_brfss', 'pulled_at': c.pulled_at(), 'source': 'https://data.cdc.gov/resource/dttw-5yxu.json (locationabbr=NE)', 'rows_pulled': len(data),
               'file': {fn: {'rows': len(rows), 'indicator_ids': len(meta), 'suppressed_rows': sum(1 for r in rows if r['suppressed'])}},
               'identity_key': 'indicator_id (= questionid + response), year, race_group', 'root_cause_F35': __doc__.split('\n\n')[0],
               'legacy_supersession': LEGACY, 'questions_not_published': skipped}, indent=1)
    print(fn, len(rows), 'ids', len(meta), 'suppressed', sum(1 for r in rows if r['suppressed']), 'skipped questions', len(skipped))


if __name__ == '__main__':
    main()
