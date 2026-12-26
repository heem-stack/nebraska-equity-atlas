"""NPPES (CMS NPI Registry, December 2026 file): NPI-registered providers and provider organisations by primary-taxonomy group and by the
county / ZCTA / place / tract / state of the PRACTICE LOCATION address. Counts + providers per 100,000 residents (all-race ACS population)."""
import json, os, sys, collections
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from framework import *
from catalog import NPI_GROUPS, MH_COMPOSITE, npi_categories
import geo_assign as ga
from geocode import akey

SRC = 'CMS National Plan and Provider Enumeration System (NPPES) NPI Registry, monthly dissemination file (December 2026)'
VINT = 'December 2026 NPPES file (data through 2026-12-13)'
STEM_BY = {'state': 'geo_indicators_providers_ems_npi_supply_statecounty_2026', 'county': 'geo_indicators_providers_ems_npi_supply_statecounty_2026',
           'zcta': 'geo_indicators_providers_ems_npi_supply_zcta_2026', 'place': 'geo_indicators_providers_ems_npi_supply_place_2026', 'tract': 'geo_indicators_providers_ems_npi_supply_tract_2026'}
MIN_POP_SUB = 1000   # sub-county rates need at least this many residents (small areas: patients cross ZIP lines; counts are published instead)


def npi_defs():
    for k, (lab, ent, pref, sub) in NPI_GROUPS.items():
        who = 'providers' if ent == '1' else 'organisations'
        define(f'nea_prov_npi_{k}_count', f'{lab}: NPI-registered, by practice location (count)', 'count', 'count', 0, 'neutral',
               f'Number of active NPI registrants ({"individual (NPI-1)" if ent=="1" else "organisation (NPI-2)"}) whose primary taxonomy is in the group "{lab}" '
               f'(NUCC taxonomy code prefix {", ".join(pref)}) and whose business PRACTICE LOCATION address is in the area. A registrant counts once, in the group of its primary taxonomy. '
               'The registry lists everyone who obtained an NPI, including people who no longer practise or work part-time, so counts overstate active full-time supply; '
               'groups overlap (physicians contain primary care physicians).', SRC, VINT, sub, race_basis='not_applicable', measure_type='count',
               extra={'geo_method_note': 'county and tract from the Census geocoder match of the practice address; ZIP code used when the address did not match'})
        define(f'nea_prov_npi_{k}_per100k', f'{lab} per 100,000 residents (NPI registry)', 'rate', 'rate', 1, 'higher_better',
               f'NPI-registered {who} in the group "{lab}" per 100,000 residents of the area (all races; ACS 5-year 2020-2024 total population). '
               'A supply measure of where providers practise, not a rate for any racial group and not a measure of whether residents can reach or afford care. '
               'Rates for ZIP codes, places and tracts are published only where the area has at least 1,000 residents.', SRC, VINT, sub, per='per 100,000 residents',
               measure_type='rate', estimate_type='complete count over a population estimate',
               extra={'quality_note': 'numerator is an exact administrative count; the denominator is an ACS estimate (its margin of error is carried as denominator_moe)'})
    define('nea_prov_npi_mental_health_providers_count', 'Mental health providers (psychiatrists, psychologists, social workers, counselors, family therapists): NPI-registered, by practice location (count)',
           'count', 'count', 0, 'neutral', 'Sum of the NPI groups psychiatrists, psychologists, clinical and other social workers, counselors and marriage and family therapists (each registrant counted once, by primary taxonomy). '
           'Similar to the County Health Rankings mental health provider definition, which also adds psychiatric nurse practitioners.', SRC, VINT, 'behavioral_health', measure_type='count')
    define('nea_prov_npi_mental_health_providers_per100k', 'Mental health providers per 100,000 residents (NPI registry)', 'rate', 'rate', 1, 'higher_better',
           'Mental health providers (psychiatrists, psychologists, social workers, counselors, family therapists) with an NPI per 100,000 residents of the area (all races).', SRC, VINT, 'behavioral_health',
           per='per 100,000 residents', measure_type='rate', estimate_type='complete count over a population estimate')


def build():
    G = Geo()
    loc = json.load(open(os.path.join(c.STAGE, 'located.json'), encoding='utf-8'))['addr']
    recs = [json.loads(l) for l in open(os.path.join(c.STAGE, 'nppes_ne.jsonl'), encoding='utf-8')]
    npi_defs()
    cnt = collections.defaultdict(collections.Counter)    # group key -> Counter('level:id')
    meth = collections.Counter()
    assigned = {}
    npi_geo = {}
    for r in recs:
        L = loc.get(akey(r['a1'], r['city'], r['zip'])) or {}
        gids = G.geo_of(L)
        npi_geo[r['npi']] = gids
        cats = npi_categories(r)
        if not cats:
            continue
        if set(cats) & set(MH_COMPOSITE):
            cats = cats + ['mental_health_providers']
        meth[L.get('method', 'none')] += 1
        assigned[r['npi']] = {'cats': cats, 'geo': gids, 'lon': L.get('lon'), 'lat': L.get('lat'), 'ent': r['ent'], 'method': L.get('method', 'none')}
        for k in cats:
            for lvl, g in gids.items():
                cnt[k][f'{lvl}:{g}'] += 1
    keys = list(NPI_GROUPS) + ['mental_health_providers']
    for k in keys:
        ci, ri = f'nea_prov_npi_{k}_count', f'nea_prov_npi_{k}_per100k'
        for lvl in G.levels:
            for g in G.ids[lvl]:
                count = cnt[k].get(f'{lvl}:{g}', 0)
                emit(STEM_BY[lvl], ci, g, lvl, G.name[lvl][g], count)
                pe, pm = G.pop_of(lvl, g)
                if pe is None or pe <= 0:
                    continue
                if lvl in ('zcta', 'place', 'tract') and pe < MIN_POP_SUB:
                    continue
                emit(STEM_BY[lvl], ri, g, lvl, G.name[lvl][g], rate100k(count, pe), numerator=count, denominator=pe, denominator_moe=pm,
                     quality_flag='complete_count_over_acs_population')
    return recs, cnt, assigned, meth, G, npi_geo


if __name__ == '__main__':
    recs, cnt, assigned, meth, G, npi_geo = build()
    print('records', len(recs), 'grouped', len(assigned), dict(meth), 'rows', sum(len(v) for v in ROWS.values()))
