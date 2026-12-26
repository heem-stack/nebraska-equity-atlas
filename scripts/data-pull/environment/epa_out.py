"""Shared output helpers for the EPA facility pulls: geography names/ids, per-100k rows, size-capped chunked writing, label uniqueness."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, SCRATCH, county_name  # noqa: E402
from stage import tract_name, write_rows  # noqa: E402

MAX_BYTES = 22 * 1024 * 1024  # files stay under 25 MB
STAGE_DIR = os.path.join(SCRATCH, 'stage')
os.makedirs(STAGE_DIR, exist_ok=True)


def registry_labels():
    r = json.load(open(os.path.join(OUT, 'indicator_registry.json'), encoding='utf-8-sig'))['indicators']
    return {v.get('label', '').strip().lower(): k for k, v in r.items()}, r


def check_new_ids(meta):
    """meta: {indicator_id: label}. Fails loudly when an id belongs to a registry entry that is NOT a staged entry of this topic, when a label
    duplicates another registry id (case-insensitive), or when a label repeats inside the batch. Re-running after stat-datawriter has merged the
    staged metadata (entries flagged staged) is allowed."""
    labels, reg = registry_labels()
    seen = {}
    for i, lab in meta.items():
        if i in reg and not (reg[i].get('staged') or reg[i].get('hidden') or i.startswith('nea_env_')):  # nea_env_* is this topic's own namespace: after stat-datawriter integrates the ids a regenerate is a re-stage, not a clash
            raise SystemExit(f'indicator id already integrated in registry: {i}')
        k = lab.strip().lower()
        if k in labels and labels[k] != i:
            raise SystemExit(f'label duplicates registry id {labels[k]}: {lab}')
        if k in seen:
            raise SystemExit(f'label repeated in batch: {lab} ({i}, {seen[k]})')
        seen[k] = i


class GeoNames:
    def __init__(self, geo):
        self.zcta = {x['geography_id']: x['name'] for x in json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'zcta'}
        self.place_by_id = {b['city_id']: b for b in geo.place_by_fips.values()}

    def name(self, level, gid):
        if level == 'county':
            return county_name(gid)
        if level == 'tract':
            return tract_name(gid)
        if level == 'zcta':
            return self.zcta.get(gid, 'ZCTA5 ' + gid)
        if level == 'place':
            return self.place_by_id[gid]['name']
        raise ValueError(level)


def write_chunks(base, rows, manifest, ykey='year'):
    """Write rows to public/data/<base>[_<y0>_<y1>].json, each <= MAX_BYTES, split on year boundaries. Returns [(file, n, y0, y1)]."""
    rows = sorted(rows, key=lambda r: (r[ykey], r['indicator_id'], r['geography_id']))
    by_year = {}
    for r in rows:
        by_year.setdefault(r[ykey], []).append(r)
    chunks, cur, size = [], [], 0
    for y in sorted(by_year):
        sz = sum(len(json.dumps(r, separators=(',', ':'), ensure_ascii=False)) + 1 for r in by_year[y])
        if cur and size + sz > MAX_BYTES:
            chunks.append(cur)
            cur, size = [], 0
        cur.append(y)
        size += sz
    if cur:
        chunks.append(cur)
    out = []
    for ys in chunks:
        part = [r for y in ys for r in by_year[y]]
        y0, y1 = ys[0], ys[-1]
        fn = f'{base}.json' if len(chunks) == 1 and y0 == y1 else (f'{base}.json' if len(chunks) == 1 else f'{base}_{y0}_{y1}.json')
        n = write_rows(fn, part, dict(manifest, years=[y0, y1]))
        out.append((fn, n, y0, y1))
    return out
