"""One-off: drop rows of ids that proved to be never published (qwi_total_payroll: status flag 5 in every quarter and cell; qwi_latest_quarter_earnings: flag -1 for
2026 Q1) from the already written staged files. qwi_build.py no longer produces them."""
import glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
DROP = {'qwi_total_payroll', 'qwi_latest_quarter_earnings'}
for f in glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_qwi_*.json')):
    rows = json.load(open(f, encoding='utf-8'))
    keep = [r for r in rows if r['indicator_id'] not in DROP]
    if len(keep) != len(rows):
        C.write_json(f, keep); print(os.path.basename(f), len(rows), '->', len(keep))
