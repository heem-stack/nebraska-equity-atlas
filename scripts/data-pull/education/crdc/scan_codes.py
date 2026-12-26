"""Tally non-numeric text and reserve codes in the cached Nebraska CRDC intermediates, per year (evidence for the disclosure-avoidance statement)."""
import json,glob,collections,os,sys,re
SC='C:/Users/meeha/gate-scratch/source-cache/crdc'
out={}
for y in (2012,2014,2016,2018,2021,2022,2024):
    txt=collections.Counter(); neg=collections.Counter(); n=0; files_with_le2=collections.Counter()
    for p in glob.glob(f'{SC}/{y}/ne/*.json'):
        d=json.load(open(p)); c=d['cols']
        for r in d['rows']:
            for col,v in zip(c,r):
                if re.match(r'^(LEA_|LEAID|SCHID|SCH_NAME|COMBOKEY|NCES|SCHOOL|JJ|State|Combokey)',col) or v=='' : continue
                try: x=float(v); n+=1
                except ValueError:
                    if v in ('Yes','No','n/a') or not re.search(r'[<>]|^\d',v): continue
                    txt[v]+=1; files_with_le2[os.path.basename(p)[-50:]]+=1; continue
                if x<0 and x==int(x): neg[int(x)]+=1
    out[y]={'numeric_cells':n,'text_censored':dict(txt.most_common(8)),'neg':dict(sorted(neg.items())),'files_with_text':len(files_with_le2)}
    print(y,out[y],flush=True)
json.dump(out,open('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/code_scan.json','w'),indent=1)
