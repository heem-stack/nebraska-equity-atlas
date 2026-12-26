"""Extract Nebraska tracts from USDA FARA/LRAM xlsx files (2010, 2015, 2019) to small csv. Usage: python -I lila_extract.py"""
import zipfile, io, csv, sys, os
import openpyxl
D = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/lila_dl/'
def ne_rows(stream, label):
    wb = openpyxl.load_workbook(stream, read_only=True, data_only=True)
    out = {}
    for ws in wb.worksheets:
        it = ws.iter_rows(values_only=True)
        try: hdr = next(it)
        except StopIteration: continue
        if not hdr or not any(str(h).startswith('CensusTract') for h in hdr if h): print(label, 'skip sheet', ws.title); continue
        rows = [r for r in it if r and r[0] is not None and str(r[0]).startswith('31')]
        print(label, ws.title, len(hdr), 'cols', len(rows), 'NE tracts'); out[ws.title] = (hdr, rows)
    return out
jobs = [('2019', D + 'lila2019.xlsx', None), ('2015', D + 'lila2015.zip', 'zip'), ('2010', D + 'lila2010.zip', 'zip')]
for y, path, kind in jobs:
    if kind == 'zip':
        z = zipfile.ZipFile(path); names = [n for n in z.namelist() if n.lower().endswith(('.xlsx', '.xls', '.csv'))]
        print(y, names)
        for n in names:
            if n.lower().endswith('.xlsx') and 'data' in n.lower():
                res = ne_rows(io.BytesIO(z.read(n)), y + ':' + n)
                for sh, (hdr, rows) in res.items():
                    with open(D + f'ne_{y}_{sh.replace(" ","_")}.csv', 'w', newline='', encoding='utf-8') as f:
                        w = csv.writer(f); w.writerow(hdr); w.writerows(rows)
    else:
        res = ne_rows(path, y)
        for sh, (hdr, rows) in res.items():
            with open(D + f'ne_{y}_{sh.replace(" ","_")}.csv', 'w', newline='', encoding='utf-8') as f:
                w = csv.writer(f); w.writerow(hdr); w.writerows(rows)
