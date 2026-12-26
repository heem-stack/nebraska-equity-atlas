import os
sys_path_dir = os.path.dirname(os.path.abspath(__file__))
import sys, time
sys.path.insert(0, sys_path_dir)
sys.argv=['x']
import verify_crdc as V
from urban_fetch import get_all
t0=time.time(); seen=set()
for my,uy in V.UY.items():
    for c in V.CHECKS:
        route=V.RS.format(e=c['family']+'/'+c['ep'].format(y=uy))
        if route in seen: continue
        seen.add(route)
        try:
            rows=V.urows(c,uy); print(my,c['family'],c['ep'],'rows',None if rows is None else len(rows),round(time.time()-t0),flush=True)
        except Exception as e: print('ERR',route,e,flush=True)
    try:
        r=get_all(V.RS.format(e='enrollment/'+f'{uy}/race/sex')); print(my,'enrollment',len(r),flush=True)
    except Exception as e: print('ERR enr',uy,e,flush=True)
