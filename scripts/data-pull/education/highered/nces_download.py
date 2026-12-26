"""Download NCES IPEDS Data Center complete data files (zipped CSV) for 2010..latest.
Polite: <= 2 req/s, retry with backoff on 429/5xx, raw zips cached (key-free public files) under
scripts/data-pull/.cache/education/highered/nces_zip.   Usage: python -I nces_download.py [families,comma]"""
import os, sys, time, urllib.request, urllib.error
HERE=os.path.dirname(os.path.abspath(__file__))
ROOT=os.path.abspath(os.path.join(HERE,'..','..','..','..'))
CACHE=r'C:\Users\meeha\gate-scratch\source-cache\ipeds'
os.makedirs(CACHE,exist_ok=True)
UA={'User-Agent':'nea-data-pull/1.0 (public research; NCES IPEDS complete data files)'}
BASE='https://nces.ed.gov/ipeds/datacenter/data/'
def names(y):
    yy=str(y)[2:]; pp=str(y-1)[2:]+yy
    return {'HD':f'HD{y}','EFA':f'EF{y}A','EFFY':f'EFFY{y}','C':f'C{y}_A','GR':f'GR{y}','GR200':f'GR200_{yy}','OM':f'OM{y}','ADM':f'ADM{y}',
            'ICAY':f'IC{y}_AY','IC':f'IC{y}','SFA':f'SFA{pp}','EFD':f'EF{y}D','SIS':f'S{y}_SIS','SAL':f'SAL{y}_IS','F1A':f'F{pp}_F1A','F2':f'F{pp}_F2','F3':f'F{pp}_F3',
            'EFB':f'EF{y}B','EFC':f'EF{y}C','AL':f'AL{y}',
            'SOC':f'S{y}_OC','SF':f'S{y}_F','SNH':f'S{y}_NH','DRVEF':f'DRVEF{y}','DRVGR':f'DRVGR{y}','DRVC':f'DRVC{y}','DRVOM':f'DRVOM{y}','DRVADM':f'DRVADM{y}','DRVHR':f'DRVHR{y}'}
def get(n):
    dest=os.path.join(CACHE,n+'.zip')
    if os.path.exists(dest) and os.path.getsize(dest)>0: return 'cached'
    for a in range(5):
        try:
            req=urllib.request.Request(BASE+n+'.zip',headers=UA)
            with urllib.request.urlopen(req,timeout=120) as r:
                data=r.read()
            open(dest+'.tmp','wb').write(data); os.replace(dest+'.tmp',dest); return 200   # atomic temp-then-rename
        except urllib.error.HTTPError as e:
            if e.code==404: open(os.path.join(CACHE,n+'.404'),'w').write('404'); return 404
            time.sleep(2*2**a)
        except Exception: time.sleep(2*2**a)
    return 'fail'
if __name__=='__main__':
    fams=sys.argv[1].split(',') if len(sys.argv)>1 else ['HD','EFA','EFFY','C','GR','GR200','OM','ADM','ICAY','IC','SFA','EFD','SIS','SAL','F1A','F2','F3']
    for y in range(2024,2008,-1):
        for f in fams:
            n=names(y)[f]
            if os.path.exists(os.path.join(CACHE,n+'.404')): continue
            r=get(n)
            print(n,r,flush=True)
            if r!='cached': time.sleep(0.5)
