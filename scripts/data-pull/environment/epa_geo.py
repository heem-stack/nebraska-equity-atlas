"""Geography assignment for EPA facility/site points (pure Python).

* TRACT and PLACE: point-in-polygon against the official Census TIGER 2020 shapefiles (tl_2020_31_tract.zip, tl_2020_31_place.zip), parsed only
  (never executed) from a zip kept in the scratch folder. Even-odd ray casting over every ring of a shape (outer rings and holes), bounding-box
  grid index. A point exactly on an edge may fall in either neighbour; EPA coordinates are rarely that precise.
* COUNTY: the county of the tract the point falls in; when a point has no tract (missing, out-of-state or too-imprecise coordinates) the county FIPS
  published by the source is used (never inferred from a city name) and the facility is flagged.
* ZCTA: ONLY from the facility's mailing/street ZIP, and only when that ZIP is a ZCTA id in geo_crosswalk.json. It is the ZIP code, not a point-in-ZCTA
  test, and says so in the metadata.
* PLACE id: TIGER place GEOID -> 'City:<Name>' through geo_place_bridge.json; a place missing from the bridge keeps no place assignment.
"""
import json
import os
import sys
import zipfile
import io

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, SCRATCH  # noqa: E402

TIGER_DIR = os.path.join(SCRATCH, 'tiger')
TRACT_ZIP = os.path.join(TIGER_DIR, 'tl_2020_31_tract.zip')
PLACE_ZIP = os.path.join(TIGER_DIR, 'tl_2020_31_place.zip')
NE_BBOX = (-104.06, 39.99, -95.30, 43.01)  # Nebraska extent, with a small margin


class PolyIndex:
    """Polygons keyed by id with bbox grid lookup. polys: {id: [ring, ring, ...]} each ring a list of (x, y)."""

    def __init__(self, polys, cell=0.25):
        self.cell = cell
        self.shapes = {}
        self.grid = {}
        for pid, rings in polys.items():
            xs = [p[0] for r in rings for p in r]
            ys = [p[1] for r in rings for p in r]
            bb = (min(xs), min(ys), max(xs), max(ys))
            self.shapes[pid] = (bb, rings)
            for gx in range(int(bb[0] // cell), int(bb[2] // cell) + 1):
                for gy in range(int(bb[1] // cell), int(bb[3] // cell) + 1):
                    self.grid.setdefault((gx, gy), []).append(pid)

    @staticmethod
    def inside(x, y, rings):
        """Even-odd rule across all rings (outer boundaries and holes of one shape)."""
        c = False
        for ring in rings:
            n = len(ring)
            j = n - 1
            for i in range(n):
                xi, yi = ring[i]
                xj, yj = ring[j]
                if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                    c = not c
                j = i
        return c

    def find(self, x, y):
        """id of the polygon containing (x=lon, y=lat), or None. Lowest id wins on the (rare) edge tie, deterministic."""
        hit = []
        for pid in self.grid.get((int(x // self.cell), int(y // self.cell)), ()):
            bb, rings = self.shapes[pid]
            if bb[0] <= x <= bb[2] and bb[1] <= y <= bb[3] and self.inside(x, y, rings):
                hit.append(pid)
        return min(hit) if hit else None


def read_shapes(zip_path, idfield='GEOID'):
    """{GEOID: rings} from a TIGER zip (parse only). Needs pyshp (import shapefile); falls back to a minimal .shp/.dbf reader."""
    z = zipfile.ZipFile(zip_path)
    base = [n for n in z.namelist() if n.lower().endswith('.shp')][0][:-4]
    shp, dbf = io.BytesIO(z.read(base + '.shp')), io.BytesIO(z.read(base + '.dbf'))
    try:
        import shapefile  # pyshp
        r = shapefile.Reader(shp=shp, dbf=dbf)
        names = [f[0] for f in r.fields[1:]]
        gi = names.index(idfield)
        out = {}
        for sr in r.iterShapeRecords():
            pts = sr.shape.points
            parts = list(sr.shape.parts) + [len(pts)]
            out[sr.record[gi]] = [pts[parts[k]:parts[k + 1]] for k in range(len(parts) - 1)]
        return out
    except ImportError:
        return _mini_reader(shp.getvalue(), dbf.getvalue(), idfield)


def _mini_reader(shp, dbf, idfield):
    import struct
    # DBF
    nrec, hlen, rlen = struct.unpack('<xxxxIHH', dbf[:12])
    fields, off = [], 32
    while dbf[off] != 0x0D:
        name = dbf[off:off + 11].split(b'\0')[0].decode('ascii')
        flen = dbf[off + 16]
        fields.append((name, flen))
        off += 32
    recs = []
    for i in range(nrec):
        rec = dbf[hlen + i * rlen:hlen + (i + 1) * rlen]
        p, row = 1, {}
        for name, flen in fields:
            row[name] = rec[p:p + flen].decode('latin-1').strip()
            p += flen
        recs.append(row)
    # SHP (polygon records, type 5)
    out, pos, i = {}, 100, 0
    while pos < len(shp):
        clen = struct.unpack('>I', shp[pos + 4:pos + 8])[0] * 2
        body = shp[pos + 8:pos + 8 + clen]
        pos += 8 + clen
        st = struct.unpack('<I', body[:4])[0]
        if st == 0:
            i += 1
            continue
        nparts, npts = struct.unpack('<II', body[36:44])
        parts = list(struct.unpack('<%dI' % nparts, body[44:44 + 4 * nparts])) + [npts]
        pts = struct.unpack('<%dd' % (2 * npts), body[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
        pts = [(pts[2 * k], pts[2 * k + 1]) for k in range(npts)]
        out[recs[i][idfield]] = [pts[parts[k]:parts[k + 1]] for k in range(nparts)]
        i += 1
    return out


_IDX = {}


def tract_index():
    if 'tract' not in _IDX:
        _IDX['tract'] = PolyIndex(read_shapes(TRACT_ZIP))
    return _IDX['tract']


def place_index():
    if 'place' not in _IDX:
        _IDX['place'] = PolyIndex(read_shapes(PLACE_ZIP))
    return _IDX['place']


POOR_METHODS = {'state centroid', 'county centroid', 'zip code centroid', 'zip code-centroid', 'place name centroid', 'unknown', ''}
MAX_ACCURACY_M = 100.0


def good_point(method, accuracy):
    """True when an EPA facility coordinate is precise enough to assign a census tract / place: not a state, county, ZIP or place-name centroid
    and a stated accuracy of at most 100 m (a tract is often under 1 km across, so a coarser point can cross a tract, place or even county line). Coordinates failing this still get a county and a ZIP/ZCTA but NO tract or place."""
    if (method or '').strip().lower() in POOR_METHODS:
        return False
    try:
        return float(accuracy) <= MAX_ACCURACY_M
    except (TypeError, ValueError):
        return False


def load_json(name):
    return json.load(open(os.path.join(OUT, name), encoding='utf-8-sig'))


class Geo:
    """Facility -> (tract, county, place, zcta) assignment with provenance flags."""

    def __init__(self):
        cw = load_json('geo_crosswalk.json')
        self.zcta_ids = {x['geography_id'] for x in cw if x['geography_type'] == 'zcta'}
        self.tract_ids = {x['geography_id'] for x in cw if x['geography_type'] == 'tract'}
        self.counties = {x['geography_id']: x['name'] for x in cw if x['geography_type'] == 'county'}
        br = load_json('geo_place_bridge.json')
        self.place_by_fips = {b['place_fips']: b for b in br}
        self.tr, self.pl = tract_index(), place_index()

    @staticmethod
    def valid_point(lat, lon):
        try:
            lat, lon = float(lat), float(lon)
        except (TypeError, ValueError):
            return None
        if not (NE_BBOX[0] <= lon <= NE_BBOX[2] and NE_BBOX[1] <= lat <= NE_BBOX[3]):
            return None
        return lon, lat

    def zcta_from_zip(self, z):
        z = (z or '').strip()[:5]
        return z if z in self.zcta_ids else None

    def assign(self, lat, lon, zipcode=None, src_county_fips=None, use_point=True):
        """Returns dict: tract (11-digit or None), county (5-digit or None), place_fips, place_id ('City:<Name>' or None),
        zcta, flags (list of strings)."""
        flags = []
        pt = self.valid_point(lat, lon)
        tract = place = None
        if not use_point:
            pt = None
            flags.append('coordinate_precision_too_low_for_tract_place')
        if pt:
            tract = self.tr.find(*pt)
            place = self.pl.find(*pt)
            if tract is None:
                flags.append('point_outside_ne_tracts')
        elif use_point:
            flags.append('no_valid_coordinates')
        county = tract[:5] if tract else None
        if county is None and src_county_fips and src_county_fips in self.counties:
            county = src_county_fips
            flags.append('county_from_source_field')
        elif tract and src_county_fips and src_county_fips != county and src_county_fips in self.counties:
            flags.append('source_county_differs')
        pid = None
        if place:
            b = self.place_by_fips.get(place)
            pid = b['city_id'] if b else None
            if b is None:
                flags.append('place_not_in_bridge')
        tract_ok = tract if (tract and tract in self.tract_ids) else None
        if tract and not tract_ok:
            flags.append('tract_not_in_crosswalk')
        return {'tract': tract_ok, 'tract_raw': tract, 'county': county, 'place_fips': place, 'place_id': pid,
                'zcta': self.zcta_from_zip(zipcode), 'flags': flags}
