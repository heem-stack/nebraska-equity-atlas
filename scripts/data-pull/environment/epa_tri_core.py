"""Pure functions for the EPA Toxics Release Inventory (TRI) Nebraska pull (no network, no file writes): parse the Basic Data CSV rows,
roll forms up to facility-years, roll facility-years up to a geography, compute per-100,000 rates. Unit tests: test_epa_tri.py."""
import csv
import io

GRAMS_PER_POUND = 453.59237

# CSV columns are numbered ("1. YEAR"); strip the "N. " prefix to get stable names.
CHEM_RELEASE_COLS = {
    'fug_air': '5.1 - FUGITIVE AIR',
    'stack_air': '5.2 - STACK AIR',
    'water': '5.3 - WATER',
    'onsite': 'ON-SITE RELEASE TOTAL',
    'offsite': 'OFF-SITE RELEASE TOTAL',
    'total': 'TOTAL RELEASES',
    'potw_rlse': '6.1 - POTW - TRNS RLSE',
}
MEASURES = ['facilities', 'total', 'onsite', 'offsite', 'air', 'water', 'land', 'carcinogen']


def _f(v):
    v = (v or '').strip()
    if v == '':
        return 0.0
    return float(v)


def parse_basic_csv(raw):
    """TRI Basic Data File (one state, one reporting year) -> list of form dicts. Quantities are converted to POUNDS
    (dioxin and dioxin-like compounds are reported in grams: UNIT OF MEASURE = Grams)."""
    rd = csv.reader(io.StringIO(raw.decode('utf-8-sig') if isinstance(raw, (bytes, bytearray)) else raw))
    head = next(rd)
    ix = {h.split('. ', 1)[1] if '. ' in h else h: i for i, h in enumerate(head)}
    out = []
    for r in rd:
        if not r:
            continue
        g = lambda c: r[ix[c]]  # noqa: E731
        unit = g('UNIT OF MEASURE').strip()
        k = 1.0 / GRAMS_PER_POUND if unit.lower() == 'grams' else 1.0
        q = {name: _f(g(col)) * k for name, col in CHEM_RELEASE_COLS.items()}
        out.append({
            'year': int(g('YEAR')), 'trifd': g('TRIFD').strip(), 'frs': g('FRS ID').strip(), 'name': g('FACILITY NAME').strip(),
            'city': g('CITY').strip(), 'county': g('COUNTY').strip(), 'zip': g('ZIP').strip(), 'lat': g('LATITUDE').strip(), 'lon': g('LONGITUDE').strip(),
            'doc': g('DOC_CTRL_NUM').strip(), 'chem': g('CHEMICAL').strip(), 'form': g('FORM TYPE').strip(), 'carc': g('CARCINOGEN').strip().upper() == 'YES',
            'unit': unit, 'q': q, 'naics': g('PRIMARY NAICS').strip(),
        })
    return out


def facility_year(forms):
    """{(trifd, year): {...}} from form dicts. A facility-year exists when the facility filed at least one form (R or A) that reporting year.
    air = fugitive + stack; water; land = on-site total - air - water (underground injection + all land disposal); carcinogen = total
    releases (on-site + off-site) of chemicals the TRI flags as carcinogens. Form A (short form) carries no quantities (zeros)."""
    out = {}
    for f in forms:
        k = (f['trifd'], f['year'])
        d = out.setdefault(k, {'n_forms': 0, 'n_form_a': 0, 'total': 0.0, 'onsite': 0.0, 'offsite': 0.0, 'air': 0.0, 'water': 0.0, 'land': 0.0,
                               'carcinogen': 0.0, 'docs': set()})
        if f['doc'] in d['docs']:
            continue  # a document control number is one form: never double count a repeated record
        d['docs'].add(f['doc'])
        d['n_forms'] += 1
        d['n_form_a'] += 1 if f['form'] == 'A' else 0
        q = f['q']
        air = q['fug_air'] + q['stack_air']
        d['total'] += q['total']
        d['onsite'] += q['onsite']
        d['offsite'] += q['offsite']
        d['air'] += air
        d['water'] += q['water']
        land = q['onsite'] - air - q['water']
        d['land'] += 0.0 if -0.0015 < land < 0 else land  # the source rounds each column to 0.001 lb: -0.001 is rounding noise, not a negative release
        if f['carc']:
            d['carcinogen'] += q['total']
    for d in out.values():
        d.pop('docs')
    return out


def roll_up(fac_year, geo_of):
    """fac_year: {(trifd, year): dict}; geo_of: {trifd: geography id or None}.
    -> {(geo_id, year): {'facilities': n, 'total': ..., ...}} (facilities with no geography are skipped)."""
    out = {}
    for (fid, yr), d in fac_year.items():
        g = geo_of.get(fid)
        if g is None:
            continue
        a = out.setdefault((g, yr), {m: 0.0 for m in MEASURES})
        a['facilities'] += 1
        for m in MEASURES[1:]:
            a[m] += d[m]
    return out


def per_100k(n, pop, min_den=100):
    """Rate per 100,000 residents; None (suppressed) when the denominator is missing or below the data standard's minimum (100)."""
    if n is None or pop is None or pop < min_den:
        return None
    return n / pop * 100000.0
