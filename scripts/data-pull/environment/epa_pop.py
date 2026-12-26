"""ACS 5-year total population (B01003) for rate denominators. Key read in-process by common.acs_group (never printed)."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import acs_group, geo_id, num  # noqa: E402

_C = {}


def pop(year, level):
    """{geography_id: (estimate, moe)}; place ids are 7-digit place FIPS, tract 11-digit, zcta 5-digit, county 5-digit.
    Returns {} when the ACS vintage does not exist for that level/year."""
    k = (year, level)
    if k in _C:
        return _C[k]
    try:
        head, rows = acs_group(year, 'B01003', level)
    except Exception:  # noqa: BLE001
        _C[k] = {}
        return {}
    ix = {h: i for i, h in enumerate(head)}
    out = {}
    for r in rows:
        rec = {h: r[i] for h, i in ix.items()}
        gid = geo_id(rec, level)
        if not gid:
            continue
        e, m = num(rec.get('B01003_001E')), num(rec.get('B01003_001M'))
        out[gid] = (e, m)
    _C[k] = out
    return out


if __name__ == '__main__':
    for lv in ('county', 'place', 'zcta', 'tract'):
        p = pop(2024, lv)
        print(lv, len(p), sum(v[0] or 0 for v in p.values()) if lv != 'place' else '')
