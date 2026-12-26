"""Stream the College Scorecard bulk MERGED files (all annual vintages) and keep only Nebraska institutions (STABBR == NE).
Input: the open bulk zip https://ed-public-download.scorecard.network/downloads/College_Scorecard_Raw_Data_<date>.zip (cached).
Output: scripts/data-pull/.cache/education/highered/scorecard_ne/MERGED<yy>_<yy>_NE.csv (+ Field-of-Study NE)."""
import csv, io, os, re, sys, zipfile
csv.field_size_limit(10**9)
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.abspath(os.path.join(HERE,'..','..','..','..'))
C=os.path.join(ROOT,'scripts','data-pull','.cache','education','highered')
OUT=os.path.join(C,'scorecard_ne'); os.makedirs(OUT,exist_ok=True)
def run(zpath, only=None):
    z=zipfile.ZipFile(zpath)
    for info in z.infolist():
        n=info.filename
        if n.startswith('__MACOSX') or not n.endswith('.csv'): continue
        base=os.path.basename(n)
        if not base.startswith('MERGED'): continue   # field-of-study files carry no STABBR column: filtered by NE UNITID in fos_extract_ne.py
        m=re.match(r'MERGED(\d{4})_(\d\d)_PP\.csv',base)
        if m and int(m.group(1))<2009: continue
        dest=os.path.join(OUT,base.replace('.csv','_NE.csv'))
        if os.path.exists(dest): print('skip',base); continue
        n_in=n_out=0
        with z.open(info) as fh:
            rd=csv.reader(io.TextIOWrapper(fh,encoding='utf-8',errors='replace',newline=''))
            hdr=next(rd)
            st=hdr.index('STABBR') if 'STABBR' in hdr else None
            with open(dest+'.tmp','w',encoding='utf-8',newline='') as o:
                w=csv.writer(o); w.writerow(hdr)
                for row in rd:
                    n_in+=1
                    if st is not None:
                        if row[st]=='NE': w.writerow(row); n_out+=1
                    else:
                        w.writerow(row); n_out+=1
        os.replace(dest+'.tmp',dest); print(base,'rows',n_in,'NE',n_out,'cols',len(hdr),flush=True)
if __name__=='__main__':
    run(os.path.join(C,'scorecard','College_Scorecard_Raw_Data_11022026.zip'))
