"""Byte-for-byte comparison of the files written by `pull_acs_births.py --out-dir <dir>` with the staged files in public/data
(proves a refactor or an incremental rerun reproduces the staged data exactly; a published file that was split into valued + `_suppressed.json` companion is compared as a multiset of rows). Usage: python verify_equivalence.py <dir>"""
import hashlib
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402


def sha(p):
    h = hashlib.sha1()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def same_rows(scratch_path, fn):
    """Multiset comparison of the generated rows with the published file plus its suppressed companion (row order differs after the split)."""
    import json
    a = sorted(json.dumps(r, sort_keys=True) for r in json.load(open(scratch_path, encoding='utf-8')))
    b = sorted(json.dumps(r, sort_keys=True) for r in c.load_rows(fn))
    return a == b


def main():
    d = sys.argv[1]
    same = diff = missing = 0
    for fn in sorted(os.listdir(d)):
        if not fn.startswith('geo_indicators_vital_births_') or not fn.endswith('.json'):
            continue
        pub = os.path.join(c.OUT, fn)
        if not os.path.exists(pub):
            missing += 1
            print('NOT IN PUBLIC', fn)
        elif sha(os.path.join(d, fn)) == sha(pub):
            same += 1
        elif os.path.exists(pub[:-5] + '_suppressed.json') and same_rows(os.path.join(d, fn), fn):
            same += 1  # published file was split by stat-datawriter's intake: valued file + _suppressed.json companion hold exactly the generated rows
        else:
            diff += 1
            print('DIFFERENT', fn)
    print({'identical': same, 'different': diff, 'not_in_public': missing})


if __name__ == '__main__':
    main()
