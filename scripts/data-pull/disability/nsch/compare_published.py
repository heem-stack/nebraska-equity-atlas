"""Spot comparison of the staged Nebraska estimates with values published by other open sources (all documented in the NSCH README / report).
Published values are typed here with their URLs (fetched 2026-12-24 with robots.txt checked: kff.org allows all, americashealthrankings.org allows /explore/measures/<id>/NE).
Our values are recomputed with nsch_lib (age restriction applied only here, for comparability: the staged ids use all children 0-17)."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import numpy as np
import nsch_lib as L

def est(y0, y1, key, age_min=0):
    df = L.pool_frame(y0, y1)
    des = L.design(df)
    m = next(m for m in L.MEASURES if m['key'] == key)
    u, y = m['fn'](df)
    dom = (df['SC_AGE_YEARS'] >= age_min).to_numpy()
    e = L.estimate_cell(des, u, y, dom)
    return round(100 * e['p'], 2), round(100 * e['lo'], 2), round(100 * e['hi'], 2), e['n']

out = []
def add(what, ours, pub, url, note):
    out.append(dict(what=what, ours=ours, published=pub, url=url, note=note)); print(out[-1])

add('ADHD current, ages 3-17, Nebraska 2024', est(2024, 2024, 'adhd_current', 3), 8.7, 'https://www.kff.org/state-health-policy-data/state-indicator/percent-of-children-ages-3-to-17-with-add-adhd/',
    'KFF analysis of NSCH 2024 (DRC method), currently has ADD/ADHD; ours = (value, ci_low, ci_high, n)')
add('ADHD current, ages 3-17, Nebraska 2024 (staged id adhd_current_3_17)', est(2024, 2024, 'adhd_current_3_17', 3), 8.7, 'https://www.kff.org/state-health-policy-data/state-indicator/percent-of-children-ages-3-to-17-with-add-adhd/', 'the _3_17 id reproduces the KFF universe')
add('ADHD current, ages 0-17, Nebraska 2024 (staged id)', est(2024, 2024, 'adhd_current', 0), None, '', 'staged universe is 0-17, so lower than the 3-17 figure')
add('CSHCN screener, Nebraska 2022', est(2022, 2022, 'cshcn'), 18.7, 'https://dhhs.ne.gov/Title%20V%20Documents/CSHCN%20-%20Increasing%20Access%20to%20Early%20Screening%20and%20Identification%20for%20CYSHCN%201.pdf',
    'Nebraska DHHS Title V document: 18.7% of children 0-17 had a special health care need in 2022')
add('CSHCN EXPANDED, Nebraska 2024 (id dd.nsch.cshcn_expanded)', est(2024, 2024, 'cshcn_expanded'), 23.1, 'https://www.kff.org/state-health-policy-data/state-indicator/percent-of-children-with-special-health-care-needs/',
    'KFF 2024: expanded CSHCN definition, children 0-17')
add('CSHCN EXPANDED, Nebraska 2023-2024 pooled', est(2023, 2024, 'cshcn_expanded'), 23.8, 'https://www.americashealthrankings.org/explore/measures/cshcn_overall_v2/NE',
    "America's Health Rankings 2-year 2023-2024, children 0-17 (a two-year pool like ours; AHR does not publish its interval)")
add('CSHCN screener-only, Nebraska 2023-2024 pooled (id dd.nsch.cshcn)', est(2023, 2024, 'cshcn'), None, '', 'screener-only is about 4 points below the expanded headline by construction')
json.dump(out, open(os.path.join(L.d.VERIFY_CACHE, 'nsch_published_compare.json'), 'w'), indent=1)
