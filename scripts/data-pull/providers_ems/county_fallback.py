"""County for a CMS facility whose own record carries no usable county code (statewide counts must equal the sum of the 93 counties).
Order of evidence, each stronger than the next:
  1. 'pos'        the FIPS county code CMS itself reports for the same certification number (CCN) in any Provider of Services year-end version
  2. 'enrollment' the county of the facility's Medicare enrollment address (geocoded by the Census geocoder, county authoritative)
  3. 'zip'        the county holding the largest part of the facility's ZIP polygon (ZIP5 of the CMS record)
The method used is returned so the report can count it."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from geocode import akey

_CACHE = {}


def _pos():
    if 'pos' not in _CACHE:
        H = json.load(open(os.path.join(c.STAGE, 'pos_hist.json'), encoding='utf-8'))
        out = {}
        for ys in sorted(H, key=int):                       # later years overwrite earlier ones
            for r in H[ys]['rows']:
                if r['STATE_CD'] == 'NE' and (r.get('FIPS_CNTY_CD') or '').strip().isdigit():
                    out[r['PRVDR_NUM']] = '31' + r['FIPS_CNTY_CD'].strip().zfill(3)
        _CACHE['pos'] = out
    return _CACHE['pos']


def _enroll():
    if 'enr' not in _CACHE:
        cms = json.load(open(os.path.join(c.STAGE, 'cms_ne.json'), encoding='utf-8'))['datasets']
        loc = json.load(open(os.path.join(c.STAGE, 'located.json'), encoding='utf-8'))['addr']
        out = {}
        for ds in ('enr_hospice', 'enr_hha', 'enr_snf', 'enr_rhc', 'enr_hospital'):
            for r in cms.get(ds, {}).get('rows', []):
                ccn = r.get('CCN')
                L = loc.get(akey(r.get('ADDRESS LINE 1'), r.get('CITY'), r.get('ZIP CODE')))
                if ccn and L and L.get('county') and L.get('method') == 'geocoder':
                    out[ccn] = L['county']
        _CACHE['enr'] = out
    return _CACHE['enr']


def _zip():
    if 'zip' not in _CACHE:
        _CACHE['zip'] = json.load(open(os.path.join(c.STAGE, 'located.json'), encoding='utf-8'))['zip_county_majority']
    return _CACHE['zip']


def resolve(ccn, zip5, valid):
    """-> (county id or None, method). `valid` is the set of site county ids."""
    for name, d, key in (('pos', _pos(), ccn), ('enrollment', _enroll(), ccn), ('zip', _zip(), (zip5 or '')[:5])):
        cty = d.get(key)
        if cty in valid:
            return cty, name
    return None, 'none'
