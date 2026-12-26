import json,re,glob,os,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[4]; NE=ROOT/'scripts/data-pull/.cache/education/crdc/ne'
RX=re.compile(r'^(.*)_(HI|AM|AS|HP|BL|WH|TR)_(M|F|X)$')
y=sys.argv[1]; out=[]
for p in sorted(glob.glob(str(NE/y/'*.json'))):
    d=json.load(open(p)); cols=d['cols']; fam={}; other=[]
    for c in cols:
        m=RX.match(c)
        if m: fam.setdefault(m.group(1),set()).add(m.group(2)+m.group(3))
        else: other.append(c)
    out.append(f'## {os.path.basename(p)} rows={len(d["rows"])}')
    out.append('  fam: '+', '.join(f'{k}[{len(v)}]' for k,v in fam.items()))
    out.append('  other: '+', '.join(c for c in other if c not in ('LEA_STATE','LEA_STATE_NAME','LEAID','LEA_NAME','SCHID','SCH_NAME','COMBOKEY','JJ') and not c.startswith('TOT_') and not re.search(r'_(EL|IDEA|504)_(M|F|X)$',c)))
(Path(os.environ.get('TEMP','.'))/f'inv_{y}.txt').write_text('\n'.join(out),encoding='utf8')
print('\n'.join(out)[:100000])
