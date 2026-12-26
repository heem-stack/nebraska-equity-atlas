"""Reader for the CMS / Mathematica "Medicaid LTSS Annual Expenditures and Users" Excel data tables (T-MSIS Analytic Files, CY2019-2023).

Primary path: openpyxl (read-only). The independent verifier (verify_stage.py) re-reads the same workbooks with pandas, a different code path.
Workbook files are untrusted downloads: they are only parsed as data (never executed) and extracted by base-name into WORK/ltss.
"""
import io, os, re, warnings, zipfile
import openpyxl
from common import LTSS_ZIPS, WORK, RAW, STATE_NAME

warnings.filterwarnings('ignore')
LTSS_DIR = os.path.join(WORK, 'ltss')

WB_PREFIX = {'A1': 'A1_LTSSUsrDlvrySystm', 'A2': 'A2_LTSSExpDlvrySystm', 'B1': 'B1_LTSSUsrRebalMeasr',
             'B2': 'B2_LTSSExpRebalMeasr', 'C1': 'C1_LTSSUsrChar', 'C2': 'C2_LTSSExpChar'}


def extract_all():
    """Safe extraction: only .xlsx/.pdf members, base names only (no path components), into WORK/ltss/<year>/."""
    os.makedirs(LTSS_DIR, exist_ok=True)
    out = []
    for cache_name in LTSS_ZIPS:
        zf = zipfile.ZipFile(io.BytesIO(open(os.path.join(RAW, cache_name), 'rb').read()))
        for info in zf.infolist():
            if info.is_dir():
                continue
            nm = os.path.basename(info.filename)
            if not nm.lower().endswith(('.xlsx',)):
                continue
            m = re.search(r'_(\d{4})\.xlsx$', nm)
            if not m:
                continue
            d = os.path.join(LTSS_DIR, m.group(1))
            os.makedirs(d, exist_ok=True)
            p = os.path.join(d, nm)
            with open(p, 'wb') as f:
                f.write(zf.read(info))
            out.append(p)
    return out


def wb_path(kind, year):
    return os.path.join(LTSS_DIR, str(year), f'{WB_PREFIX[kind]}_{year}.xlsx')


def _strip(sheet_name):
    return re.sub(r'^[A-Z]\.\d\.\d+ ', '', sheet_name)


_cache = {}


def read_sheet(kind, year, suffix):
    """Return (title, header, rows) for sheet whose name without the 'X.n.n ' prefix equals suffix.
    header = list of header cell strings; rows = {state: [cells]}; the header row is the row whose first cell is 'State'."""
    key = (kind, year)
    if key not in _cache:
        _cache[key] = openpyxl.load_workbook(wb_path(kind, year), read_only=True, data_only=True)
    wb = _cache[key]
    names = [n for n in wb.sheetnames if _strip(n) == suffix]
    if not names:
        raise KeyError(f'{kind} {year}: no sheet {suffix}')
    ws = wb[names[0]]
    allrows = list(ws.iter_rows(values_only=True))
    hi = next(i for i, r in enumerate(allrows) if r and r[0] == 'State')
    title = str(allrows[0][0]) if hi > 0 else names[0]
    header = [str(c).strip() if c is not None else '' for c in allrows[hi]]
    rows = {}
    for r in allrows[hi + 1:]:
        if r and r[0] and str(r[0]) not in ('End of worksheet',):
            rows[str(r[0])] = list(r)
    return title, header, rows, names[0]


def ne_row(kind, year, suffix):
    title, header, rows, sheet = read_sheet(kind, year, suffix)
    return header, rows[STATE_NAME], sheet


def dq_ratings(kind, year):
    """2023 workbooks carry a 'DQ Measures' sheet; returns {col: rating} for Nebraska or None."""
    if year != 2023:
        return None
    wb = openpyxl.load_workbook(wb_path(kind, year), read_only=True, data_only=True)
    if 'DQ Measures' not in wb.sheetnames:
        return None
    rows = list(wb['DQ Measures'].iter_rows(values_only=True))
    hi = next(i for i, r in enumerate(rows) if r and r[0] == 'State')
    hdr = [str(c) for c in rows[hi]]
    for r in rows[hi + 1:]:
        if r and r[0] == STATE_NAME:
            return dict(zip(hdr[1:], [str(c) for c in r[1:]]))
    return None


# ---------------------------------------------------------------------------------------------------------------------
# One-pass cache: Nebraska (and National) rows of every sheet this build uses -> WORK/ltss_ne.json (plain JSON, key-free)
WANTED = {
    'A1': ['All-Total', 'All-Inst', 'All-HCBS'], 'A2': ['All-Total', 'All-Inst', 'All-HCBS'],
    'B1': ['BalanceByRaceEthn', 'BalanceByResidence', 'BalanceBySubpop'],
    'B2': ['BalanceByRaceEthn', 'BalanceByResidence', 'BalanceBySubpop'],
    'C1': ['LTSSByRaceEthn', 'HCBSByRaceEthn', 'INSTByRaceEthn', 'NFByRaceEthn', 'ICFByRaceEthn', '1915CByRaceEthn',
           'LTSSByResidence', 'HCBSByResidence', 'LTSSBySubpop', 'HCBSBySubpop', '1915CBySubpop'],
    'C2': ['LTSSByRaceEthn', 'HCBSByRaceEthn', 'INSTByRaceEthn', 'NFByRaceEthn', 'ICFByRaceEthn', '1915CByRaceEthn',
           'LTSSByResidence', 'HCBSByResidence'],
}
CACHE_JSON = os.path.join(WORK, 'ltss_ne.json')


def build_ne_cache(years=(2019, 2020, 2021, 2022, 2023)):
    import json
    out = {}
    for y in years:
        for kind, sufs in WANTED.items():
            p = wb_path(kind, y)
            wb = openpyxl.load_workbook(p, read_only=True, data_only=True)
            for n in wb.sheetnames:
                s = _strip(n)
                if s not in sufs:
                    continue
                allrows = list(wb[n].iter_rows(values_only=True))
                hi = next(i for i, r in enumerate(allrows) if r and r[0] == 'State')
                title = str(allrows[0][0]) if hi > 0 else n
                header = [str(c).strip() if c is not None else '' for c in allrows[hi]]
                rec = {'sheet': n, 'title': title, 'header': header, 'file': os.path.basename(p)}
                for r in allrows[hi + 1:]:
                    if r and r[0] in (STATE_NAME, 'National'):
                        rec[r[0]] = list(r)
                out[f'{kind}|{y}|{s}'] = rec
            dq = dq_ratings(kind, y)
            if dq:
                out[f'{kind}|{y}|DQ'] = dq
            wb.close()
    with open(CACHE_JSON, 'w', encoding='utf-8') as f:
        json.dump(out, f)
    return out


def load_ne_cache():
    import json
    return json.load(open(CACHE_JSON, encoding='utf-8'))
