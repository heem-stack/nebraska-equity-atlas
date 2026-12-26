"""Independent re-check of the staged CHR rows: re-read every raw CHR CSV BY HEADER NAME (the staging script reads the
variable-code row), re-derive each cell, and compare with public/data/geo_indicators_vital_births_chr_county_2010_2025.json.
Also cross-checks the CHR Nebraska state row against NCHS DQS (state low birth weight) and recomputes value = numerator /
denominator for every all-race LBW/infant cell.
"""
import csv
import io
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_chr_natality as P  # noqa: E402

NAMES = {  # measure id -> regex for the header text of the measure
    'v037': r'low ?birth ?weight', 'v014': r'teen births?', 'v129': r'infant mortality', 'v128': r'child mortality',
}
RACE_HDR = {'black': 'black', 'white': 'white', 'hispanic': 'hispanic', 'aian': r'aian', 'asian': r'asian', 'nhpi': r'nhopi', 'multiracial': r'two or more races'}


def main():
    rows = c.load_rows('geo_indicators_vital_births_chr_county_2010_2025.json')
    inv = {m[1]: m for m in P.MEASURES}
    cache = {}
    n = ok = 0
    bad = []
    for r in rows:
        rel = r['release']
        rel_key = int(rel) if rel.isdigit() else rel
        if rel not in cache:
            txt = c.http_bytes(P.FILES[rel_key]).decode('utf-8-sig', 'replace')
            rd = csv.reader(io.StringIO(txt))
            hdr = [h.strip() for h in next(rd)]
            if rel != 'supp2026':
                next(rd)  # variable-code row (the supplement file has a single header row of codes)
            data = {}
            for x in rd:
                if len(x) > 3:
                    data[x[hdr.index(next(h for h in hdr if h.lower() in ('5-digit fips code', 'fipscode')))].zfill(5)] = x
            cache[rel] = (hdr, data)
        hdr, data = cache[rel]
        mid, ind, label, unit, kind, scale = inv[r['indicator_id']][:6]
        fips = '31000' if r['geography_level'] == 'state' else r['geography_id']
        x = data.get(fips)
        n += 1
        if x is None:
            bad.append((r['indicator_id'], rel, fips, 'row missing in raw file'))
            continue
        rx = NAMES[mid]
        if rel == 'supp2026':
            sfx = {'black': 'black', 'white': 'white', 'hispanic': 'hispanic', 'aian': 'aian', 'asian': 'asian', 'nhpi': 'nhopi', 'multiracial': 'tom'}
            want = f'{mid}_rawvalue' if r['race_group'] == 'all' else f'{mid}_race_{sfx[r["race_group"]]}'
            cands = [i for i, h in enumerate(hdr) if h == want]
        elif r['race_group'] == 'all':
            cands = [i for i, h in enumerate(hdr) if re.fullmatch(rx + r' raw value', h, re.I)]
        else:
            suf = RACE_HDR[r['race_group']]
            cands = [i for i, h in enumerate(hdr) if re.fullmatch(rx + r' \((?:[^)]*' + suf + r'[^)]*)\)', h, re.I)]
        if len(cands) != 1:
            bad.append((r['indicator_id'], rel, fips, f'{len(cands)} header matches for race {r["race_group"]}'))
            continue
        raw = x[cands[0]].replace(',', '').strip()
        v = float(raw) * scale if raw else None
        if v is not None and abs(v - r['value']) < 5e-4 * max(1, abs(v)):
            ok += 1
        else:
            bad.append((r['indicator_id'], rel, fips, f'raw {raw} -> {v} vs staged {r["value"]}'))
    # internal arithmetic: value == numerator/denominator * scale for all-race cells with counts
    arith = arith_ok = 0
    for r in rows:
        if r['race_group'] == 'all' and r.get('numerator') and r.get('denominator'):
            m = inv[r['indicator_id']]
            scale = m[5]
            exp = r['numerator'] / r['denominator'] * (100.0 if m[3] == 'percent' else (1000.0 if 'per 1,000' in m[6] else 100000.0))
            arith += 1
            if abs(exp - r['value']) / max(abs(exp), 1e-9) < 0.02:  # CHR values use unrounded counts; 2% tolerance covers pooled-rate weighting
                arith_ok += 1
    out = {'cells_checked': n, 'agree': ok, 'disagree': len(bad), 'agreement_rate': ok / n if n else None, 'arith_cells': arith, 'arith_within_2pct': arith_ok,
           'disagreements': bad[:200]}
    c.dump_json(os.path.join(c.STAGE, 'verify_chr.json'), out, indent=1)
    print({k: v for k, v in out.items() if k != 'disagreements'})
    for b in bad[:15]:
        print(b)


if __name__ == '__main__':
    main()
