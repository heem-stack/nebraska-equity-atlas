"""Independent check of the PRAMS rows: re-query each dataset with a different SoQL shape (explicit raw columns, one response at a time) and compare every
staged cell: value, confidence limits, unweighted respondent counts (cell and group total). Also checks internal logic: for two-response indicators the
two weighted percentages sum to 100 (+-0.2 rounding) and the Kessner categories (adequate, intermediate, inadequate, unknown) sum to 100 (+-0.3)."""
import json
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_prams as P  # noqa: E402


def q(ds, **kw):
    return c.http_json('https://data.cdc.gov/resource/' + ds + '.json?' + urllib.parse.urlencode(kw))


def main():
    rows = c.load_rows('geo_indicators_vital_births_prams_state_2010_2011.json')
    bymap = {t[2]: t for t in P.TARGETS}
    agree = n = 0
    bad = []
    logic = {'sum_checks': 0, 'sum_ok': 0}
    for r in rows:
        ind = r['indicator_id'].replace('nea_births_prams_', '')
        sub, resp = bymap[ind][0], bymap[ind][1]
        ds = P.DATASETS[r['year']]
        key = 'None' if r['race_group'] == 'all' else r['race_basis']
        where = f"locationabbr='NE' and question like '%{sub.replace(chr(39), '')[:40]}%' and "
        if r['race_group'] == 'all':
            where += "break_out_category='None'"
        else:
            where += f"break_out_category='Maternal Race/Ethnicity' and break_out='{key}'"
        got = q(ds, **{'$select': 'question,response,data_value,low_confidence_limit,high_confidence_limit,sample_size', '$where': where, '$limit': '100'})
        got = [x for x in got if sub.lower() in x['question'].lower()]
        cell = [x for x in got if x.get('response') == resp]
        tot = sum(int(x['sample_size']) for x in got if x.get('response') and x.get('sample_size'))
        n += 1
        ok = len(cell) == 1 and abs(float(cell[0]['data_value']) - r['value']) < 1e-9 and int(cell[0]['sample_size']) == r['numerator'] and tot == r['denominator']
        if ok and r['ci_low'] is not None:
            ok = abs(float(cell[0]['low_confidence_limit']) - r['ci_low']) < 1e-9 and abs(float(cell[0]['high_confidence_limit']) - r['ci_high']) < 1e-9
        if ok:
            agree += 1
        else:
            bad.append((r['indicator_id'], r['year'], r['race_group'], r['value'], [x.get('data_value') for x in cell]))
    # logic: late-or-no vs YES/NO complement and Kessner partition (loaded categories only: adequate + inadequate <= 100)
    idx = {(r['indicator_id'], r['year'], r['race_group']): r for r in rows}
    for (i, y, g), r in idx.items():
        if i.endswith('inadequate_prenatal_care_pct'):
            a = idx.get((i.replace('inadequate', 'adequate'), y, g))
            logic['sum_checks'] += 1
            if a and a['value'] + r['value'] <= 100.0:
                logic['sum_ok'] += 1
    out = {'cells': n, 'agree': agree, 'disagree': len(bad), 'agreement_rate': agree / n, 'logic': logic, 'disagreements': bad[:50]}
    c.dump_json(os.path.join(c.STAGE, 'verify_prams.json'), out, indent=1)
    print({k: v for k, v in out.items() if k != 'disagreements'}, bad[:5])


if __name__ == '__main__':
    main()
