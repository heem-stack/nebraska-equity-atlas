"""Back-fill the ACS disability series to 2010 (user directive 2026-12-24: newest first, then every earlier vintage back to 2010).

Part 1 (tables): the 89 ids of acs_pull.py for every 5-year vintage that acs_pull.py did not stage:
  * state and county: 2010-2014 (acs_pull.py staged 2015-2024),
  * place, ZCTA: every vintage 2010-2018 and 2020-2023 (acs_pull.py staged 2019 and 2024),
  * tract: vintages 2013-2018 (2010 boundaries) and 2020-2023 (2020 boundaries); vintages 2010-2012 use 2000 tract boundaries that are not in the atlas crosswalk: not staged.
  Fine-geography suppressed cells are NOT written as rows for these added vintages (counts go to the ledger/summary): the 2019 and 2024 suppressed files remain the reference.
Part 2 (race): B18101 / B18101A-I any-disability shares by race (the four existing ids acs5_b18101_disability*_pct, same labels as the sibling health pull) for 2010-2014 at every level
  (the sibling pull staged 2015-2024 only). Published rows + explicit suppressed rows for state/county/ZCTA, published only for place and tract (the sibling convention).
Newest vintage is processed first. One process, network-bound, 4 requests/s. Output per vintage: geo_indicators_disability_acs_<level>_<year>.json, geo_indicators_disability_acs_state_county_<year>.json,
geo_indicators_disability_acs_b18101_race_<year>.json.
Usage: python acs_backfill.py [--years 2023,2022,...] [--part tables|race|both]
"""
import argparse, collections, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402
import acs_specs, acs_pull  # noqa: E402
c = d.c

ORDER = [2023, 2022, 2021, 2020, 2018, 2017, 2016, 2015, 2014, 2013, 2012, 2011, 2010]
RACES = [('', 'all', 'All'), ('H', 'white', 'White'), ('B', 'black', 'Black'), ('I', 'hispanic', 'Latino'), ('D', 'asian', 'Asian American'),
         ('C', 'aian', 'Native American'), ('E', 'nhpi', 'Pacific Islander'), ('G', 'multiracial', 'Mixed/other'), ('F', 'other', 'Other')]
AGEL = [('', 'all ages', None), ('_under18', 'under 18', 'Under 18 years'), ('_18_64', '18-64', '18 to 64 years'), ('_65plus', '65+', '65 years and over')]


def b18101_specs():
    reg = json.load(open(os.path.join(d.OUT, 'indicator_registry.json'), encoding='utf-8'))['indicators']
    out = []
    for letter, slug, lab in RACES:
        tbl = 'B18101' + letter
        for sfx, _, seg in AGEL:
            iid = f'acs5_b18101_disability{sfx}_pct'
            e = reg.get(iid, {})
            label = e.get('labelRaw') or (e.get('label', iid) + ' (%)')
            if slug == 'all':   # sex by age layout: six age bands, grouped the same way as the type tables
                a = '[^!]+' if seg is None else {'Under 18 years': '(?:Under 5 years|5 to 17 years)', '18 to 64 years': '(?:18 to 34 years|35 to 64 years)', '65 years and over': '(?:65 to 74 years|75 years and over)'}[seg]
                num = [rf'Total:!!(?:Male|Female):!!{a}:!!With a disability']
                den = [rf'Total:!!(?:Male|Female):!!{a}:']
            else:
                a = '(?:Under 18 years|18 to 64 years|65 years and over)' if seg is None else seg
                num = [rf'Total:!!{a}:!!With a disability']
                den = [rf'Total:!!{a}:']
            out.append(dict(id=iid, table=tbl, label=label, num=num, den=den, unit='percent', domain='health', race_group=slug, race_label=lab, sex=None))
    return out


def norm_specs(specs):
    for s in specs:
        s.setdefault('sex', None)
    return specs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--years'); ap.add_argument('--part', default='both')
    a = ap.parse_args()
    years = [int(y) for y in a.years.split(',')] if a.years else ORDER
    tspecs = acs_specs.build()
    rspecs = b18101_specs()
    bridge = d.place_bridge()
    summ_path = os.path.join(d.CACHE, 'out', 'acs_backfill_summary.json')
    summary = json.load(open(summ_path, encoding='utf-8')) if os.path.exists(summ_path) else {'years': {}}
    os.makedirs(os.path.dirname(summ_path), exist_ok=True)
    for yr in years:
        ys = summary['years'].setdefault(str(yr), {})
        notes = []
        if a.part in ('tables', 'both'):
            geos = ['state', 'county', 'place', 'zcta'] if yr <= 2014 else ['place', 'zcta']
            if yr >= 2013: geos.append('tract')
            rows = acs_pull.build_rows(yr, geos, tspecs, notes)
            sexid = {s['id'] for s in tspecs if s.get('sex')}
            for g, rs in rows.items():
                pub, sup_cnt, state_county = [], collections.Counter(), []
                for r in rs:
                    if r['indicator_id'] in sexid and g not in ('state', 'county'):
                        continue
                    r = acs_pull.shape(r, g, bridge)
                    if r is None:
                        sup_cnt['not_in_place_bridge'] += 1; continue
                    if g in ('state', 'county'):
                        state_county.append(r)
                    elif r.get('suppressed'):
                        sup_cnt[r.get('suppression_reason', 'suppressed')] += 1
                    else:
                        pub.append(r)
                if g in ('state', 'county'):
                    ys.setdefault('state_county_rows', 0)
                    ys['state_county_rows'] += len(state_county)
                    name = f'geo_indicators_disability_acs_state_county_{yr}.json'
                    # one file per vintage holding both levels: merge on the second pass
                    path = os.path.join(d.OUT, name)
                    cur = json.load(open(path, encoding='utf-8')) if (os.path.exists(path) and g == 'county') else []
                    d.write_staged(name, cur + state_county)
                else:
                    acs_pull.chunk_write(f'geo_indicators_disability_acs_{g}', {yr: pub}, ys.setdefault('files', {}))
                    ys[f'{g}_published'] = len(pub); ys[f'{g}_suppressed_not_staged'] = dict(sup_cnt)
            ys['table_notes'] = notes[:50]
            print(yr, 'tables', {k: v for k, v in ys.items() if k.endswith('published') or k == 'state_county_rows'}, flush=True)
        if a.part in ('race', 'both') and yr <= 2014:
            notes2 = []
            geos = ['state', 'county', 'place', 'zcta'] + (['tract'] if yr >= 2013 else [])
            rows = acs_pull.build_rows(yr, geos, rspecs, notes2)
            keep = []
            for g, rs in rows.items():
                for r in rs:
                    r = acs_pull.shape(r, g, bridge)
                    if r is None: continue
                    if r.get('suppressed') and g in ('place', 'tract'): continue
                    keep.append(r)
            name = f'geo_indicators_disability_acs_b18101_race_{yr}.json'
            d.write_staged(name, keep)
            ys['b18101_race_rows'] = len(keep); ys['b18101_notes'] = notes2[:20]
            print(yr, 'race rows', len(keep), flush=True)
        c.dump_json(summ_path, summary, indent=1)


if __name__ == '__main__':
    main()
