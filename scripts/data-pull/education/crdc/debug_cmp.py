import sys,os,json,collections
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as C
from urban_fetch import get_all
UY={2012:2011,2014:2013,2016:2015,2018:2017,2021:2020,2022:2021}
RC={1:'white',2:'black',3:'hispanic',4:'asian',5:'aian',6:'nhpi',7:'multiracial'}
def run(mid,my,ep,field,filt=None,fam=None,race='white'):
    spec=next(s for s in C.SPECS if s['mid']==mid)
    recs,cols=load_year(my); fn=C.make_fn(spec,my,cols)
    mine={k:(fn(r) or {}).get(race) for k,r in recs.items()}
    rows=get_all(f'schools/crdc/{fam}/{ep.format(y=UY[my])}/?fips=31')
    u=collections.defaultdict(dict)
    for r in rows:
        if filt and not filt(r): continue
        if RC.get(r['race'])==race and r['sex'] in (1,2):
            v=r.get(field); u[r['ncessch']][r['sex']]=None if (v is None or float(v)<0) else float(v)
    uv={k:(m[1]+m[2] if m.get(1) is not None and m.get(2) is not None else None) for k,m in u.items()}
    cat=collections.Counter(); ex=[]
    for k in set(mine)|set(uv):
        a=mine.get(k); b=uv.get(k); a=a[0] if a else None
        if a is None and b is None: continue
        if a is None: cat['urban_only']+=1; ex.append((k,'urban_only',b))
        elif b is None: cat['mine_only']+=1; ex.append((k,'mine_only',a,recs[k].get('SCH_GRADE_G09'),recs[k].get('SCH_APENR_IND')))
        elif abs(a-b)>0.5: cat['value_differs']+=1; ex.append((k,'differs',a,b))
        else: cat['same']+=1
    print(mid,my,race,dict(cat)); print(ex[:6])
    return mine,uv,recs
if __name__=='__main__':
    run('ap_any',2018,'{y}/race/sex','enrl_AP',fam='ap-ib-enrollment')
    run('chronic_absent',2016,'{y}/race/sex','students_chronically_absent',lambda r:r.get('disability')==99 and r.get('lep')==99 and r.get('homeless') in (99,None),fam='chronic-absenteeism')
    run('restraint_physical',2022,'{y}/disability/race/sex','students_phys_restraint',lambda r:r.get('disability')==99 and r.get('lep')==99,fam='restraint-and-seclusion')
    run('satact_tested',2016,'{y}/race/sex','students_SAT_ACT',fam='sat-act-participation')
