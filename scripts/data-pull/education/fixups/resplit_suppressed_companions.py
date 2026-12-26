"""Re-split the rebuilt CRDC statecounty and t2_county files into base + `_suppressed` companion, in the layout stat-datawriter's intake wrote (2026-12-24).

  python -I scripts/data-pull/education/fixups/resplit_suppressed_companions.py          dry run
  python -I scripts/data-pull/education/fixups/resplit_suppressed_companions.py --apply  write

`build_crdc.py` writes one file per route and year with every row. The intake keeps the rows with suppressed != true in the base file and moves the suppressed rows to
`<base>_suppressed.json`. Layout observed on the intake output and reproduced byte for byte from the backups: base = compact JSON array (separators , and :, ensure_ascii False)
followed by CRLF; companion = the same without a trailing newline. A file that already holds no suppressed row is left alone (idempotent); the companion is then not touched.
Order of rows inside each file is the generator order. Nothing is written when a file is neither the generator layout nor the intake layout.
"""
import glob, json, os, re, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
DATA = os.path.join(REPO, 'public', 'data')
APPLY = '--apply' in sys.argv
def norm(o):
    # the intake serialises with JavaScript: a whole-number float prints as an integer (64662.0 -> 64662)
    if isinstance(o, float) and o.is_integer() and abs(o) < 1e15:
        return int(o)
    if isinstance(o, dict):
        return {k: norm(v) for k, v in o.items()}
    if isinstance(o, list):
        return [norm(v) for v in o]
    return o


dump = lambda rows: json.dumps(norm(rows), separators=(',', ':'), ensure_ascii=False)
files = sorted(f for f in glob.glob(os.path.join(DATA, 'geo_indicators_education_crdc_ext_t[12]_*.json'))
               if re.search(r'_t1_statecounty_\d{4}\.json$|_t2_county_\d{4}\.json$', f))
done = 0
for f in files:
    raw = open(f, 'rb').read(); txt = raw.decode('utf-8'); rows = json.loads(txt)
    sup = [r for r in rows if r.get('suppressed') is True]
    if not sup:
        print('already split', os.path.basename(f), len(rows)); continue
    gen_layout = re.match(r'\[\r?\n', txt) is not None and re.search(r'\r?\n\]\r?\n$', txt) is not None
    assert gen_layout or txt == dump(rows) + '\r\n', f'layout not recognised: {f}'
    keep = [r for r in rows if r.get('suppressed') is not True]
    cf = f[:-5] + '_suppressed.json'
    print(('write ' if APPLY else 'would write '), os.path.basename(f), f'{len(keep)} rows,', os.path.basename(cf), f'{len(sup)} rows')
    if APPLY:
        for p, b in ((cf, dump(sup).encode('utf-8')), (f, (dump(keep) + '\r\n').encode('utf-8'))):
            open(p + '.tmp', 'wb').write(b); os.replace(p + '.tmp', p)
    done += 1
print(f'{done} file pairs {"split" if APPLY else "to split"}; {len(files)} files examined')
