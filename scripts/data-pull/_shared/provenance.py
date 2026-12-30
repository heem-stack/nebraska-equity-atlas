"""Python twin of scripts/data-pull/_shared/provenance.mjs and recipe-core.mjs (the breadcrumb contract).

A pull script calls `Provenance.record(...)` once per origin request. One line is appended to a provenance file kept outside public/data and
outside the shards: the key-free request, the vintage, the fetch time, a fingerprint of the response and the recipe id of the series.

    import sys; sys.path.insert(0, '<repo>/scripts/data-pull/_shared')
    from provenance import define_recipe, Provenance
    recipe = define_recipe({...})                        # validated; carries recipe_id (identical to the Node twin's id for the same body)
    prov = Provenance(recipes=[recipe], script='scripts/data-pull/x/pull.py')
    prov.record(url=url_with_key, vintage=2024, status=200, body=raw_bytes, rows=n)   # the key is stripped here, before anything is written

Same files, same hashing, same canonical JSON as the Node twin (tested for parity in __tests__/source-verify-provenance.test.ts).
Standard library only; safe under `python -I`.
"""
import datetime
import gzip
import hashlib
import json
import os
import re

_HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(_HERE, 'recipe-contract.json'), encoding='utf-8') as _f:
    CONTRACT = json.load(_f)
CONTRACT_VERSION = CONTRACT['contract_version']
EXEMPTION_REASONS = list(CONTRACT['exemption_reasons'])
TRANSFORM_IDS = list(CONTRACT['transform_ids'])
RECIPE_REQUIRED = list(CONTRACT['required'])
RECORD_VERSION = 1
DEFAULT_PROVENANCE_DIR = os.path.normpath(os.path.join(_HERE, '..', 'provenance'))

_CRED = r'(?:api_?key|key|registrationkey|userid|user_id|token|apikey|x-api-key)=[^&#\s"\']*'
_SECRET_PARAMS = re.compile(r'([?&])' + _CRED, re.I)
_CRED_ANY = re.compile(r'(?:^|[?&])' + _CRED, re.I)


def strip_credentials(u):
    t = _SECRET_PARAMS.sub(r'\1', str(u))
    t = t.replace('?&', '?')
    t = re.sub(r'&&+', '&', t)
    return re.sub(r'[?&]$', '', t)


def has_credential(u):
    return bool(_CRED_ANY.search(str(u)))


def canonicalize(v):
    """Same bytes as recipe-core.mjs canonicalize(): sorted keys, no whitespace, non-ASCII kept raw, no floats inside recipes."""
    return json.dumps(v, sort_keys=True, separators=(',', ':'), ensure_ascii=False)


def sha256(x):
    return hashlib.sha256(x if isinstance(x, (bytes, bytearray)) else str(x).encode('utf-8')).hexdigest()


def recipe_id(body):
    rest = {k: v for k, v in body.items() if k != 'recipe_id'}
    return 'rcp_' + sha256(canonicalize(rest))[:16]


def fingerprint(body):
    return sha256(body if isinstance(body, (bytes, bytearray)) else str(body))


def request_key(url):
    return sha256(strip_credentials(url))


def _get(o, path):
    for k in path.split('.'):
        if not isinstance(o, dict) or k not in o:
            return None
        o = o[k]
    return o


def validate_recipe(r):
    errs = []
    if not isinstance(r, dict):
        return ['recipe is not an object']
    if r.get('contract_version') != CONTRACT_VERSION:
        errs.append('contract_version must be %s' % CONTRACT_VERSION)
    if not r.get('series_id') or not isinstance(r.get('series_id'), str):
        errs.append('series_id missing')
    ex = r.get('exemption')
    if ex:
        if ex.get('reason') not in EXEMPTION_REASONS:
            errs.append('exemption.reason must be one of ' + ', '.join(EXEMPTION_REASONS))
        if len(str(ex.get('note') or '')) < 10:
            errs.append('exemption.note (10+ characters) missing')
        if not _get(r, 'source.system'):
            errs.append('source.system missing')
        return errs
    for p in RECIPE_REQUIRED:
        v = _get(r, p)
        if v is None or v == '' or (isinstance(v, list) and not v):
            errs.append(p + ' missing')
    t = _get(r, 'request.template')
    if isinstance(t, str) and has_credential(t):
        errs.append('request.template carries a credential parameter (templates are key-free; the key is read in-process by NAME)')
    tid = _get(r, 'transform.id')
    if tid and tid not in TRANSFORM_IDS:
        errs.append('transform.id %s is not one of %s' % (tid, ', '.join(TRANSFORM_IDS)))
    if r.get('recipe_id') and r['recipe_id'] != recipe_id(r):
        errs.append('recipe_id does not match the recipe body (stale or hand-edited)')
    return errs


def define_recipe(body):
    b = dict(contract_version=CONTRACT_VERSION)
    b.update(body)
    errs = validate_recipe(b)
    if errs:
        raise ValueError('invalid recipe for %s: %s' % (b.get('series_id', '?'), '; '.join(errs)))
    b['recipe_id'] = recipe_id(b)
    return b


def _safe(s):
    return re.sub(r'[^A-Za-z0-9._-]+', '_', str(s))


def build_record(recipes, script, run_id, url, vintage, status, body, rows=None, series_ids=None, now=None):
    key_free = strip_credentials(url)
    if has_credential(key_free):
        raise ValueError('provenance: the request still carries a credential after stripping; refusing to record it')
    b = body if body is not None else ''
    raw = b if isinstance(b, (bytes, bytearray)) else str(b).encode('utf-8')
    now = now or datetime.datetime.now(datetime.timezone.utc)
    return {
        'record_version': RECORD_VERSION, 'contract_version': CONTRACT_VERSION,
        'recipe_ids': [r['recipe_id'] for r in recipes], 'series_ids': series_ids or [r['series_id'] for r in recipes],
        'source_system': (recipes[0].get('source') or {}).get('system', 'unknown') if recipes else 'unknown',
        'request': key_free, 'request_key': request_key(url), 'vintage': str(vintage),
        'fetched_at': now.strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (now.microsecond // 1000),
        'http_status': status, 'response_sha256': sha256(raw), 'response_bytes': len(raw), 'row_count': rows,
        'script': script, 'run_id': run_id,
    }


class Provenance:
    def __init__(self, recipes=None, recipe=None, script=None, directory=None, run_id=None):
        self.recipes = list(recipes or ([recipe] if recipe else []))
        for r in self.recipes:
            errs = validate_recipe(r)
            if errs:
                raise ValueError('provenance: invalid recipe %s: %s' % (r.get('series_id'), '; '.join(errs)))
            if not r.get('recipe_id'):
                raise ValueError('provenance: recipe %s has no recipe_id (use define_recipe)' % r.get('series_id'))
        self.dir = directory or os.environ.get('NEA_PROVENANCE_DIR') or DEFAULT_PROVENANCE_DIR
        self.script = script
        self.run_id = run_id or datetime.datetime.now(datetime.timezone.utc).isoformat()
        self._seen = {}

    def _load_seen(self, f):
        if f in self._seen:
            return self._seen[f]
        s = set()
        if os.path.exists(f):
            with open(f, encoding='utf-8') as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        j = json.loads(line)
                        s.add(j['request_key'] + '|' + j['response_sha256'])
                    except Exception:
                        pass
        self._seen[f] = s
        return s

    def record(self, url, vintage, status=200, body=None, rows=None, series_ids=None):
        rec = build_record(self.recipes, self.script, self.run_id, url, vintage, status, body, rows, series_ids)
        f = os.path.join(self.dir, _safe(rec['source_system']), _safe(rec['vintage']) + '.jsonl')
        seen = self._load_seen(f)
        k = rec['request_key'] + '|' + rec['response_sha256']
        if k in seen:
            return {'written': False, 'record': rec, 'file': f}
        os.makedirs(os.path.dirname(f), exist_ok=True)
        with open(f, 'a', encoding='utf-8', newline='\n') as fh:
            fh.write(json.dumps(rec, ensure_ascii=False, separators=(',', ':')) + '\n')
        seen.add(k)
        arch = os.environ.get('NEA_RAW_ARCHIVE_DIR')
        if arch and body is not None:
            af = os.path.join(arch, _safe(rec['source_system']), _safe(rec['vintage']), rec['request_key'] + '.json.gz')
            if not os.path.exists(af):
                os.makedirs(os.path.dirname(af), exist_ok=True)
                with gzip.open(af, 'wb') as gz:
                    gz.write(body if isinstance(body, (bytes, bytearray)) else str(body).encode('utf-8'))
        return {'written': True, 'record': rec, 'file': f}


def read_provenance(source, vintage=None, directory=None):
    root = directory or os.environ.get('NEA_PROVENANCE_DIR') or DEFAULT_PROVENANCE_DIR
    d = os.path.join(root, _safe(source))
    if not os.path.isdir(d):
        return []
    out = []
    for name in sorted(os.listdir(d)):
        if not name.endswith('.jsonl'):
            continue
        if vintage is not None and name != _safe(vintage) + '.jsonl':
            continue
        with open(os.path.join(d, name), encoding='utf-8') as fh:
            for line in fh:
                line = line.strip()
                if line:
                    try:
                        out.append(json.loads(line))
                    except Exception:
                        pass
    return out
