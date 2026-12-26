"""Live re-check of package eac_eavs_2010: re-download the two EAC 2010 files in memory, re-extract the Nebraska county rows with openpyxl and compare ALL 93 counties x 5 indicators
(derived exactly as in the package) plus the state sums. Usage: python -I eac_eavs_2010_validate.py <package_dir>"""
import io, json, sys, zipfile, urllib.request, openpyxl
PK = sys.argv[1]; rows = json.load(open(PK + '/rows.json'))
H = {'User-Agent': 'stat-accuracy-audit/1.0'}
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=H), timeout=120).read()
nv = get('https://www.eac.gov/sites/default/files/eac_assets/1/6/2010EAVS_A_Final.xls')
z = zipfile.ZipFile(io.BytesIO(get('https://www.eac.gov/sites/default/files/eac_assets/1/28/Final%20EAVS%20Data%20-%20Sections%20C%20to%20F_EXCEL.zip')))
def ne(b, cols):
    ws = openpyxl.load_workbook(io.BytesIO(b), read_only=True, data_only=True).worksheets[0]; it = ws.iter_rows(values_only=True); h = [str(c) for c in next(it)]; ix = {c: i for i, c in enumerate(h)}
    out = {}
    for r in it:
        if str(r[ix['State']]).strip() == 'NE': out[str(r[ix['FIPSCode']])[:5]] = {k: r[ix[c]] for k, c in cols.items()}
    return out
a = ne(nv, {'A1a': 'QA1a'}); f = ne(z.read('EAVS Section F.xlsx'), {'F1a': 'QF1a'}); c = ne(z.read('EAVS Section C.xlsx'), {'C1a': 'QC1a', 'C1b': 'QC1b'}); e = ne(z.read('EAVS Section E.xlsx'), {'E1a': 'QE1a'})
num = lambda x: x if isinstance(x, (int, float)) and x >= 0 else None
bad = 0; n = 0; ex = []
for fips in a:
    d = {**a[fips], **f[fips], **c[fips], **e[fips]}; A, F, C1a, C1b, E = (num(d[k]) for k in ('A1a', 'F1a', 'C1a', 'C1b', 'E1a'))
    exp = {'nea_civ_eac_registered_voters_count': A, 'nea_civ_eac_voters_count': F, 'nea_civ_eac_provisional_ballots_count': E,
           'nea_civ_eac_turnout_of_registered_pct': round(F / A * 1e4) / 100 if A and F is not None and F <= A else None,
           'nea_civ_eac_mail_ballots_returned_pct': round(C1b / C1a * 1e4) / 100 if C1a and C1b is not None and C1b <= C1a else None}
    for ind, v in exp.items():
        r = next(x for x in rows if x['indicator_id'] == ind and x['geography_id'] == fips); n += 1
        ok = (r['value'] == v) or (v is not None and r['value'] is not None and abs(r['value'] - v) < 0.0051)
        if not ok: bad += 1; ex.append((fips, ind, r['value'], v))
        elif len(ex) < 0 : pass
# state sums
S = {k: sum(num(d[k]) for d in [{**a[x], **f[x], **c[x], **e[x]} for x in a]) for k in ('A1a', 'F1a', 'C1a', 'C1b', 'E1a')}
st = {r['indicator_id']: r['value'] for r in rows if r['geography_id'] == '31'}
chk = [('state registered', st['nea_civ_eac_registered_voters_count'], S['A1a']), ('state voters', st['nea_civ_eac_voters_count'], S['F1a']), ('state provisional', st['nea_civ_eac_provisional_ballots_count'], S['E1a']),
       ('state turnout', st['nea_civ_eac_turnout_of_registered_pct'], round(S['F1a'] / S['A1a'] * 1e4) / 100), ('state mail returned', st['nea_civ_eac_mail_ballots_returned_pct'], round(S['C1b'] / S['C1a'] * 1e4) / 100)]
for w, p, s in chk:
    n += 1; ok = abs(p - s) < 0.0051; bad += (not ok)
print(json.dumps({'counties_in_source': len(a), 'checks': n, 'mismatches': bad, 'examples_bad': ex[:5], 'state_checks': [dict(what=w, package=p, source_live=s) for w, p, s in chk]}, indent=1))
json.dump({'counties_in_source': len(a), 'checks': n, 'mismatches': bad, 'state_checks': [dict(what=w, package=p, source_live=s) for w, p, s in chk]}, open(PK + '/validation_live.json', 'w'), indent=1)
