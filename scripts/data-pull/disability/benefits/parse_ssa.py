"""Download (cached, polite) and parse the Nebraska workbooks of three SSA statistical compendia.

  SSI Recipients by State and County      https://www.ssa.gov/policy/docs/statcomps/ssi_sc/<year>/ne.xlsx      (2003-2025)  Table 3
  OASDI Beneficiaries by State and County https://www.ssa.gov/policy/docs/statcomps/oasdi_sc/<year>/ne.xlsx    (2004-2025)  Tables 4 (counts) and 5 (amounts)
  OASDI Beneficiaries by State and ZIP    https://www.ssa.gov/policy/docs/statcomps/oasdi_zip/<year>/ne.xlsx   (2003-2024)
robots.txt of www.ssa.gov does not disallow /policy/docs/statcomps/. A missing year (HTTP 404) is recorded, never worked around.
The parsers read the workbook XML directly (xlsx_stream.py); verify_benefits.py re-reads the same files with openpyxl.
"""
import os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bcommon as b  # noqa: E402
d, xs = b.d, b.xs

BASE = 'https://www.ssa.gov/policy/docs/statcomps/'
PRODUCTS = {'ssi_sc': range(2003, 2026), 'oasdi_sc': range(2004, 2026), 'oasdi_zip': range(2003, 2025)}   # earlier years are HTML/PDF only (ledgered)
ALIASES = {'Hitchock': 'Hitchcock'}   # typo in the SSA 2003 and 2004 workbooks
SSI_COLS = ['total', 'aged', 'blind_disabled', 'under18', 'age18_64', 'age65plus', 'also_oasdi', 'amount_k']
OASDI_COLS = ['total', 'ret_workers', 'ret_spouses', 'ret_children', 'surv_widows', 'surv_children', 'dis_workers', 'dis_spouses', 'dis_children', 'men65', 'women65']
ZIP_COLS = ['total', 'ret_workers', 'dis_workers', 'surv_widows', 'spouses', 'children', 'benefits_all_k', 'benefits_ret_k', 'benefits_widows_k', 'aged65']


def fetch_all():
    """Download every available Nebraska workbook; returns {(product, year): path or error string}."""
    res = {}
    for prod, years in PRODUCTS.items():
        for y in years:
            name = f'ssa/{prod}_{y}_ne.xlsx'
            try:
                d.get_bytes(f'{BASE}{prod}/{y}/ne.xlsx', cache_name=name)
                res[(prod, y)] = os.path.join(d.CACHE, 'raw', name)
            except Exception as e:
                res[(prod, y)] = str(e)
    return res


def cell(v):
    """-> ('num', int/float) | ('supp', raw token) | ('none', None)"""
    if v is None:
        return ('none', None)
    if isinstance(v, (int, float)):
        return ('num', v)
    s = str(v).strip().lstrip('$')   # the 1998 HTML edition prints dollars as $7,224
    if re.fullmatch(r'-?[\d,]+(\.\d+)?', s):
        return ('num', float(s.replace(',', '')) if '.' in s else int(s.replace(',', '')))
    return ('supp', s)


def _sheet(path, want):
    for name, part in xs.sheet_list(path):
        if want(name):
            return name, part
    return None, None


def county_table(path, sheet_pred, cols, by_name):
    """Parse a 'Nebraska' county table. Returns {'state': {col: cell}, 'counties': {fips: {col: cell}}, 'has_ansi': bool}."""
    name, part = _sheet(path, sheet_pred)
    if part is None:
        raise RuntimeError(f'sheet not found in {os.path.basename(path)}')
    rows = list(xs.raw_rows(path, part))
    hdr = next(i for i, (_, r) in enumerate(rows) if r and isinstance(r[0], str) and r[0].startswith('County'))
    base = next(i for i, x in enumerate(rows[hdr][1]) if x == 'Total')   # first data column = 'Total'
    has_ansi = base == 3
    state, counties, unmatched = None, {}, []
    for _, r in rows[hdr + 2:]:
        r = r + [None] * (base + len(cols) - len(r))
        label0, label1 = r[0], r[1]
        vals = {k: cell(r[base + i]) for i, k in enumerate(cols)}
        if label1 and str(label1).startswith('Total, Nebraska'):
            state = vals
        elif isinstance(label0, str) and label0 and not label0.startswith(('NOTE', 'SOURCE', 'CONTACT', 'File available')) and any(v[0] != 'none' for v in vals.values()):
            fips = by_name.get(b.norm_county(ALIASES.get(label0.strip(), label0)))
            if has_ansi and str(r[2]).strip().isdigit():
                f2 = str(int(r[2])).zfill(5)
                if fips and f2 != fips:
                    raise RuntimeError(f'ANSI {f2} != name-matched {fips} ({label0})')
                fips = fips or f2
            if fips is None:
                unmatched.append(label0.strip())
            else:
                counties[fips] = vals
    return {'state': state, 'counties': counties, 'unmatched': unmatched, 'has_ansi': has_ansi}


def ssi_county(path, by_name):
    return county_table(path, lambda n: n.startswith('Table 3'), SSI_COLS, by_name)


def oasdi_county(path, table, by_name):
    return county_table(path, lambda n: n == f'Table {table}' or n == f'Table {table} - Nebraska', OASDI_COLS, by_name)


def oasdi_zip(path):
    """Returns {'state': {col: cell}, 'zips': {zip5: {'office': str, col: cell}}, 'duplicates': [zip]}."""
    name, part = _sheet(path, lambda n: True)
    state, zips, dups, office = None, {}, [], None
    for _, r in xs.raw_rows(path, part):
        r = r + [None] * (3 + len(ZIP_COLS) - len(r))
        vals = {k: cell(r[3 + i]) for i, k in enumerate(ZIP_COLS)}
        if r[2] and str(r[2]).startswith('Total, Nebraska'):
            state = vals
        elif r[0] and isinstance(r[0], str) and r[1] is None and r[2] is None and vals['total'][0] == 'num' and not str(r[0]).startswith(('All areas', 'Nebraska', 'Number', 'Field', 'NOTE')):
            office = r[0]
        elif r[1] is not None and str(r[1]).strip().isdigit() and r[0] is None:
            z = str(r[1]).strip().zfill(5)
            if z in zips:
                dups.append(z)
            else:
                zips[z] = {'office': office, **vals}
    return {'state': state, 'zips': zips, 'duplicates': dups}


# ---------------------------------------------------------------------------------------------- pre-workbook editions (HTML only)
HTML_YEARS = {'ssi_sc': range(1998, 2003), 'oasdi_sc': range(1999, 2004)}


def html_bytes(prod, year):
    """HTML edition of the Nebraska page (shared cache). SSI Recipients by State and County 1999-2002; OASDI by State and County 1999-2003."""
    import shared_cache as sc
    return sc.shared_get('ssa-statcomps', year, f'{prod}_{year}_ne.html', f'{BASE}{prod}/{year}/ne.html')


def _html_table(raw, which):
    from lxml import html as lh
    import re as _re
    doc = lh.fromstring(raw)
    tabs = sorted(doc.xpath('//table'), key=lambda t: -len(t.xpath('.//tr')))
    tabs = [t for t in doc.xpath('//table') if len(t.xpath('.//tr')) > 50]
    t = tabs[which]
    return [[_re.sub(r'\s+', ' ', c.text_content().replace('\xa0', ' ')).strip() for c in tr.xpath('./th|./td')] for tr in t.xpath('.//tr')]


def county_table_html(raw, cols, by_name, which=0):
    """Same return shape as county_table(). HTML rows: [county name, v1..vN]; 'Total, Nebraska' row = state; 'a' = suppressed (SSI: data not shown to avoid disclosure)."""
    rows = _html_table(raw, which)
    state, counties, unmatched = None, {}, []
    for r in rows:
        if not r or len(r) < len(cols) + 1:
            continue
        name = r[0]
        vals = {k: cell(r[1 + i]) for i, k in enumerate(cols)}
        if name.startswith('Total, Nebraska') or name.strip() in ('Nebraska', 'Nebraska c'):
            state = vals
        else:
            fips = by_name.get(b.norm_county(ALIASES.get(name.strip(), name)))
            if fips is None:
                unmatched.append(name.strip())
            else:
                counties[fips] = vals
    return {'state': state, 'counties': counties, 'unmatched': unmatched, 'has_ansi': False}


def ssi_county_html(year, by_name):
    return county_table_html(html_bytes('ssi_sc', year), SSI_COLS, by_name)


def oasdi_county_html(year, table, by_name):
    return county_table_html(html_bytes('oasdi_sc', year), OASDI_COLS, by_name, which=0 if table == 4 else 1)
