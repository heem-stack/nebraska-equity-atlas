"""Stream the Nebraska rows out of the ED Data Express chronic absenteeism zips (EDFacts FS195 DG814 and DG814PCT) into ndjson (scratch).
Run: python -I extract_ede.py   (reads C:\\Users\\meeha\\gate-scratch\\source-cache\\edfacts\\ede\\chronic_sy*.zip; writes ndjson under scratch\\ede_ne\\)"""
import zipfile, csv, io, json, os, sys
EDE = r'C:\Users\meeha\gate-scratch\source-cache\edfacts\ede'
OUT = r'C:\Users\meeha\gate-scratch\stat-verify\topic-education\assess\ede_ne'
os.makedirs(OUT, exist_ok=True)
csv.field_size_limit(10**7)
for sy in ('sy2021', 'sy2122', 'sy2223'):
    z = zipfile.ZipFile(os.path.join(EDE, f'chronic_{sy}.zip'))
    for info in z.infolist():
        if not info.filename.lower().endswith('.csv'): continue
        out = os.path.join(OUT, info.filename.replace('.csv', '.ne.ndjson'))
        if os.path.exists(out): continue
        n = tot = 0
        tmp = out + '.tmp'
        with z.open(info) as fh, open(tmp, 'w', encoding='utf-8') as o:
            r = csv.DictReader(io.TextIOWrapper(fh, encoding='utf-8-sig'))
            for x in r:
                tot += 1
                if (x.get('STATE_NAME') or '').strip().upper() == 'NEBRASKA':
                    o.write(json.dumps(x) + '\n'); n += 1
        os.replace(tmp, out)
        print(info.filename, 'rows', tot, 'nebraska', n, flush=True)
