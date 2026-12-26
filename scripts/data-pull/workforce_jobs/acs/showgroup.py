import sys; sys.path.insert(0,'.')
import common as C
yr=sys.argv[1]; ds=sys.argv[2]
for t in sys.argv[3:]:
    g=C.fetch(f"https://api.census.gov/data/{yr}/acs/{ds}/groups/{t}.json",{},"grp",use_key=False)
    print("==",t, "None" if not g else "")
    if not g: continue
    for k,v in g['variables'].items():
        if k.endswith('E') and not k.endswith('EA') and k[-4:-1].isdigit():
            print(k[:-1].split('_')[1], v['label'].replace('Estimate!!','').replace('!!',' > ')[:120])
