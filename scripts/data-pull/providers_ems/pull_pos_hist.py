"""CMS Provider of Services (POS) file, every year-end version published on data.cms.gov 2011-2025 (catalog data.json lists one dataset per version; each has a data-api URL).
Keeps Nebraska rows (filter STATE_CD=NE) of the fields needed for facility counts by county (FIPS_CNTY_CD) and hospital beds. Writes SCRATCH/stage/pos_hist.json = {year: {version, url, rows}}.
Year mapping: the December (Q4) version of each year; 2025 uses the 2025-10-01 (Q4 2025) version; 2024 uses 2024-12-02."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c

YEAR_VERSION = {2011: '2011-12-31', 2012: '2012-12-31', 2013: '2013-12-31', 2014: '2014-12-31', 2015: '2015-12-31', 2016: '2016-12-31', 2017: '2017-12-31', 2018: '2018-12-31',
                2019: '2019-12-31', 2020: '2020-12-30', 2021: '2021-12-31', 2022: '2022-12-31', 2023: '2023-12-31', 2024: '2024-12-02', 2025: '2025-10-01'}
KEEP = ['PRVDR_NUM', 'FAC_NAME', 'PRVDR_CTGRY_CD', 'PRVDR_CTGRY_SBTYP_CD', 'PGM_TRMNTN_CD', 'BED_CNT', 'CRTFD_BED_CNT', 'FIPS_CNTY_CD', 'FIPS_STATE_CD', 'ST_ADR', 'CITY_NAME', 'ZIP_CD', 'STATE_CD', 'TRMNTN_EXPRTN_DT', 'CRTFCTN_DT', 'GNRL_CNTL_TYPE_CD']


def main():
    V = json.load(open(os.path.join(c.STAGE, 'cms_versions.json'), encoding='utf-8'))
    api = {o['version']: o['url'] for o in V if o['ds'].startswith('Provider') and o['fmt'] == 'API'}
    out = {}
    for y, ver in YEAR_VERSION.items():
        rows, off = [], 0
        while True:
            d = c.http_json(api[ver] + f'?size=5000&offset={off}&filter[STATE_CD]=NE')
            rows += d
            if len(d) < 5000:
                break
            off += 5000
        out[y] = {'version': ver, 'url': api[ver], 'n_ne_rows': len(rows), 'rows': [{k: r.get(k) for k in KEEP} for r in rows]}
        print(y, ver, len(rows), flush=True)
    # iQIES POS file (home health agencies type 3, hospices type 12, ambulatory surgery centers type 11) continues the home health and hospice series from 2023
    cat = json.loads(c.http_bytes('https://data.cms.gov/data.json'))['dataset']
    import re
    iq = {}
    for x in cat:
        m = re.match(r'Provider of Services File - Internet Quality Improvement and Evaluation System : (\d{4}-\d{2}-\d{2})$', x['title'])
        if m:
            for dd in x['distribution']:
                if dd.get('format') == 'API':
                    iq.setdefault(m.group(1), []).append(dd['accessURL'])
    IQ_VERSION = {2023: '2023-12-31', 2024: '2024-12-02', 2025: '2025-10-01'}
    for y, ver in IQ_VERSION.items():
        rows, off = [], 0
        while True:
            d = c.http_json(iq[ver][0] + f'?size=5000&offset={off}&filter[state_cd]=NE')
            rows += d
            if len(d) < 5000:
                break
            off += 5000
        out[y]['iqies'] = {'version': ver, 'url': iq[ver][0], 'n_ne_rows': len(rows), 'rows': [{k: r.get(k) for k in ('prvdr_num', 'fac_name', 'prvdr_type_id', 'prvdr_sbtyp_id', 'pgm_trmntn_cd', 'fips_cnty_cd', 'city_name', 'zip_cd', 'state_cd')} for r in rows]}
        print('iqies', y, ver, len(rows), flush=True)
    c.dump_json(os.path.join(c.STAGE, 'pos_hist.json'), out)


if __name__ == '__main__':
    main()
