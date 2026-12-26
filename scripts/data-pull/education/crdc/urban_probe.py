import json, sys
sys.path.insert(0,'.')
from urban_fetch import get
EPS = ['enrollment/{y}/race/sex','ap-ib-enrollment/{y}/race/sex','algebra1/{y}/race/sex','math-and-science/{y}/race/sex','sat-act-participation/{y}/race/sex','dual-enrollment/{y}/race/sex',
 'chronic-absenteeism/{y}/race/sex','restraint-and-seclusion/{y}/disability/race/sex','restraint-and-seclusion/{y}/instances','harassment-or-bullying/{y}/race/sex','harassment-or-bullying/{y}/allegations',
 'suspensions-days/{y}/race/sex','discipline-instances/{y}','teachers-staff/{y}','offenses/{y}','school-finance/{y}','internet-access/{y}','covid-indicators/{y}','offerings/{y}','credit-recovery/{y}','ap-exams/{y}/race/sex']
out={}
for e in EPS:
    for y in (2017,2021,2020):
        try:
            j=get(f'schools/crdc/{e.format(y=y)}/?fips=31&per_page=2')
        except Exception as ex:
            out[f'{e}|{y}']=str(ex)[:80]; continue
        r=(j.get('results') or [None])[0]
        out[f'{e}|{y}']={'count':j.get('count'),'status':j.get('status'),'row':r}
        if j.get('count'): break
json.dump(out,open('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/urban_probe.json','w'),indent=1)
print('done')
