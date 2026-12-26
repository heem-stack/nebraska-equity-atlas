"""Extract the Nebraska rows of every sheet of the IDEA 618 static-table workbooks (Part B and Part C, all years) into
C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/idea/static_ne.json for verify_idea.py (independent cross-check:
a different published form of the same collection). Slow (openpyxl); run once.
Run: python -I scripts/data-pull/disability/idea/static_ne_cache.py
"""
import glob, json, os, re, sys
import openpyxl
VER = r'C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/idea'
out = {}
ONLY = re.compile(r'(DISABCAT_[A-Z]{2}_N|EDENVIRONMENT_[A-Z]{2}_N|_RE_N|CHILDCOUNT|SETTING|POPULATION|AGE3TO21)', re.I)
for f in sorted(glob.glob(VER + '/static/*.xlsx')):
    base = os.path.basename(f)
    key = base.split('_')[0] + '_' + base.split('_')[1]
    try:
        wb = openpyxl.load_workbook(f, data_only=True, read_only=False)
    except Exception as e:
        print('FAIL', base, e); continue
    for ws in wb.worksheets:
        if not ONLY.search(ws.title) and not ws.title.startswith(('EC_', 'SA_', 'C_')):
            continue
        hdr, ne = None, None
        for row in ws.iter_rows(values_only=True):
            vals = ['' if c is None else str(c).strip() for c in row]
            if vals and vals[0] == 'State' and hdr is None:
                hdr = vals
            elif vals and re.sub(r'[^a-z]', '', vals[0].lower()) == 'nebraska' and hdr:
                ne = vals
                break
        if hdr and ne:
            out.setdefault(key, {})[ws.title] = {'header': hdr, 'ne': ne, 'file': base}
    print(base, flush=True)
json.dump(out, open(VER + '/static_ne.json', 'w'), indent=0)
print('done', {k: len(v) for k, v in out.items()})
