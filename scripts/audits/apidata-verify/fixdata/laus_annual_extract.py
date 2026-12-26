"""Reads BLS LAUS county annual-average workbooks (laucnty<YY>.xlsx) already downloaded to the cache folder and prints Nebraska rows as JSON.
usage: python -I laus_annual_extract.py <dir> <out.json>"""
import sys, json, glob, os
import openpyxl
d, out = sys.argv[1], sys.argv[2]
res = {}
for f in sorted(glob.glob(os.path.join(d, 'laucnty*.xlsx'))):
    wb = openpyxl.load_workbook(f, read_only=True, data_only=True)
    ws = wb[wb.sheetnames[0]]
    for r in ws.iter_rows(values_only=True):
        if r and str(r[1]).strip() == '31' and r[2] is not None:
            try:
                st, co, area, yr, lf, emp, unemp, rate = str(r[1]).strip(), str(r[2]).strip().zfill(3), r[3], int(r[4]), r[5], r[6], r[7], r[8]
            except Exception:
                continue
            res.setdefault(str(yr), {})[st + co] = {'area': area, 'lf': lf, 'emp': emp, 'unemp': unemp, 'rate': rate}
json.dump(res, open(out, 'w'))
print({k: len(v) for k, v in res.items()})
