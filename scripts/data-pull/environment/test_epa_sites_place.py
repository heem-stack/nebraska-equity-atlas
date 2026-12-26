"""Fixture tests (no network) for the Superfund place assignment: city field + point must agree, otherwise the place value is withheld."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from epa_sites_place import COARSE_FLAG, assign_superfund_places, city_index, decide, norm_city, uncertain_by_measure  # noqa: E402

PLACES = {'3100001': {'name': 'Hastings', 'city_id': 'City:Hastings'}, '3100002': {'name': 'Grand Island', 'city_id': 'City:Grand Island'},
          '3100003': {'name': 'Valley', 'city_id': 'City:Valley'}, '3100004': {'name': 'Twin', 'city_id': 'City:Twin'}, '3100005': {'name': 'Twin', 'city_id': 'Village:Twin'}}


class FakeIndex:
    def __init__(self, hits):
        self.hits = hits

    def find(self, lon, lat):
        return self.hits.get((lon, lat))


class FakeGeo:
    place_by_fips = PLACES

    def __init__(self, hits):
        self.pl = FakeIndex(hits)

    @staticmethod
    def valid_point(lat, lon):
        return (float(lon), float(lat)) if lat and lon else None


def site(i, name, city, lat, lon, meas, place=None, coarse=True):
    return {'src': 'cimc', 'id': i, 'name': name, 'city': city, 'lat': lat, 'lon': lon, 'meas': meas, 'place': place, 'flags': [COARSE_FLAG] if coarse else []}


class PlaceTests(unittest.TestCase):
    def test_city_names_normalised_and_duplicates_dropped(self):
        self.assertEqual(norm_city('GRAND ISLAND'), 'grandisland')
        idx = city_index(PLACES)
        self.assertEqual(idx['hastings'], '3100001')
        self.assertNotIn('twin', idx)  # two places share the name: no unique match

    def test_decide(self):
        self.assertEqual(decide('A', 'A'), ('A', set()))
        self.assertEqual(decide('A', 'B'), (None, {'A', 'B'}))
        self.assertEqual(decide('A', None), (None, {'A'}))
        self.assertEqual(decide(None, 'B'), (None, {'B'}))
        self.assertEqual(decide(None, None), (None, set()))

    def test_agreeing_point_places_the_site(self):
        geo = FakeGeo({(-98.38, 40.58): '3100001'})
        r = site('1', 'HASTINGS GROUND WATER', 'HASTINGS', 40.58, -98.38, {'sf_npl_final': 1, 'sf_all': 1})
        out = assign_superfund_places([r], geo, city_index(PLACES))
        self.assertEqual((r['place_sf'], r['sf_uncertain'], out['placed']), ('City:Hastings', [], 1))

    def test_disagreeing_or_missing_point_withholds_the_place(self):
        geo = FakeGeo({})  # point inside no place (Cornhusker-style: city says Grand Island, point is rural)
        r = site('2', 'CORNHUSKER AAP', 'GRAND ISLAND', 40.92, -98.49, {'sf_npl_final': 1, 'sf_all': 1})
        assign_superfund_places([r], geo, city_index(PLACES))
        self.assertIsNone(r['place_sf'])
        self.assertEqual(r['sf_uncertain'], ['City:Grand Island'])
        unc = uncertain_by_measure([r])
        self.assertEqual(unc['sf_npl_final'], {'City:Grand Island'})
        self.assertEqual(unc['sf_non_npl'], set())  # a NPL site does not make the non-NPL count uncertain

    def test_point_in_other_place_makes_both_uncertain(self):
        geo = FakeGeo({(-98.0, 41.0): '3100003'})
        r = site('3', 'SOME SITE', 'HASTINGS', 41.0, -98.0, {'sf_non_npl': 1, 'sf_all': 1})
        assign_superfund_places([r], geo, city_index(PLACES))
        self.assertEqual(sorted(r['sf_uncertain']), ['City:Hastings', 'City:Valley'])

    def test_trusted_point_is_left_alone(self):
        r = site('4', 'PRECISE', 'VALLEY', 41.3, -96.3, {'sf_non_npl': 1, 'sf_all': 1}, place='City:Valley', coarse=False)
        assign_superfund_places([r], FakeGeo({}), city_index(PLACES))
        self.assertEqual((r['place_sf'], r['sf_uncertain']), ('City:Valley', []))

    def test_non_superfund_record_ignored(self):
        r = site('5', 'BROWNFIELD', 'HASTINGS', 40.5, -98.3, {'bf_properties': 1})
        out = assign_superfund_places([r], FakeGeo({}), city_index(PLACES))
        self.assertNotIn('place_sf', r)
        self.assertEqual(out['by_site'], [])


if __name__ == '__main__':
    unittest.main()
