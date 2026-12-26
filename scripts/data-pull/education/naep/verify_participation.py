"""Independent check of the participation/exclusion rows: re-parse the cached NCES TDW HTML with an HTML parser (not the regex used by build) and compare."""
import json, os, re, html.parser
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
rows = json.load(open(os.path.join(REPO, 'public', 'data', 'geo_indicators_education_naep_participation_state_2013_2024.json'), encoding='utf8'))
class P(html.parser.HTMLParser):
    def __init__(s): super().__init__(); s.rows=[]; s.cur=None; s.cell=None
    def handle_starttag(s,t,a):
        if t=='tr': s.cur=[]
        if t in('th','td') and s.cur is not None: s.cell=''
    def handle_endtag(s,t):
        if t in('th','td') and s.cell is not None and s.cur is not None: s.cur.append(s.cell.strip()); s.cell=None
        if t=='tr' and s.cur is not None: s.rows.append(s.cur); s.cur=None
    def handle_data(s,d):
        if s.cell is not None: s.cell+=d
ok=bad=0; out=[]
for r in rows:
    m=re.match(r'nea_edu_naep_(math|reading)_g(4|8)_(response_rate|excl_swd|excl_ell)$', r['indicator_id']); subj={'math':'mathematics','reading':'reading'}[m.group(1)]; g=int(m.group(2)); st=m.group(3)
    p=P(); p.feed(open(f'C:/Users/meeha/gate-scratch/source-cache/naep_tdw/{subj}_{r["year"]}.html',encoding='utf8',errors='replace').read())
    ne=[x for x in p.rows if x and x[0]=='Nebraska'][0]; vals=[float(v) for v in ne[1:7]]
    exp=vals[({'response_rate':0,'excl_swd':1,'excl_ell':2}[st])+(0 if g==4 else 3)]
    if abs(exp-r['value'])<1e-9: ok+=1
    else: bad+=1; out.append((r['indicator_id'],r['year'],r['value'],exp))
print({'rows':len(rows),'agree':ok,'disagree':bad}, out[:5])
