"""CDC BRFSS Prevalence Data (2010 and prior), data.cdc.gov y4ft-s73h -> Nebraska 2010 cancer-screening rows by race (state level), extending the
2011-onward series (loader pull_brfss.py, dataset dttw-5yxu) back to the 2010 floor of the user's 2010 directive.

Only data year 2010 is staged (the floor; the source reaches back to 1995). Same BRFSS question ids as the existing series, so 2010 becomes one more
year chip of the SAME indicator where the question is the same variable (_RFMAM2Y, _MAM502Y, _RFPAP32, _RFSIGM2) and a new id where it is not in the
2011+ dataset (_RFPSA2Y PSA 40+, _RFBLDS2 blood stool test 50+).  Race groups in the 2010 file: White NH, Black NH, Hispanic, Multiracial NH, Other NH
(no Asian / AI/AN / NHPI split before 2011).  CORRECTION carried here: BRFSS publishes sample_size PER RESPONSE, so n = Yes + No responses of the same
race group and year; numerator = the Yes count.  Suppressed (value null, low_n) when total n < 100, the rule used by the existing loader.
Output: public/data/geo_indicators_cancer_brfss_2010.json + manifests/cancer_brfss_2010.json + cancer_brfss_2010_indicator_metadata.json.
"""
import collections, json, os, re, sys
HSI = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'health_social_infra')
sys.path.insert(0, HSI)
import urllib.parse
import _common as c

RACE = {'Overall': ('all', 'All'), 'White, non-Hispanic': ('white', 'White'), 'Black, non-Hispanic': ('black', 'Black'), 'Hispanic': ('hispanic', 'Latino'),
        'Multiracial, non-Hispanic': ('multiracial', 'Mixed/other'), 'Other, non-Hispanic': ('other', 'Other')}
Q = {'_RFMAM2Y': 'Women aged 40+ who have had a mammogram within the past two years', '_MAM502Y': 'Women aged 50+ who have had a mammogram within the past two years',
     '_RFPAP32': 'Women aged 18+ who have had a pap test within the past three years', '_RFSIGM2': 'Adults aged 50+ who have ever had a sigmoidoscopy or colonoscopy',
     '_RFPSA2Y': 'Men aged 40+ who have had a PSA test within the past two years', '_RFBLDS2': 'Adults aged 50+ who have had a blood stool test within the past two years'}
EXISTING_RANGE = {'_RFMAM2Y': '2010-2016', '_MAM502Y': '2010-2014', '_RFPAP32': '2010-2014', '_RFSIGM2': '2010-2014', '_RFPSA2Y': '2010', '_RFBLDS2': '2010'}


def main():
    q = urllib.parse.urlencode({'$where': "locationabbr='NE' AND year='2010' AND break_out_category in ('Overall','Race/Ethnicity') AND questionid in ('" + "','".join(Q) + "')", '$limit': '5000', '$order': 'questionid,break_out,response'})
    data = c.http_json('https://data.cdc.gov/resource/y4ft-s73h.json?' + q)
    by = collections.defaultdict(dict)
    for x in data:
        if x['break_out'] in RACE:
            k = (x['questionid'], x['break_out'])
            if x['response'] in by[k]: raise SystemExit(f'duplicate {k} {x["response"]}')
            by[k][x['response']] = x
    rows, md = [], {}
    for (qid, bo), resp in sorted(by.items()):
        yes, no = resp.get('Yes'), resp.get('No')
        if yes is None or no is None: raise SystemExit(f'missing yes/no for {qid} {bo}')
        iid = 'brfss_q.' + re.sub(r'[^a-z0-9]+', '_', qid.lower()).strip('_')
        lab = f'{Q[qid]} ({EXISTING_RANGE[qid]}) (%)'
        rg, rl = RACE[bo]
        ny, nn = int(float(yes['sample_size'])), int(float(no['sample_size']))
        n = ny + nn
        row = {'indicator_id': iid, 'indicator': lab, 'domain': 'health', 'geography_id': '31', 'geography_level': 'state', 'geography_name': 'Nebraska',
               'race_group': rg, 'raceth_label': rl, 'unit': 'percent', 'year': 2010}
        v = yes.get('data_value')
        if v in (None, '') or n < 100:
            row.update({'value': None, 'suppressed': True, 'suppression_reason': 'api_no_estimate' if v in (None, '') else 'low_n', 'denominator': n})
        else:
            lo, hi = yes.get('confidence_limit_low'), yes.get('confidence_limit_high')
            row.update({'value': round(float(v), 2), 'suppressed': False, 'numerator': ny, 'denominator': n})
            if lo not in (None, '') and hi not in (None, ''):
                moe = round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 2)
                row.update({'moe': moe, 'ci_low': float(lo), 'ci_high': float(hi), 'moe_level': 0.95})
                if float(v) > 0 and (moe / 1.645) / float(v) > 0.4: row['low_reliability'] = True
        row['source'] = 'BRFSS-2010'
        rows.append(row)
        md[iid] = {'label': lab, 'domain': 'health', 'subTopic': 'cancer', 'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1, 'direction': 'higher_better', 'comparableAcrossRaces': True,
                   'definition': f"BRFSS variable {qid}: {Q[qid]}; response 'Yes'. State of Nebraska, by race/ethnicity (non-Hispanic race groups + Hispanic; before 2011 BRFSS does not split Asian, AI/AN, NHPI), crude prevalence, CDC BRFSS Prevalence Data (2010 and prior) for 2010 joined to the same variable in the 2011-onward dataset where it exists.",
                   'source': 'CDC BRFSS Prevalence Data (2010 and prior) data.cdc.gov y4ft-s73h', 'vintage': EXISTING_RANGE[qid], 'race_basis': 'nonhispanic_all', 'measureType': 'share'}
    fn = 'geo_indicators_cancer_brfss_2010.json'
    os.environ['ALLOW_OVERWRITE_OWN'] = '1'
    c.write_json(fn, rows)
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'cancer_brfss_2010_indicator_metadata.json'), md, indent=1)
    json.dump({'domain': 'cancer_brfss_2010', 'pulled_at': c.pulled_at(), 'source': 'https://data.cdc.gov/resource/y4ft-s73h.json (locationabbr=NE, year=2010)', 'rows_pulled': len(data),
               'file': {fn: {'rows': len(rows), 'indicator_ids': len(md), 'suppressed_rows': sum(1 for r in rows if r['suppressed'])}},
               'note': 'ids that already exist in geo_indicators_health_cdc_brfss_state_2011_2025.json (rfmam2y, mam502y, rfpap32, rfsigm2) gain the year 2010; their label vintage in metadata is the extended range (override of the 2011+ loader label)'},
              open(os.path.join(c.MANIFEST_DIR, 'cancer_brfss_2010.json'), 'w'), indent=1)
    print(fn, len(rows), 'ids', len(md), 'suppressed', sum(r['suppressed'] for r in rows))


if __name__ == '__main__':
    main()
