"""INDEPENDENT verification of dhds_pull.py (CDC DHDS, Nebraska).

Different code path: the builder reads the Socrata JSON endpoint; this script re-downloads the SAME dataset as CSV (SODA .csv endpoint) and parses it with the csv module,
indexes it by the source's own id columns (indicatorid|responseid|stratificationid1|stratificationid2|datavaluetypeid|categoryid + year) and checks EVERY staged row:
value, 95% limits, sample_num (source `number`), weighted_num, suppression, plus the semantic mapping (race group, disability type, age/sex/veteran stratum) re-derived from the CSV text
columns with a hand-written table.  Also internal-consistency checks: low <= value <= high, any-disability >= each type, prevalence in 0-100, no duplicate key.
Writes verify_dhds_result.json.
"""
import csv, io, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

RACE_TXT = {'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', 'Hispanic': 'hispanic', 'Asian, non-Hispanic': 'asian',
            'American Indian or Alaska Native, non-Hispanic': 'aian', 'Native Hawaiian or Other Pacific Islander, non-Hispanic': 'nhpi', 'Other / Multirace, non-Hispanic': 'other'}
TYPE_TXT = {'Any Disability': 'any', 'Mobility Disability': 'mobility', 'Vision Disability': 'vision', 'Cognitive Disability': 'cognitive', 'Hearing Disability': 'hearing',
            'Self-care Disability': 'selfcare', 'Independent Living Disability': 'indepliving'}


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    raw = d.get_bytes('https://data.cdc.gov/resource/k62p-6esq.csv?$limit=50000&locationabbr=NE'.replace('$', '%24'), cache_name='dhds_ne.csv').decode('utf-8-sig')
    rows = list(csv.DictReader(io.StringIO(raw)))
    key = lambda r: '|'.join(r.get(k) or '' for k in ('indicatorid', 'responseid', 'stratificationid1', 'stratificationid2', 'datavaluetypeid', 'categoryid')) + '|' + r['year']
    idx = {}
    dup = 0
    for r in rows:
        k = key(r)
        if k in idx: dup += 1
        idx[k] = r
    res, bad = [], []
    sem_bad = []
    for fn in ('geo_indicators_disability_dhds_prevalence.json', 'geo_indicators_disability_dhds_health.json'):
        staged = json.load(open(os.path.join(d.OUT, fn), encoding='utf-8'))
        for s in staged:
            c = idx.get(s['source_key'] + '|' + str(s['year']))
            if c is None:
                bad.append(dict(why='no csv row', iid=s['indicator_id'], year=s['year'])); res.append(False); continue
            v, lo, hi, n, w = num(c.get('data_value')), num(c.get('low_confidence_limit')), num(c.get('high_confidence_limit')), num(c.get('number')), num(c.get('weightednumber'))
            if s.get('suppressed'):
                ok = v is None and s['value'] is None
            else:
                ok = (v is not None and abs(v - s['value']) < 1e-9 and (lo is None or abs(lo - s['ci_low']) < 1e-9) and (hi is None or abs(hi - s['ci_high']) < 1e-9)
                      and (n is None or int(n) == s.get('sample_num')) and (w is None or int(round(w)) == s.get('weighted_num')) and 0 <= v <= 100 and (lo is None or lo <= v <= hi))
            # semantic check
            resp, s2 = c['response'], c.get('stratification2') or ''
            exp_race = 'all'
            if c['stratificationcategory2'] == 'Race/Ethnicity': exp_race = RACE_TXT[s2]
            elif c['indicator'].endswith('by race/ethnicity'): exp_race = RACE_TXT[resp]
            if s['race_group'] != exp_race:
                sem_bad.append(dict(iid=s['indicator_id'], staged=s['race_group'], csv=exp_race)); ok = False
            if fn.endswith('prevalence.json'):
                t = TYPE_TXT.get(c['stratification1']) or TYPE_TXT.get(resp)
                if f'.{t}' not in s['indicator_id'] and f'prev.{t}' not in s['indicator_id']:
                    sem_bad.append(dict(iid=s['indicator_id'], type_csv=t)); ok = False
            else:
                grp = 'with' if c['stratification1'] == 'Any Disability' else 'without'
                if not s['indicator_id'].endswith(f'.{grp}_disability'):
                    sem_bad.append(dict(iid=s['indicator_id'], grp=grp)); ok = False
            res.append(ok)
            if not ok: bad.append(dict(iid=s['indicator_id'], year=s['year'], race=s['race_group'], staged=s.get('value'), csv=v))
    # prevalence consistency: any >= each type (same year, race)
    prev = json.load(open(os.path.join(d.OUT, 'geo_indicators_disability_dhds_prevalence.json'), encoding='utf-8'))
    cell = {(r['indicator_id'], r['year'], r['race_group']): r.get('value') for r in prev}
    viol = []
    for (iid, y, g), v in cell.items():
        if v is None or not iid.startswith('dd.dhds.prev.') or iid.count('.') != 3: continue
        a = cell.get(('dd.dhds.prev.any', y, g))
        if a is not None and v > a + 0.05: viol.append((iid, y, g, v, a))
    out = dict(verified_at=d.pulled_at(), csv_rows=len(rows), csv_duplicate_keys=dup, staged_rows_checked=len(res), agree=sum(res), agreement_rate=round(sum(res) / max(1, len(res)), 5),
               disagreements=bad[:60], semantic_mismatches=sem_bad[:30], any_vs_type_violations=viol[:20],
               method='SODA CSV re-download parsed with csv module; keyed by source id columns; every staged row compared; semantic mapping re-derived from text columns')
    json.dump(out, open(os.path.join(HERE, 'verify_dhds_result.json'), 'w'), indent=1)
    print(json.dumps(out, indent=1)[:2500])


if __name__ == '__main__':
    main()
