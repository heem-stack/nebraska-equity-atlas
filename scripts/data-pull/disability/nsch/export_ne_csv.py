"""Write the Nebraska extracts (scratch pickles made by nsch_lib.load_year) as CSV for the independent R verification. Output stays under gate-scratch."""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import nsch_lib as L
out = os.path.join(L.d.VERIFY_CACHE, 'nsch_ne_csv')
os.makedirs(out, exist_ok=True)
for y in L.YEARS:
    df = L.load_year(y)
    df.to_csv(os.path.join(out, f'ne_{y}.csv'), index=False, na_rep='NA')
    print(y, len(df))
