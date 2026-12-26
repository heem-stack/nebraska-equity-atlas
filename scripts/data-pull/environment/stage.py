"""Staging helpers for the environment topic: row factory, file writer, metadata registry.
Only this module (and the pull scripts that import it) write public/data/geo_indicators_environment_*.json."""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, SCRATCH, atomic_write_text, county_name, pulled_at  # noqa: E402

DOMAIN = 'environmental_health'
RACE_LABEL = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic/Latino', 'asian': 'Asian', 'aian': 'AIAN',
              'nhpi': 'NHPI', 'multiracial': 'Multiracial', 'other': 'Other'}
META_DIR = os.path.join(SCRATCH, 'meta')
os.makedirs(META_DIR, exist_ok=True)


def row(ind, label, level, gid, gname, value, year, unit, race='all', **extra):
    """One staged row. value None => suppressed / not published (never 0)."""
    r = {'indicator_id': ind, 'indicator': label, 'domain': DOMAIN, 'geography_id': gid, 'geography_level': level,
         'geography_name': gname, 'race_group': race, 'raceth_label': RACE_LABEL[race],
         'value': None if value is None else value, 'unit': unit, 'year': year}
    r.update({k: v for k, v in extra.items() if v is not None})
    if value is None:
        r['suppressed'] = True
    else:
        r.setdefault('suppressed', False)
    return r


SHARD_MIN_YEAR = 1990          # stat-datawriter batch2 (2026-12-24): shard-bound files start in 1990; older years go to an unregistered history companion
HIST_MAX_BYTES = 24 * 1024 * 1024
_CONST = os.path.join(OUT, '..', '..', 'lib', 'data-standard-constants.json')
try:
    ZERO_PCT_MAX_MOE_PTS = float(json.load(open(_CONST, encoding='utf-8'))['ZERO_PCT_MAX_MOE_PTS'])
except Exception:  # constants file moved: fall back to the documented value (data-standard section 6)
    ZERO_PCT_MAX_MOE_PTS = 9.0


def apply_zero_pct_rule(rows):
    """data-standard section 6 / ZERO_PCT_HIGH_MOE: a percent estimate of exactly 0 whose MOE is above ZERO_PCT_MAX_MOE_PTS points is suppressed
    (value null, reason high_moe); numerator, denominator and MOE are kept. Returns the number of rows changed."""
    n = 0
    for r in rows:
        if r.get('value') != 0 or r.get('suppressed'):
            continue
        moe = r.get('moe')
        if not isinstance(moe, (int, float)):
            continue
        pts = moe if r.get('unit') == 'percent_0_100' else moe * 100 if r.get('unit') == 'proportion' else None
        if pts is not None and pts > ZERO_PCT_MAX_MOE_PTS:
            r['value'] = None
            r['suppressed'] = True
            r['suppression_reason'] = 'high_moe'
            n += 1
    return n


def history_name(fname):
    stem = fname[len('geo_indicators_'):] if fname.startswith('geo_indicators_') else fname
    stem = re.sub(r'_\d{4}_(\d{4}|latest)\.json$', '', stem) if re.search(r'_\d{4}_(\d{4}|latest)\.json$', stem) else stem[:-5]
    return stem + '_history_download.json'


def shard_name(fname, rows):
    """A file name that carries a year range (..._1987_2021.json) is renamed to the first shard-bound year."""
    m = re.search(r'_(\d{4})_(\d{4}|latest)\.json$', fname)
    if not m or not rows:
        return fname
    y0 = min(r['year'] for r in rows)
    return fname[:m.start(1)] + str(y0) + fname[m.end(1):] if int(m.group(1)) != y0 else fname


def _remove(path):
    if os.path.exists(path):
        os.remove(path)


def write_history(fname, hist):
    """Unregistered long-history companion (not matched by the geo_indicators_ glob), chunked on year boundaries to stay under HIST_MAX_BYTES."""
    base = history_name(fname)
    hist = sorted(hist, key=lambda r: (r['year'], r['indicator_id'], r['geography_id'], r['race_group']))
    if not hist:
        return {}
    text = json.dumps(hist, ensure_ascii=False, separators=(',', ':'))
    out = {}
    if len(text.encode('utf-8')) <= HIST_MAX_BYTES:
        atomic_write_text(os.path.join(OUT, base), text)
        out[base] = len(hist)
        return out
    by = {}
    for r in hist:
        by.setdefault(r['year'], []).append(r)
    chunks, cur, size = [], [], 0
    for y in sorted(by):
        sz = len(json.dumps(by[y], ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
        if cur and size + sz > HIST_MAX_BYTES:
            chunks.append(cur)
            cur, size = [], 0
        cur.append(y)
        size += sz
    chunks.append(cur)
    for ys in chunks:
        part = [r for y in ys for r in by[y]]
        fn = base.replace('_history_download.json', f'_{ys[0]}_{ys[-1]}_history_download.json')
        atomic_write_text(os.path.join(OUT, fn), json.dumps(part, ensure_ascii=False, separators=(',', ':')))
        out[fn] = len(part)
    _remove(os.path.join(OUT, base))
    return out


def write_rows(fname, rows, manifest_entry=None):
    """Write rows to public/data/<fname> (compact JSON array, LF). Returns row count of the shard-bound file.
    Standard rules applied here so every generator complies: (1) percent zeros with MOE above the threshold are suppressed (high_moe);
    (2) rows before SHARD_MIN_YEAR go to environment_<name>_history_download.json (not registered, not in shards); (3) a year range in the file
    name follows the first shard-bound year (the old name is removed)."""
    apply_zero_pct_rule(rows)
    keep = [r for r in rows if r['year'] >= SHARD_MIN_YEAR]
    hist = [r for r in rows if r['year'] < SHARD_MIN_YEAR]
    orig = fname
    final = shard_name(fname, keep)
    if final != fname:
        _remove(os.path.join(OUT, fname))
        fname = final
    hist_files = write_history(orig, hist) if hist else {}
    if hist and not keep:
        _remove(os.path.join(OUT, fname))
        n = 0
    else:
        atomic_write_text(os.path.join(OUT, fname), json.dumps(keep, ensure_ascii=False, separators=(',', ':')))
        n = len(keep)
        ent = {'rows': n, 'valued_rows': sum(1 for r in keep if r.get('value') is not None)}
        if manifest_entry:
            ent.update(manifest_entry)
        if hist_files:
            ent['history_download_files'] = hist_files
        note_file(fname, ent)
    return n


def _owner():
    return os.path.splitext(os.path.basename(sys.argv[0] or 'main'))[0] or 'main'


def note_file(fname, ent):
    p = os.path.join(META_DIR, f'files_{_owner()}.json')
    d = json.load(open(p, encoding='utf-8')) if os.path.exists(p) else {}
    d[fname] = ent
    atomic_write_text(p, json.dumps(d, indent=1))


def add_meta(ind_id, **m):
    """Register registry-style metadata for one indicator id (merged by build_metadata.py)."""
    p = os.path.join(META_DIR, f'indicators_{_owner()}.json')
    d = json.load(open(p, encoding='utf-8')) if os.path.exists(p) else {}
    m['domain'] = m.get('domain', DOMAIN)
    d[ind_id] = m
    atomic_write_text(p, json.dumps(d, indent=1))


def tract_name(gid, cw=None):
    return f'Census Tract {int(gid[5:]) / 100:g}; {county_name(gid[:5]).replace(", Nebraska", "")}; Nebraska'


def crosswalk():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return cw


def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', s.lower()).strip('_')
