"""Ingest CDC WONDER Natality web exports (manual export route; WONDER's API serves national data only).

CDC WONDER terms: the API answers only national queries, and the web query tool is the permitted route for state and
county data. A person runs the query at https://wonder.cdc.gov/natality-current.html (agreeing to the data-use
restrictions), clicks Export, and saves the tab-delimited .txt/.tsv. This script only READS such a file; it never calls
WONDER and never scrapes it.

Exports understood (Group By lists; "Show Totals" off, "Show Zero Values"/"Show Suppressed" off is fine):
  --recipe birthweight   Year; Mother's Single Race; Infant Birth Weight 12            -> low and very low birth weight %
  --recipe gestation     Year; Mother's Single Race; OE Gestational Age 11             -> preterm and very preterm %
Any other layout stops with an error (labels and codes are checked against the known value sets; nothing is guessed).

Method for shares from distributions with hidden cells. WONDER hides every cell with 1-9 births (privacy) and, with
"Show Zero Values" off, every zero cell, so a hidden cell is an integer in [0, 9]. For a group (race x year, or pooled):
  S_den  = sum of the visible valid-category counts, m_den = number of valid categories hidden,
  S_num  = sum of visible numerator-category counts, m_num = number of numerator categories hidden.
  The share n/T satisfies   lo = S_num / (S_den + 9 (m_den - m_num))   <=   share   <=   hi = (S_num + 9 m_num) / (S_den + 9 m_num).
  If m_den = 0 the share is exact. Otherwise the value is published only when both exact bounds round to the SAME one-decimal
  percentage (then the one-decimal value shown to users is exactly right; the stored value is the midpoint and the bounds are
  carried as bounds_low / bounds_high); every other group is suppressed with the reason 'distribution has hidden cells'. Counts carried are the visible lower bounds
  (counts_are_lower_bounds = true). All-race rows are the partition sum of the six single-race groups. Never imputed.

Race basis: the mother's SINGLE race (alone), Hispanic origin NOT excluded (a Hispanic mother is counted in her race group).
The groups are mutually exclusive, so they sum to the state; they are not comparable with non-Hispanic White rates.

Usage:  python ingest_wonder_natality.py --recipe birthweight --file <export.tsv> [--out stage|public]
"""
import argparse
import csv
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

CAP = 9

RACES = {
    'american indian or alaska native': ('aian', 'Native American'), 'asian': ('asian', 'Asian American'),
    'black or african american': ('black', 'Black'), 'native hawaiian or other pacific islander': ('nhpi', 'Pacific Islander'),
    'white': ('white', 'White'), 'more than one race': ('multiracial', 'Mixed/other'),
}
RECIPES = {
    'birthweight': {
        'cat_col': r'^Infant Birth Weight 12$', 'valid': ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11'], 'excluded': ['12'],
        'indicators': [
            ('nea_births_wonder_lbw_pct', 'Low birth weight (under 2,500 g) births, % of births with stated weight, by mother\'s single race', ['01', '02', '03', '04', '05']),
            ('nea_births_wonder_vlbw_pct', 'Very low birth weight (under 1,500 g) births, % of births with stated weight, by mother\'s single race', ['01', '02', '03']),
        ]},
    'gestation': {
        'cat_col': r'^OE Gestational Age 11$', 'valid': ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'], 'excluded': ['11'],
        'indicators': [
            ('nea_births_wonder_preterm_pct', 'Preterm births (under 37 weeks), % of births with stated gestation, by mother\'s single race', ['01', '02', '03', '04', '05']),
            ('nea_births_wonder_very_preterm_pct', 'Very preterm births (under 32 weeks), % of births with stated gestation, by mother\'s single race', ['01', '02', '03']),
        ]},
}


def wilson(p, n, z=1.96):
    if n <= 0:
        return None, None
    d = 1 + z * z / n
    ctr = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, ctr - h), min(1.0, ctr + h)


def parse(path):
    with open(path, encoding='utf-8-sig', newline='') as fh:
        rows = list(csv.reader(fh, delimiter='\t'))
    hdr = rows[0]
    body, foot = [], []
    end = len(rows)
    for i, r in enumerate(rows[1:], 1):
        if r and r[0] == '---':
            end = i
            break
    for r in rows[1:end]:
        if len(r) == len(hdr) and r[0].strip() != 'Total':
            body.append(r)
    foot = [x[0] for x in rows[end:] if x]
    return hdr, body, foot


def col(hdr, rx):
    hits = [i for i, h in enumerate(hdr) if re.search(rx, h)]
    if len(hits) != 1:
        raise SystemExit(f'STOP: expected exactly one column matching {rx!r}, found {len(hits)} in {hdr}')
    return hits[0]


def share_row(ind, label, geo, race, year, window, S_num, S_den, m_num, m_den, src, ledger):
    key = {'indicator': ind, 'race': race, 'year': year, 'window': window}
    if S_den + CAP * m_num <= 0 or S_den < 100:
        ledger.append({**key, 'status': 'suppressed', 'reason': f'fewer than 100 visible births in the distribution (S_den={S_den})'})
        return c_row(ind, label, geo, race, year, window, None, S_num, S_den, True, 'fewer than 100 visible births', src)
    lo = S_num / (S_den + CAP * (m_den - m_num))
    hi = (S_num + CAP * m_num) / (S_den + CAP * m_num)
    exact = m_den == 0
    if not exact and round(lo * 100, 1) != round(hi * 100, 1):
        ledger.append({**key, 'status': 'suppressed', 'reason': f'distribution has hidden cells; share between {lo * 100:.2f}% and {hi * 100:.2f}%'})
        return c_row(ind, label, geo, race, year, window, None, S_num, S_den, True, 'distribution has hidden cells (counts 1-9 are suppressed by WONDER)', src, bounds=(lo, hi))
    p = S_num / S_den if exact else (lo + hi) / 2
    cl, ch = wilson(p, S_den)
    cl2 = min(cl, wilson(lo, S_den)[0]) if not exact else cl
    ch2 = max(ch, wilson(hi, S_den)[1]) if not exact else ch
    r = c_row(ind, label, geo, race, year, window, round(p * 100, 4), S_num, S_den, False, None, src, bounds=None if exact else (lo, hi))
    r['ci_low'], r['ci_high'] = round(cl2 * 100, 4), round(ch2 * 100, 4)
    r['moe'] = round((r['ci_high'] - r['ci_low']) / 2, 4)
    r['moe_level'] = 0.95
    r['counts_are_lower_bounds'] = not exact
    ledger.append({**key, 'status': 'exact' if exact else 'bounded', 'value': r['value'], 'n': S_num, 'den': S_den, 'hidden_valid_cells': m_den})
    return r


def c_row(ind, label, geo, race, year, window, value, num, den, sup, reason, src, bounds=None):
    slug, lab = race
    r = {'indicator_id': ind, 'indicator': label, 'domain': 'health', 'geography_id': geo[0], 'geography_level': geo[1], 'geography_name': geo[2],
         'race_group': slug, 'raceth_label': lab, 'value': value, 'unit': 'percent', 'year': year, 'moe': None, 'numerator': int(num), 'denominator': int(den),
         'suppressed': bool(sup), 'source': src,
         'race_basis': "mother's single race alone; Hispanic origin not excluded (groups are mutually exclusive)"}
    if window:
        r['data_window'] = window
    if sup:
        r['suppression_reason'] = reason
    if bounds:
        r['bounds_low'], r['bounds_high'] = round(bounds[0] * 100, 4), round(bounds[1] * 100, 4)
    return r


def run_distribution(recipe, hdr, body, foot, ledger):
    rc = RECIPES[recipe]
    iy, irace, icat = col(hdr, r'^Year$'), col(hdr, r"^Mother's Single Race$"), col(hdr, rc['cat_col'])
    icode = icat + 1
    ibirths = col(hdr, r'^Births$')
    if hdr[icode] != hdr[icat] + ' Code':
        raise SystemExit('STOP: category code column not next to category column')
    counties = [i for i, h in enumerate(hdr) if h == 'County']
    if counties:
        raise SystemExit('STOP: county-level distributions are not supported by this recipe (add a county recipe with its own check)')
    src_line = next((x for x in foot if x.startswith('Dataset:')), 'CDC WONDER Natality')
    states = next((x for x in foot if x.startswith('States:')), '')
    if 'Nebraska (31)' not in states or ';' in states:
        raise SystemExit(f'STOP: export must be restricted to Nebraska only; found {states!r}')
    qdate = next((x for x in foot if x.startswith('Query Date:')), '')
    src = f'CDC WONDER, {src_line.replace("Dataset: ", "")} (manual web export; {qdate.replace("Query Date: ", "query date ")})'
    geo = ('31', 'state', 'Nebraska')
    cells = {}
    for r in body:
        race = r[irace].strip().lower()
        if race not in RACES:
            raise SystemExit(f'STOP: unknown race label {r[irace]!r}')
        code = r[icode].strip()
        if code not in rc['valid'] and code not in rc['excluded']:
            raise SystemExit(f'STOP: unknown category code {code!r} ({r[icat]!r}) for recipe {recipe}')
        try:
            n = int(r[ibirths].replace(',', ''))
        except ValueError:
            raise SystemExit(f'STOP: non-numeric births {r[ibirths]!r} ({r[irace]}, {r[iy]}, {code}); re-export without "Show Suppressed"')
        if n < 10:
            raise SystemExit(f'STOP: visible cell with {n} births ({r[irace]}, {r[iy]}, {code}): WONDER does not publish 1-9; the file has been edited')
        cells[(race, int(r[iy]), code)] = n
    years = sorted({k[1] for k in cells})
    races = sorted(RACES)
    out = []
    for ind, label, num_codes in rc['indicators']:
        def agg(race_set, year_set):
            Sn = Sd = mn = md = 0
            for rc_ in race_set:
                for y in year_set:
                    for code in rc['valid']:
                        n = cells.get((rc_, y, code))
                        if n is None:
                            md += 1
                            if code in num_codes:
                                mn += 1
                        else:
                            Sd += n
                            if code in num_codes:
                                Sn += n
            return Sn, Sd, mn, md
        for window, yset in [(None, [y]) for y in years] + [(f'{years[0]}-{years[-1]}', years)]:
            ysel = yset
            year_label = ysel[0] if window is None else years[-1]
            pooled = window is not None
            idp = ind + ('_pooled' if pooled else '')
            lbl = label + (f' ({window} pooled)' if pooled else '')
            for race in races:
                Sn, Sd, mn, md = agg([race], ysel)
                out.append(share_row(idp, lbl, geo, RACES[race], year_label, window, Sn, Sd, mn, md, src, ledger))
            Sn, Sd, mn, md = agg(races, ysel)
            out.append(share_row(idp, lbl, geo, ('all', 'All'), year_label, window, Sn, Sd, mn, md, src, ledger))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--recipe', required=True, choices=sorted(RECIPES))
    ap.add_argument('--file', required=True)
    ap.add_argument('--out', default='stage', choices=['stage', 'public'])
    a = ap.parse_args()
    hdr, body, foot = parse(a.file)
    ledger = []
    rows = run_distribution(a.recipe, hdr, body, foot, ledger)
    name = f'geo_indicators_vital_births_wonder_{a.recipe}_state_2016_2024.json'
    dest = os.path.join(c.OUT if a.out == 'public' else c.STAGE, name)
    c.atomic_write_text(dest, json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, f'wonder_{a.recipe}_ledger.json'), ledger)
    st = {}
    for r in ledger:
        st[r['status']] = st.get(r['status'], 0) + 1
    print(a.recipe, 'rows', len(rows), st, '->', dest)


if __name__ == '__main__':
    main()
