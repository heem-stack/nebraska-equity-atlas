"""Shared helpers for the Medicaid / health-insurance topic pulls (CMS, data.medicaid.gov, Census).

Rules (stat-accuracy-charter.md):
- API keys are read ONLY from the process environment or .env.local, in-process. They are never printed, logged,
  cached, written to output files, or placed in cache file names (cache key = URL minus key/api_key params).
- Raw (key-free) responses are cached under C:\\Users\\meeha\\gate-scratch\\stat-verify\\topic-medicaid\\cache.
- At most 4 requests per second, retry with backoff on 429/5xx.
- Nothing here writes into public/data except build_stage.py (the only writer of this topic's output files).
"""
import datetime
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
MANIFEST_DIR = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
SCRATCH = os.environ.get('MEDICAID_SCRATCH', r'C:\Users\meeha\gate-scratch\stat-verify\topic-medicaid')
CACHE = os.path.join(SCRATCH, 'cache')
STAGE = os.path.join(SCRATCH, 'stage')  # intermediate rows (key-free) written by the pull scripts
MIN_INTERVAL = 0.26  # <= 4 requests per second
STATE = '31'
UA = 'research-client (nebraska-equity-atlas medicaid pull)'
_last = [0.0]
_lock = threading.Lock()


def _load_env():
    env = dict(os.environ)
    p = os.path.join(ROOT, '.env.local')
    if os.path.exists(p):
        for line in open(p, encoding='utf-8'):
            m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$', line)
            if m and m.group(1) not in env:
                env[m.group(1)] = m.group(2).strip().strip('"\'')
    return env


ENV = _load_env()


def key(name):
    v = ENV.get(name)
    if not v:
        sys.exit(f'STOP: {name} is not set in the environment or .env.local')
    return v


def pulled_at():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def redact(s):
    return re.sub(r'(key|api_key)=[^&\s"\']+', r'\1=<KEY>', str(s))


class SourceError(Exception):
    def __init__(self, code, msg):
        super().__init__(f'{code}: {redact(msg)}')
        self.code = code


def _ident(url, secret=('key', 'api_key')):
    pu = urllib.parse.urlsplit(url)
    q = sorted((k, v) for k, v in urllib.parse.parse_qsl(pu.query, keep_blank_values=True) if k not in secret)
    return pu.scheme + '://' + pu.netloc + pu.path + '?' + urllib.parse.urlencode(q)


def http_bytes(url, retries=5, accept_json=False):
    """GET url (may carry a secret query param). Cached by hash of the URL minus the secret."""
    ident = _ident(url)
    h = hashlib.sha1(ident.encode()).hexdigest()
    os.makedirs(CACHE, exist_ok=True)
    cp = os.path.join(CACHE, h + '.bin')
    if os.path.exists(cp):
        with open(cp, 'rb') as f:
            return f.read()
    delay, last = 1.0, None
    for _ in range(retries):
        with _lock:
            wait = MIN_INTERVAL - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read()
            with open(cp, 'wb') as f:
                f.write(body)
            return body
        except urllib.error.HTTPError as e:
            msg = e.read().decode('utf-8', 'replace')[:200]
            if e.code in (400, 404):
                raise SourceError(e.code, msg)
            last = f'HTTP {e.code}'
        except Exception as e:  # network
            last = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise SourceError(0, f'giving up after {retries} tries ({last}) for {ident}')


def http_json(url, **kw):
    return json.loads(http_bytes(url, **kw).decode('utf-8'))


# ---- Census ----------------------------------------------------------------------------------------------------
BASE = 'https://api.census.gov/data'


def ne_zctas():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return sorted(x['geography_id'] for x in cw if x['geography_type'] == 'zcta')


def ne_tracts():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return {x['geography_id'] for x in cw if x['geography_type'] == 'tract'}


_CN = {}


def county_name(fips):
    """'31055' -> 'Douglas County, Nebraska' (the ACS display convention used by the state/county shards)."""
    if not _CN:
        cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
        for x in cw:
            if x['geography_type'] == 'county':
                _CN[x['geography_id']] = x['name'].replace(', NE', ', Nebraska')
    return 'Nebraska' if fips == '31' else _CN[fips]


def place_map():
    """7-digit place FIPS -> 'City:<name>' id and short name (geo_place_bridge.json, 593 places)."""
    b = json.load(open(os.path.join(OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    return {x['place_fips']: x for x in b}


def acs_group(year, group, geo, dataset='acs/acs5'):
    """Pull every variable of an ACS table group for Nebraska at one geography level. Returns (header, rows)."""
    ck = key('CENSUS_API_KEY')
    if geo == 'state':
        q = f'for=state:{STATE}'
    elif geo == 'county':
        q = f'for=county:*&in=state:{STATE}'
    elif geo == 'place':
        q = f'for=place:*&in=state:{STATE}'
    elif geo == 'tract':
        q = f'for=tract:*&in=state:{STATE}&in=county:*'
    elif geo == 'zcta':
        q = ('for=zip%20code%20tabulation%20area:*&in=state:' + STATE) if int(year) < 2020 else \
            'for=zip%20code%20tabulation%20area:' + ','.join(ne_zctas())
    else:
        raise ValueError(geo)
    url = f'{BASE}/{year}/{dataset}?get=NAME,group({group})&{q}&key={ck}'
    d = http_json(url)
    return d[0], d[1:]


def variables(year, group, dataset='acs/acs5'):
    d = http_json(f'{BASE}/{year}/{dataset}/groups/{group}.json')
    return {k: v.get('label', '') for k, v in d['variables'].items()}


def geo_id(rec, geo):
    if geo == 'state':
        return rec['state']
    if geo == 'county':
        return rec['state'] + rec['county']
    if geo == 'place':
        return rec['state'] + rec['place']
    if geo == 'tract':
        return rec['state'] + rec['county'] + rec['tract']
    if geo == 'zcta':
        z = rec.get('zip code tabulation area')
        return z if z and z[:2] in ('68', '69') else None


def num(v):
    """Census value -> float; None for null / jam codes (-666666666 and friends)."""
    if v is None or v == '':
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f <= -100000 else f  # jam codes: -666666666, -555555555, -333333333, -222222222, ...


def atomic_write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + f'.tmp{os.getpid()}'
    try:
        with open(tmp, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


FILE_CAP_BYTES = 20 * 1024 * 1024  # Cloudflare Pages serves at most 25 MiB per file: anything larger is written as one file per year (headroom for the suppressed split)


def write_rows_capped(out_dir, fname, rows, cap=FILE_CAP_BYTES, dry_dir=None):
    """Write a row file. Over `cap` bytes it is written instead as <stem>_<year>.json (one file per year, rows in source order); the stale single file and
    its _suppressed companion are removed only after every part is written. Under the cap a single file is written and stale per-year parts are removed.
    `dry_dir` redirects the writes (and skips every removal) for a dry run. Returns the list of (file name, rows, bytes) written."""
    target = dry_dir or out_dir
    stem = fname[:-5]
    span = re.search(r'_\d{4}_\d{4}$', stem)  # a multi-year file: its parts replace the span by the year (…_place_2010_2024.json -> …_place_2012.json)
    part_stem = stem[:span.start()] if span else stem
    text = json.dumps(rows, separators=(',', ':'), ensure_ascii=False)
    size = len(text.encode('utf-8'))
    wrote = []
    if size <= cap or not rows or not all('year' in r for r in rows):
        atomic_write_text(os.path.join(target, fname), text)
        wrote.append((fname, len(rows), size))
        if span and not dry_dir:  # a previous oversized run left per-year parts of this same file: they would duplicate the cells
            for f in os.listdir(out_dir):
                if re.fullmatch(re.escape(part_stem) + r'_\d{4}(?:_suppressed)?\.json', f):
                    os.remove(os.path.join(out_dir, f))
        return wrote
    by_year = {}
    for r in rows:
        by_year.setdefault(int(r['year']), []).append(r)
    for yr in sorted(by_year):
        t = json.dumps(by_year[yr], separators=(',', ':'), ensure_ascii=False)
        n = len(t.encode('utf-8'))
        if n > cap:
            raise RuntimeError(f'{fname}: year {yr} alone is {n} bytes, over the {cap} cap; split by geography level too')
        atomic_write_text(os.path.join(target, f'{part_stem}_{yr}.json'), t)
        wrote.append((f'{part_stem}_{yr}.json', len(by_year[yr]), n))
    if not dry_dir:
        for f in (fname, stem + '_suppressed.json'):
            fp = os.path.join(out_dir, f)
            if os.path.exists(fp):
                os.remove(fp)
    return wrote


HARD_LIMIT_BYTES = 25 * 1024 * 1024  # Cloudflare Pages: no deployed file may be larger than this; write_rows_split refuses to write one


def is_suppressed_only(r):
    """Same test as wiring/split-suppressed.mjs: no value, and flagged suppressed or carrying a suppression reason."""
    return r.get('value') is None and (r.get('suppressed') in (True, 1) or bool(r.get('suppression_reason')))


def write_rows_split(out_dir, fname, rows, cap=FILE_CAP_BYTES, dry_dir=None):
    """Write `rows` in the layout wiring/split-suppressed.mjs leaves on disk, so a generator re-run needs no separate split step:
      <name>.json             rows that have a value ('[]' when none)
      <name>_suppressed.json  suppressed-only rows (not written when there are none)
    If either file would be over `cap` bytes (capped at HARD_LIMIT_BYTES) both are written as one pair per year instead:
      <stem>_<year>.json / <stem>_<year>_suppressed.json   (a multi-year name ..._2010_2024 is replaced by the year)
    A name that is already a single year cannot be split further: a file over the cap raises. Every output is built and size-checked in memory first, so a refusal
    writes nothing. Stale files of the other shape (per-year parts, or a single file and its companion) are removed only after every new file is written.
    `dry_dir` redirects the writes (no removals). Returns [(file name, rows, bytes)] for every file written. Reverse: see scripts/data-pull/medicaid/README-split-layout.md."""
    cap = min(cap, HARD_LIMIT_BYTES)
    target = dry_dir or out_dir
    stem = fname[:-5]
    span = re.search(r'_\d{4}_\d{4}$', stem)
    part_stem = stem[:span.start()] if span else stem
    dump = lambda rs: json.dumps(rs, separators=(',', ':'), ensure_ascii=False)
    main_rows = [r for r in rows if not is_suppressed_only(r)]
    comp_rows = [r for r in rows if is_suppressed_only(r)]

    def plan(base, mrows, crows):
        out = [(base + '.json', mrows)]
        if crows:
            out.append((base + '_suppressed.json', crows))
        return [(n, rs, dump(rs)) for n, rs in out]

    outputs = plan(stem, main_rows, comp_rows)
    per_year = False
    if any(len(t.encode('utf-8')) > cap for _, _, t in outputs):
        if not span and re.search(r'_\d{4}$', stem) or not all('year' in r for r in rows):
            big = max(len(t.encode('utf-8')) for _, _, t in outputs)
            raise RuntimeError(f'{fname}: {big} bytes is over the {cap} cap and the name has no year span to split on')
        per_year = True
        outputs = []
        for yr in sorted({int(r['year']) for r in rows}):
            outputs += plan(f'{part_stem}_{yr}', [r for r in main_rows if int(r['year']) == yr], [r for r in comp_rows if int(r['year']) == yr])
        for n, _, t in outputs:
            if len(t.encode('utf-8')) > cap:
                raise RuntimeError(f'{n}: {len(t.encode("utf-8"))} bytes is over the {cap} cap; split by geography level too')
    for n, _, t in outputs:  # defence in depth: never hand Cloudflare a file over its limit, whatever cap was passed
        assert len(t.encode('utf-8')) <= HARD_LIMIT_BYTES, n
    wrote = []
    for n, rs, t in outputs:
        atomic_write_text(os.path.join(target, n), t)
        wrote.append((n, len(rs), len(t.encode('utf-8'))))
    if not dry_dir:
        keep = {n for n, _, _ in outputs}
        stale = []
        if per_year:
            stale += [fname, stem + '_suppressed.json']
        else:
            if not any(n.endswith('_suppressed.json') for n in keep):
                stale.append(stem + '_suppressed.json')
            if span:  # a previous oversized run left per-year parts of this same file: they would duplicate the cells
                stale += [f for f in os.listdir(out_dir) if re.fullmatch(re.escape(part_stem) + r'_\d{4}(?:_suppressed)?\.json', f)]
        for f in stale:
            fp = os.path.join(out_dir, f)
            if f not in keep and os.path.exists(fp):
                os.remove(fp)
    return wrote


def dump_json(path, obj, **kw):
    atomic_write_text(path, json.dumps(obj, **kw))


# ---- statistics ---------------------------------------------------------------------------------------------------
def prop_moe(num_e, num_m, den_e, den_m):
    """Proportion p = num/den and its MOE (Census ACS Handbook ch. 8). Returns (p, moe) as fractions (0-1).
    Proportion formula when the radicand >= 0, ratio formula (plus sign) otherwise."""
    if num_e is None or den_e is None or den_e <= 0:
        return None, None
    p = num_e / den_e
    if num_m is None or den_m is None:
        return p, None
    rad = num_m ** 2 - (p ** 2) * (den_m ** 2)
    if rad < 0:
        rad = num_m ** 2 + (p ** 2) * (den_m ** 2)
    return p, (rad ** 0.5) / den_e


def sum_moe(ms):
    ms = [m for m in ms if m is not None]
    return (sum(m * m for m in ms) ** 0.5) if ms else None


def cv_tier(value, moe, level=1.645):
    """Census-style tier from the coefficient of variation (CV <15% high, 15-30 medium...). Informational only;
    the authoritative classifier is lib/reliability.ts (topic-reliability)."""
    if value is None or moe is None:
        return None
    if value <= 0:
        return 'low'
    cv = (moe / level) / value * 100
    return 'high' if cv < 15 else ('medium' if cv <= 30 else 'low')


# ---- data.medicaid.gov (DKAN) -------------------------------------------------------------------------------------
MCD = 'https://data.medicaid.gov'


def mcd_meta(dataset_id):
    """Metastore record of a dataset (title, modified, distributions)."""
    return http_json(f'{MCD}/api/1/metastore/schemas/dataset/items/{dataset_id}?show-reference-ids=true')


def mcd_query(dataset_id, conditions=None, limit=500, offset=0, properties=None, sort=None):
    """Datastore query via GET. conditions: list of (property, value[, operator]). Returns (results, count)."""
    pu = [f'limit={limit}', f'offset={offset}', 'count=true', 'results=true', 'schema=false', 'keys=true', 'format=json']
    for i, c in enumerate(conditions or []):
        pu.append(f'conditions[{i}][property]={urllib.parse.quote(str(c[0]))}')
        pu.append(f'conditions[{i}][value]={urllib.parse.quote(str(c[1]))}')
        if len(c) > 2:
            pu.append(f'conditions[{i}][operator]={urllib.parse.quote(str(c[2]))}')
    if properties:
        for i, p in enumerate(properties):
            pu.append(f'properties[{i}]={urllib.parse.quote(p)}')
    if sort:
        pu.append(f'sorts[0][property]={urllib.parse.quote(sort)}&sorts[0][order]=asc')
    d = http_json(f'{MCD}/api/1/datastore/query/{dataset_id}/0?' + '&'.join(pu))
    return d.get('results', []), d.get('count')


def mcd_all(dataset_id, conditions=None, page=2000, properties=None):
    out, off = [], 0
    while True:
        res, cnt = mcd_query(dataset_id, conditions, limit=page, offset=off, properties=properties)
        out.extend(res)
        off += page
        if not res or off >= (cnt or 0):
            return out


# ---- staged-row helpers ---------------------------------------------------------------------------------------------------
RACES = {  # site race slug -> label (same convention as the other topic pulls)
    'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American',
    'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other', 'other': 'Other',
}
SUPPRESS_MARKS = {'*', 'ds', 'n/a', 'na', 'nr', 'null', 's', 'dq', '-', '--', 'suppressed', 'data not available'}


def parse_num(v):
    """CMS/Medicaid.gov text -> (float|None, marker|None). Handles '1,234', ' 224 ', '10.0%', '$1.2'; markers such as '*', 'DS', 'N/A' -> (None, marker)."""
    if v is None:
        return None, None
    s = str(v).strip()
    if s == '':
        return None, None
    if s.lower() in SUPPRESS_MARKS:
        return None, s
    t = s.replace(',', '').replace('$', '').replace('%', '').strip()
    try:
        return float(t), None
    except ValueError:
        return None, s


META = {}   # indicator id -> metadata dict (written by build_metadata.py)


MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
ZERO_PCT_MAX_MOE_PTS = 9  # lib/data-standard-constants.json: a percent of exactly 0 with MOE above this many points is "0 +- a lot", not an estimate


def zero_pct_high_moe(value, moe, unit, sup, reason):
    """Data standard section 6 (validator class ZERO_PCT_HIGH_MOE): suppress an exact-0 percent whose MOE exceeds 9 points (reason high_moe, moe kept)."""
    if unit == 'percent' and not sup and value == 0 and isinstance(moe, (int, float)) and moe > ZERO_PCT_MAX_MOE_PTS:
        return None, True, 'high_moe'
    return value, sup, reason


_LABEL_SUBS = [  # long survey names -> compact reader names (the full wording stays in the definition)
    ('CAHPS Health Plan Survey 5.1H - Child Version Including Medicaid and Children with Chronic Conditions Supplemental Items: Ages 0 to 17 (CPC-CH)', 'CAHPS child survey with chronic conditions items: Ages 0 to 17 (CPC-CH)'),
    ('CAHPS Health Plan Survey 5.1H, Adult Version (Medicaid): Age 18 and Older (CPA-AD)', 'CAHPS adult survey: Age 18 and Older (CPA-AD)'),
]


def compact_label(label, limit=140):
    """Reader label, never clipped: apply the fixed shortenings, then (only when still over `limit`) drop a trailing parenthetical that restates the measure (the full text lives in the definition)."""
    for a, b in _LABEL_SUBS:
        label = label.replace(a, b)
    if len(label) > limit:
        m = re.match(r'^(.*?\S) \((?:[^()]*|[^()]*\([^()]*\)[^()]*)\)$', label)  # one trailing (...) with at most one nested pair
        if m and ' (' in label and m.group(1).count('(') == m.group(1).count(')') and len(m.group(1)) >= 30:
            label = m.group(1)
    return label


def label_problems(label):
    """Truncation tells: unbalanced parentheses/brackets, a '...' or ellipsis inside, ends in a dangling joiner or an open parenthesis."""
    out = []
    if label.count('(') != label.count(')') or label.count('[') != label.count(']'):
        out.append('unbalanced')
    if '...' in label or '\u2026' in label:
        out.append('ellipsis')
    if re.search(r'(?:\b(?:of|and|or|the|with|for|to|a|in|who|than|at)|[,:;(\-])\s*$', label, re.I):
        out.append('dangling')
    return out


def reg(id_, label, unit, direction, definition, source, vintage, sub, kind=None, per=None, decimals=None, race_basis='not_applicable', race_note='All races combined.',
        comparable=False, domain='health_insurance', geo_note=None, modeled=False, signed=False):
    kind = kind or ({'count': 'count', 'percent': 'share', 'rate': 'rate', 'usd': 'amount'}.get(unit, 'value'))
    if decimals is None:
        decimals = 0 if unit in ('count', 'usd') else 1
    m = dict(label=label, domain=domain, unit=unit, kind=kind, decimals=decimals, direction=direction, comparableAcrossRaces=comparable, definition=definition,
             source=source, vintage=vintage, subtopic=sub, race_basis=race_basis, race_basis_note=race_note)
    if per:
        m['per'] = per
    if geo_note:
        m['geography_note'] = geo_note
    if modeled:
        m['modeled'] = True
    if signed:
        m['signed'] = True
    META[id_] = m
    return id_


def mkrow(id_, value, year, *, level='state', gid='31', gname='Nebraska', race='all', source='', num=None, den=None, moe=None, suppressed=False, reason=None, flag=None, extra=None):
    m = META[id_]
    row = {'indicator_id': id_, 'indicator': m['label'], 'domain': m['domain'], 'geography_id': gid, 'geography_level': level, 'geography_name': gname,
           'race_group': race, 'raceth_label': RACES[race], 'value': (None if value is None else (int(round(value)) if m['unit'] == 'count' else round(value, 4))),
           'unit': m['unit'], 'year': int(year), 'moe': moe, 'numerator': None if num is None else int(round(num)), 'denominator': None if den is None else int(round(den)),
           'suppressed': bool(suppressed or value is None), 'source': source}
    if row['suppressed']:
        row['suppression_reason'] = reason or 'source_not_published'
    if flag:
        row['quality_flag'] = flag
    if extra:
        row.update(extra)
    per = row.get('period')
    if isinstance(per, str) and re.fullmatch(r'\d{4}-\d{2}', per):  # 'YYYY-MM' reads as a 'YYYY-YY' vintage range to the validator: write the month out
        row['period'] = f"{MONTHS[int(per[5:])]} {per[:4]}"
    return row
