"""CDC PRAMStat (Pregnancy Risk Assessment Monitoring System) Nebraska state estimates, survey years 2010 and 2011, by maternal race/ethnicity.

Source: data.cdc.gov `xvu4-xjdb` (PRAMStat data for 2010) and `ese6-rqpq` (2011): public domain U.S. Government data; Nebraska participated both years.
PRAMStat on data.cdc.gov stops at 2011; later PRAMS state data are not published through an API (CDC's PRAMStat dashboard and Nebraska DHHS reports only).
PRAMS is a mail/phone survey of mothers a few months after a live birth, sampled from birth certificates: values are WEIGHTED percentages with 95% confidence
limits, not vital-records counts. `numerator`/`denominator` carry the UNWEIGHTED respondent counts (response cell / all responses in the group), so the
reliability standard (effective sample size) can use them; they are not the inputs of `value`.

Race basis of PRAMStat: 'White, non-Hispanic', 'Black, non-Hispanic', 'Hispanic' (any race), 'Other non-Hispanic' (all other non-Hispanic races combined;
stored as race_group 'other' (label Other; the row field race_basis says 'Other non-Hispanic'): not the ACS 'some other race alone' group).
Output: public/data/geo_indicators_vital_births_prams_state_2010_2011.json
"""
import collections
import json
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

DATASETS = {2010: 'xvu4-xjdb', 2011: 'ese6-rqpq'}
RACE = {'White, non-Hispanic': ('white', 'White'), 'Black, non-Hispanic': ('black', 'Black'), 'Hispanic': ('hispanic', 'Latino'),
        'Other non-Hispanic': ('other', 'Other')}
# (question substring, response, id, label, direction)
TARGETS = [
    ('Indicator of Late (After First Trimester) or No Entry Into Prenatal Care', 'YES', 'late_or_no_prenatal_care_pct', 'Mothers who began prenatal care after the first trimester or not at all (PRAMS, %)', 'lower_better'),
    ('Indicator of no prenatal care', 'YES', 'no_prenatal_care_pct', 'Mothers who received no prenatal care (PRAMS, %)', 'lower_better'),
    ('Adequacy of Prenatal Care (Kessner index)', 'INADEQUATE PNC', 'inadequate_prenatal_care_pct', 'Mothers with inadequate prenatal care by the Kessner index (PRAMS, %)', 'lower_better'),
    ('Adequacy of Prenatal Care (Kessner index)', 'ADEQUATE PNC', 'adequate_prenatal_care_pct', 'Mothers with adequate prenatal care by the Kessner index (PRAMS, %)', 'higher_better'),
    ("classified as low birth weight (LBW)", 'LBW (<=2500g)', 'lbw_pct', 'Infants born low birth weight, 2,500 g or less (PRAMS survey estimate, %)', 'lower_better'),
    ('Did you ever breastfeed or pump breast milk', 'YES', 'ever_breastfed_pct', 'Mothers who ever breastfed or pumped breast milk (PRAMS, %)', 'higher_better'),
    ('still breastfeeding 4 weeks after delivery', 'YES', 'breastfeeding_4_weeks_pct', 'Mothers still breastfeeding 4 weeks after delivery (PRAMS, %)', 'higher_better'),
]


def f(v):
    try:
        return None if v in (None, '') else float(v)
    except ValueError:
        return None


def main():
    out, ledger = [], []
    for yr, ds in DATASETS.items():
        url = 'https://data.cdc.gov/resource/' + ds + '.json?' + urllib.parse.urlencode(
            {'$where': "locationabbr='NE' and break_out_category in ('Maternal Race/Ethnicity','None')", '$limit': '10000'})
        rows = c.http_json(url)
        assert all(str(x['year']) == str(yr) for x in rows), 'dataset year mismatch'
        for sub, resp, ind, label, direction in TARGETS:
            hit = [x for x in rows if sub.lower() in x['question'].lower()]
            qs = {x['question'] for x in hit}
            if len(qs) != 1:
                raise SystemExit(f'STOP: {len(qs)} distinct questions match {sub!r} in {yr}: {sorted(qs)[:3]}')
            groups = collections.defaultdict(dict)
            for x in hit:
                if x.get('break_out_category') == 'None' or x.get('break_out') in RACE:
                    key = 'all' if x['break_out_category'] == 'None' else x['break_out']
                    groups[key][x.get('response')] = x
            for key, resp_map in groups.items():
                x = resp_map.get(resp)
                if x is None or f(x.get('data_value')) is None:
                    ledger.append({'year': yr, 'indicator': ind, 'group': key, 'status': 'no value'})
                    continue
                n_resp = sum(f(r.get('sample_size')) or 0 for k, r in resp_map.items() if k is not None)
                slug, lab = ('all', 'All') if key == 'all' else RACE[key]
                lo, hi = f(x.get('low_confidence_limit')), f(x.get('high_confidence_limit'))
                row = {'indicator_id': 'nea_births_prams_' + ind, 'indicator': label, 'domain': 'health', 'geography_id': '31', 'geography_level': 'state',
                       'geography_name': 'Nebraska', 'race_group': slug, 'raceth_label': lab, 'value': f(x['data_value']), 'unit': 'percent', 'year': yr,
                       'moe': None if lo is None or hi is None else round((hi - lo) / 2, 3), 'ci_low': lo, 'ci_high': hi,
                       'numerator': int(f(x.get('sample_size')) or 0), 'denominator': int(n_resp) or None, 'suppressed': False,
                       'source': f'CDC PRAMStat {yr} (data.cdc.gov {ds}), Nebraska PRAMS', 'estimate_type': 'survey',
                       'counts_are_unweighted_respondents': True}
                if lo is not None and hi is not None:
                    row['moe_level'] = 0.95
                if key != 'all':
                    row['race_basis'] = key
                out.append(row)
                ledger.append({'year': yr, 'indicator': ind, 'group': key, 'status': 'loaded', 'n': row['denominator']})
    path = os.path.join(c.OUT, 'geo_indicators_vital_births_prams_state_2010_2011.json')
    c.atomic_write_text(path, json.dumps(out, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, 'prams_summary.json'), {'pulled_at': c.pulled_at(), 'rows': len(out), 'ledger': ledger})
    print('wrote', path, len(out), collections.Counter(x['status'] for x in ledger))


if __name__ == '__main__':
    main()
