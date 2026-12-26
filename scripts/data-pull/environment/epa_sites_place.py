"""Place assignment for Superfund sites whose coordinates are too coarse to trust (EPA lists most National Priorities List sites with a stated
accuracy of 17-35 km or "unknown", so a point-in-polygon test alone cannot place them).

Rule (per site, applied only when the point was rejected by epa_geo.good_point):
  city place   = the Nebraska place whose name equals the site's own city field (CIMC CITY_NAME), when exactly one place has that name
  point place  = the Census place polygon that contains the published point (None when the point is in no place)
  * both exist and are the same place  -> the site is counted in that place (two independent weak signals agree)
  * otherwise (they differ, or one is missing but the other is a place) -> the site CANNOT be placed with confidence: it is counted nowhere and the
    candidate places (city place, point place) are returned as 'uncertain', so their Superfund values are published empty with a reason, not as 0
  * neither exists (a city the place list does not contain and a point outside every place) -> the site belongs to no listed place; nothing to flag.
Sites with a trusted point keep the point assignment (unchanged)."""
import re

UNCERTAIN_REASON = 'site_location_uncertain'
SF_MEASURES = ('sf_npl_final', 'sf_npl_proposed', 'sf_npl_deleted', 'sf_non_npl', 'sf_all')
COARSE_FLAG = 'coordinate_precision_too_low_for_tract_place'


def norm_city(s):
    return re.sub(r'[^a-z]', '', (s or '').lower())


def city_index(place_by_fips):
    """normalized place name -> place_fips, only for names that identify exactly one place."""
    seen = {}
    for fips, b in place_by_fips.items():
        seen.setdefault(norm_city(b['name']), []).append(fips)
    return {k: v[0] for k, v in seen.items() if len(v) == 1 and k}


def decide(city_fips, point_fips):
    """-> (placed_fips or None, uncertain_candidates set of fips)."""
    if city_fips and point_fips and city_fips == point_fips:
        return city_fips, set()
    cands = {x for x in (city_fips, point_fips) if x}
    return None, cands


def assign_superfund_places(recs, geo, cidx):
    """Mutates recs (CIMC records carrying 'city'): sets r['place_sf'] (place_id or None), r['sf_uncertain'] (list of place_ids).
    Returns {'placed': n, 'uncertain_sites': n, 'by_site': [...]} for the report."""
    out = {'placed': 0, 'uncertain_sites': 0, 'trusted': 0, 'by_site': []}
    for r in recs:
        if r.get('src') != 'cimc' or not any(r['meas'].get(m) for m in SF_MEASURES):
            continue
        r['place_sf'], r['sf_uncertain'] = r['place'], []
        if r['place'] or COARSE_FLAG not in r['flags']:
            out['trusted'] += 1 if r['place'] else 0
            continue
        pt = geo.valid_point(r['lat'], r['lon'])
        point_fips = geo.pl.find(*pt) if pt else None
        city_fips = cidx.get(norm_city(r.get('city')))
        fips, cands = decide(city_fips, point_fips)
        ids = lambda xs: sorted(geo.place_by_fips[x]['city_id'] for x in xs if x in geo.place_by_fips)  # noqa: E731
        if fips:
            r['place_sf'] = geo.place_by_fips[fips]['city_id'] if fips in geo.place_by_fips else None
            out['placed'] += 1
            how = 'placed'
        else:
            r['sf_uncertain'] = ids(cands)
            out['uncertain_sites'] += 1 if cands else 0
            how = 'uncertain' if cands else 'no_listed_place'
        out['by_site'].append({'id': r['id'], 'name': r['name'], 'city': r.get('city'), 'city_place': ids([city_fips]) if city_fips else [], 'point_place': ids([point_fips]) if point_fips else [],
                               'result': how, 'place': r['place_sf'], 'uncertain': r['sf_uncertain'], 'measures': sorted(m for m in SF_MEASURES if r['meas'].get(m))})
    return out


def uncertain_by_measure(recs):
    """measure -> set of place_ids whose value for that measure is unreliable because a candidate site could not be placed."""
    u = {m: set() for m in SF_MEASURES}
    for r in recs:
        for g in r.get('sf_uncertain') or []:
            for m in SF_MEASURES:
                if r['meas'].get(m):
                    u[m].add(g)
    return u
