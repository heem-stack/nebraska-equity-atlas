"""
Read the NIEER State of Preschool Yearbook 2025 data-explorer workbooks (open xlsx downloads from https://nieer.org/data-explorer)
and write the Nebraska rows to a cache JSON (also national totals for the same variables to allow a national reconciliation).
Usage: python -I extract_nieer.py <cache_dir>
"""
import sys, json, os, openpyxl
FILES = {
  'statepreschoolenrollment': 'nieer_statepreschoolenrollment_2025_1.xlsx',
  'federalheadstartenrollment': 'nieer_federalheadstartenrollment_2025.xlsx',
  'ecspecialedenrollment': 'nieer_ecspecialedenrollment_2025_0.xlsx',
  'preschoolspending': 'nieer_preschoolspending_2025_0.xlsx',
  'qualitystandards': 'nieer_qualitystandards_2025.xlsx',
}
def main(cd):
    out = {}
    for k, f in FILES.items():
        ws = openpyxl.load_workbook(os.path.join(cd, f), data_only=True).worksheets[0]
        hdr = [c for c in next(ws.iter_rows(min_row=1, max_row=1, values_only=True))]
        rows = []
        for r in ws.iter_rows(min_row=2, values_only=True):
            if r[1] == 'Nebraska':
                rows.append({'year': r[0], 'program': r[2], 'variable': r[3], 'value': r[4]})
        out[k] = {'file': f, 'value_header': hdr[4], 'rows': rows}
        print(k, len(rows))
    json.dump(out, open(os.path.join(cd, 'nieer_ne.json'), 'w'), indent=0)
main(sys.argv[1])
