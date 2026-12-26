import sys, json
sys.path.insert(0, '.')
from common import *
ck = key('CENSUS_API_KEY')
def t(label, url):
    try:
        d = http_json(url)
        print('OK ', label, len(d), d[0][:6] if d else '', d[1][:6] if len(d)>1 else '')
    except Exception as e:
        print('ERR', label, redact(e))
# CBP county, zip
for y in (2012, 2017, 2022, 2023):
    t(f'cbp {y} county', f'{BASE}/{y}/cbp?get=NAME,ESTAB,EMP,PAYANN&for=county:*&in=state:31&NAICS2017=621111&key={ck}' if y>=2017 else f'{BASE}/{y}/cbp?get=NAME,ESTAB,EMP,PAYANN&for=county:*&in=state:31&NAICS2007=621111&key={ck}')
for y in (2018, 2019, 2021, 2022):
    t(f'cbp {y} zip', f'{BASE}/{y}/cbp?get=NAME,ESTAB,EMP&for=zip%20code:68508&NAICS2017=621&key={ck}')
t('zbp 2018', f'{BASE}/2018/zbp?get=NAME,ESTAB,EMP&for=zipcode:68508&NAICS2012=621&key={ck}')
# ABS
t('abs 2022 state race naics62', f'{BASE}/2022/abscs?get=NAME,NAICS2022,NAICS2022_LABEL,RACE_GROUP,RACE_GROUP_LABEL,FIRMPDEMP,EMP,RCPPDEMP&for=state:31&NAICS2022=62&key={ck}')
t('abs 2022 county naics62', f'{BASE}/2022/abscs?get=NAME,RACE_GROUP_LABEL,FIRMPDEMP&for=county:*&in=state:31&NAICS2022=62&key={ck}')
# NES-D
t('nesd 2021 county', f'{BASE}/2021/nonemp?get=NAME,NESTAB,NRCPTOT&for=county:*&in=state:31&NAICS2017=62&key={ck}')
t('nesd demographics', f'{BASE}/2021/nesd?get=NAME,NAICS2017_LABEL,RACE_GROUP_LABEL,NESTAB&for=state:31&NAICS2017=62&key={ck}')
# ACS occupation by race iterations
for g in ('B24010','C24010','B24010B','C24010B','C24010H','B24010A'):
    try:
        v = variables(2023, g); print('OK ', g, len(v), list(v.items())[:2])
    except Exception as e:
        print('ERR', g, redact(e))
