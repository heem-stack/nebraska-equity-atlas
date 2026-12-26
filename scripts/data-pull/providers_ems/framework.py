"""Row/metadata framework for the providers-ems staging build (shared by build_*.py)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c

SNAP_YEAR = 2026           # snapshot year of the registry files (NPPES December 2026 file, HRSA/CMS downloads of 2026-12-23/24)
DOMAIN = 'health'
RACES = [('all', 'All'), ('white', 'White'), ('black', 'Black'), ('hispanic', 'Latino'), ('asian', 'Asian American'),
         ('aian', 'Native American'), ('nhpi', 'Pacific Islander'), ('multiracial', 'Mixed/other'), ('other', 'Other')]
RACE_LABEL = dict(RACES)
ALL = ('all', 'All')
META = {}      # indicator_id -> registry metadata
ROWS = {}      # output file stem -> list of rows


def load_pop():
    d = json.load(open(os.path.join(c.STAGE, 'pop.json'), encoding='utf-8'))
    return d['pop'], d['vintage']


def define(ind, label, unit, kind, decimals, direction, definition, source, vintage, sub, per=None, race_basis='not_applicable',
           race_note='Supply or access measure of the place where providers practise. No public source publishes the race of a provider, so this is NOT a race-specific rate.',
           comparable=False, estimate_type='administrative count', measure_type=None, extra=None):
    mt = measure_type or ('count' if kind == 'count' else 'rate' if kind == 'rate' else 'share' if kind == 'share' else 'descriptive')
    m = {'label': label, 'domain': DOMAIN, 'subtopic': sub, 'unit': unit, 'kind': kind, 'decimals': decimals, 'direction': direction,
         'comparableAcrossRaces': comparable, 'definition': definition, 'source': source, 'vintage': vintage,
         'race_basis': race_basis, 'race_basis_note': race_note, 'estimate_type': estimate_type, 'measureType': mt}
    if per:
        m['per'] = per; m['unitLabel'] = per
    if extra:
        m.update(extra)
    if ind in META and META[ind]['label'] != label:
        raise SystemExit('indicator id reused with another label: ' + ind)
    META[ind] = m


def emit(stem, ind, gid, glevel, gname, value, year=SNAP_YEAR, race=ALL, suppressed=False, reason=None, source_tag=None, **extra):
    m = META[ind]
    r = {'indicator_id': ind, 'indicator': m['label'], 'domain': DOMAIN, 'geography_id': gid, 'geography_level': glevel,
         'race_group': race[0], 'raceth_label': race[1], 'value': None if suppressed else value, 'unit': m['unit'], 'year': year,
         'suppressed': bool(suppressed), 'source': source_tag or m['source']}
    if gname is not None:
        r['geography_name'] = gname
    if suppressed:
        r['suppression_reason'] = reason
    for k, v in extra.items():
        if v is not None:
            r[k] = v
    ROWS.setdefault(stem, []).append(r)
    return r


def rate100k(count, pop):
    return count / pop * 100000.0 if pop and pop > 0 else None


class Geo:
    """Site geographies that get rows, with names and ACS population (total and by race, estimate + MOE) from stage/pop.json."""
    def __init__(self):
        import geo_assign as ga
        self.S = ga.site_ids()
        self.pop, self.popv = load_pop()
        S, pop = self.S, self.pop
        self.cid_of_fips = S['place_by_fips']
        self.fips_of_cid = {v: k for k, v in S['place_by_fips'].items()}
        self.levels = ['state', 'county', 'zcta', 'place', 'tract']
        self.ids = {'state': ['31'], 'county': sorted(S['county']), 'zcta': sorted(S['zcta']),
                    'place': sorted(cid for f, cid in S['place_by_fips'].items() if f in pop['place']),
                    'tract': sorted(g for g in S['tract'] if g in pop['tract'])}
        self.name = {'state': {'31': 'Nebraska'}, 'county': {g: pop['county'][g]['_name'] for g in self.ids['county']},
                     'zcta': {g: None for g in self.ids['zcta']}, 'place': {cid: cid[5:] for cid in self.ids['place']},
                     'tract': {g: pop['tract'][g]['_name'] for g in self.ids['tract']}}

    def popkey(self, lvl, gid):
        return self.fips_of_cid[gid] if lvl == 'place' else gid

    def pop_of(self, lvl, gid, race='all'):
        r = self.pop[lvl if lvl != 'state' else 'state'].get(self.popkey(lvl, gid), {}).get(race)
        return (r[0], r[1]) if r else (None, None)

    def geo_of(self, loc):
        """loc dict from located.json -> {level: id} for the levels the site has."""
        S = self.S
        o = {'state': '31'}
        if loc.get('county') in S['county']:
            o['county'] = loc['county']
        if loc.get('zcta') in S['zcta']:
            o['zcta'] = loc['zcta']
        if loc.get('tract') in S['tract']:
            o['tract'] = loc['tract']
        pf = loc.get('place_fips')
        if pf and pf in S['place_by_fips']:
            o['place'] = S['place_by_fips'][pf]
        return o
