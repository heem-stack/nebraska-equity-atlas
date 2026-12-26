"""Census County Business Patterns (api.census.gov/data/<year>/cbp): establishments (ESTAB), employees (EMP + noise flag EMP_N), annual payroll
for health-care NAICS codes, Nebraska counties 2010-2023 and ZIP codes 2018-2023 (the API serves ZIP only one code at a time, 2018 onward;
ZIP-level employment and payroll are withheld by the Bureau, so ZIP rows carry establishments only).
CBP counts employer establishments; nonemployer businesses and self-employed solo practitioners without employees are NOT included.
Key read in-process only. Writes SCRATCH/stage/cbp.json = {'county': {year: {naics: {geo: [estab, emp, emp_flag, payroll]}}}, 'zip': {...}}."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c

NAICS = ['621', '6211', '6212', '6213', '6214', '6215', '6216', '621910', '622', '623', '6231', '446110']
# 621 ambulatory health care; 6211 offices of physicians; 6212 dentists; 6213 other health practitioners; 6214 outpatient care centers;
# 6215 medical and diagnostic laboratories; 6216 home health care; 621910 ambulance services; 622 hospitals; 623 nursing and residential care;
# 6231 nursing care facilities (skilled nursing); 446110 pharmacies and drug stores
YEARS_COUNTY = list(range(2010, 2024))
YEARS_ZIP = list(range(2018, 2024))


def var(y):
    return 'NAICS2007' if y <= 2011 else 'NAICS2012' if y <= 2016 else 'NAICS2017'


def main():
    ck = c.key('CENSUS_API_KEY')
    out = {'pulled_at': c.pulled_at(), 'county': {}, 'zip': {}, 'naics': NAICS}
    for y in YEARS_COUNTY:
        out['county'][y] = {}
        for n in NAICS:
            try:
                d = c.http_json(f'{c.BASE}/{y}/cbp?get=ESTAB,EMP,EMP_N,PAYANN&for=county:*&in=state:31&{var(y)}={n}&key={ck}')
            except c.SourceError as e:
                print('skip', y, n, e); continue
            h = d[0]
            tgt = out['county'][y][n] = {}
            for r in d[1:]:
                rec = dict(zip(h, r))
                tgt[rec['state'] + rec['county']] = [int(rec['ESTAB']), int(rec['EMP']), rec['EMP_N'], int(rec['PAYANN'])]
        print('county', y, sum(len(v) for v in out['county'][y].values()), flush=True)
    zcta = c.ne_zctas()
    for y in YEARS_ZIP:
        out['zip'][y] = {}
        for z in zcta:
            try:
                b = c.http_bytes(f'{c.BASE}/{y}/cbp?get=ESTAB,NAICS2017&for=zip%20code:{z}&NAICS2017=*&key={ck}')
                if not b.strip():
                    continue
                d = json.loads(b)
            except c.SourceError:
                continue
            h = d[0]
            for r in d[1:]:
                rec = dict(zip(h, r))
                if rec['NAICS2017'] in NAICS:
                    out['zip'][y].setdefault(rec['NAICS2017'], {})[z] = [int(rec['ESTAB'])]
        print('zip', y, sum(len(v) for v in out['zip'][y].values()), flush=True)
        c.dump_json(os.path.join(c.STAGE, 'cbp.json'), out)
    c.dump_json(os.path.join(c.STAGE, 'cbp.json'), out)


if __name__ == '__main__':
    main()
