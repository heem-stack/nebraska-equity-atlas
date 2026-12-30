"""ACS extensions for the 2010-to-latest directive (user directive 2026-12-24).

mode acs1:      ACS 1-YEAR estimates 2010-2025 (no standard 2020 file) for the geographies the Census publishes at 1-year size (Nebraska, Douglas, Lancaster and Sarpy
                counties, Omaha and Lincoln; Bellevue when published): every series of pull_acs_hi under the id prefix nea_hi_acs1_ plus the C27001 race iterations
                (uninsured by race). ACS 1-year 2025 (released September 2026) is the most recent data point; the 5-year 2025 vintage is not released yet. Years 2010-2011 exist
                only as 1-year (the 5-year API vintages 2010-2011 carry no health-insurance tables: checked, 'unknown variable').
mode legacy5:   ACS 5-year 2012-2016 age-18 series (children under 18, adults 18-64): the tables of these vintages cut ages at 18, not 19, so they are separate ids
                (..._u18_pct, ..._18_64_pct) and never spliced onto the age-19 series.
Output: public/data/geo_indicators_health_insurance_acs1_*.json and ..._acs5_legacy18_*.json (written only here).
Usage: python pull_acs_ext.py --mode acs1|legacy5 [--dry]
"""
import argparse
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_acs_hi as a  # noqa: E402

LEGACY = [('medicaid', 'C27007', 'Medicaid or other means-tested public coverage', r'^with medicaid', 'neutral', ['u18', 'a18_64']),
          ('employer', 'C27004', 'employer-based health insurance', r'^with employer-based', 'neutral', ['u18', 'a18_64']),
          ('direct', 'C27005', 'direct-purchase health insurance', r'^with direct-purchase', 'neutral', ['a18_64']),
          ('medicare', 'C27006', 'Medicare', r'^with medicare', 'neutral', ['a18_64'])]


def legacy_specs():
    sp = []
    for slug, tbl, nm, leaf, direc, ages in LEGACY:
        for ak in ages:
            sp.append(a.S(f'{slug}_{ak}_pct', f'{a.AGE_LABEL[ak].capitalize()} covered by {nm} (%)', tbl, a.sexage_fn(ak, leaf), a.sexage_den(ak), direction=direc, sub=f'coverage_{slug}',
                          definition=f'Percent of the civilian noninstitutionalized population ({a.AGE_LABEL[ak]}) with {nm} (ACS {tbl}). Age cut at 18: tables before 2017 (5-year) and before 2017 (1-year) use under-18 and 18-64; not comparable with the age-19 series.',
                          per='percent of people in the age group'))
    return sp


def c27001_specs(prefix, with_legacy):
    out = []
    ages = [('all', 'all ages', ''), ('a19_64', 'adults 19-64', '_19_64'), ('u19', 'children under 19', '_under19')]
    if with_legacy:
        ages += [('a18_64', 'adults 18-64', '_18_64'), ('u18', 'children under 18', '_under18')]
    for ak, lab, sfx in ages:
        def num(p, ak=ak):
            return len(p) == 2 and (a.AGE[ak] is None or re.search(a.AGE[ak], p[0])) is not None and re.search(r'^no health insurance', p[1]) is not None and (a.AGE[ak] is None or re.search(a.AGE[ak], p[0]) is not None)

        def den(p, ak=ak):
            if ak == 'all':  # the published total variable (its own margin of error) rather than the sum of the age rows
                return p == []
            return len(p) == 1 and re.search(a.AGE[ak], p[0]) is not None
        out.append(dict(id=f'{prefix}c27001_uninsured{sfx}_pct', label=f'Uninsured rate by race, {lab}', table='C27001', num=num, den=den, kind='share', direction='lower_better', sub='uninsured_by_race',
                        definition=f'Percent of the civilian noninstitutionalized population ({lab}) with no health insurance coverage, by race and ethnicity of the person (ACS C27001A-I). White = White alone non-Hispanic (H); Hispanic = any race (I); Black, AIAN, Asian, NHPI, Other and Two or more races are race alone, any Hispanic origin. Groups overlap: never sum them.',
                        per='percent of people in the group', unit='percent', decimals=1, races='iter', min_den=a.MIN_DEN, comparable=True, universe='civilian noninstitutionalized population'))
    return out


def out_name(acs1, geo, yr, sup):
    """The generator-level file a cell is routed to; write_rows_split lays it out as <name>.json + <name>_suppressed.json (per year when over the size cap)."""
    if acs1:
        return 'geo_indicators_health_insurance_acs1_suppressed_2010_2025.json' if sup else f'geo_indicators_health_insurance_acs1_{"statecounty" if geo in ("state", "county") else "place"}_2010_2025.json'
    return f'geo_indicators_health_insurance_acs5_legacy18_suppressed_{yr}.json' if sup else f'geo_indicators_health_insurance_acs5_legacy18_{geo}_{yr}.json'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mode', required=True, choices=['acs1', 'legacy5'])
    ap.add_argument('--dry', action='store_true')
    ap.add_argument('--years')
    args = ap.parse_args()
    acs1 = args.mode == 'acs1'
    ds = 'acs/acs1' if acs1 else 'acs/acs5'
    years = [int(y) for y in args.years.split(',')] if args.years else ([y for y in range(2010, 2026) if y != 2020] if acs1 else list(range(2012, 2017)))
    geos = ['state', 'county', 'place'] if acs1 else a.GEOS
    specs = legacy_specs()
    if acs1:
        specs = a.build_specs() + specs
    if acs1:
        for s in specs:
            s['id'] = s['id'].replace(a.PFX, 'nea_hi_acs1_', 1)
            s['label'] = s['label'] + ' (ACS 1-year)'
            s['definition'] = s['definition'] + ' ACS 1-year estimate (one survey year; published only for areas of 65,000 or more residents).'
    # the workforce topic already stages the identical 1-year series (wf_acs_employed_uninsured_share_1yr: same table B27011, same values): not duplicated here
    specs = [s for s in specs if s['id'] != 'nea_hi_acs1_uninsured_emp_employed_pct']
    race_specs = c27001_specs('nea_hi_acs1_' if acs1 else 'nea_hi_acs_', True)
    if acs1:
        for s in race_specs:
            s['label'] += ' (ACS 1-year)'
    else:
        race_specs = [s for s in race_specs if re.search(r'_(18_64|under18)_pct$', s['id'])]
    pmap = c.place_map()
    zset = set(c.ne_zctas())
    tset = c.ne_tracts()
    stats = collections.Counter()
    skips = []
    by_file = collections.defaultdict(list)
    seen = set()
    meta_specs = {s['id']: s for s in specs + race_specs}
    for yr in years:
        lab_cache = {}

        def lbls(t):
            if t not in lab_cache:
                try:
                    lab_cache[t] = c.variables(yr, t, ds)
                except c.SourceError as e:
                    lab_cache[t] = None
                    skips.append({'year': yr, 'table': t, 'reason': 'table not published in this vintage', 'detail': str(e)[:80]})
            return lab_cache[t]
        for geo in geos:
            recs = {}

            def get(table):
                if table in recs:
                    return recs[table]
                recs[table] = None
                if lbls(table) is None:
                    return None
                try:
                    hdr, rows = c.acs_group(yr, table, geo, ds)
                except c.SourceError as e:
                    skips.append({'year': yr, 'table': table, 'geo': geo, 'reason': 'api error', 'detail': str(e)[:100]})
                    return None
                d = {}
                for row in rows:
                    rec = dict(zip(hdr, row))
                    gid = c.geo_id(rec, geo)
                    if gid is not None:
                        d[gid] = rec
                recs[table] = d
                return d
            work = [(s, s['table'], a.ALL, s) for s in specs]
            for s in race_specs:
                for sfx, slug, lab in a.RACE_ITER:
                    work.append((s, 'C27001' + sfx, (slug, lab), s))
            for spec, tbl, (rslug, rlab), _ in work:
                d = get(tbl)
                if d is None:
                    continue
                L = lbls(tbl)
                numv = a.vars_where(L, tbl, spec['num'])
                denv = a.vars_where(L, tbl, spec['den']) if spec['den'] is not None else None
                if not numv or (spec['den'] is not None and not denv):
                    skips.append({'year': yr, 'table': tbl, 'indicator': spec['id'], 'reason': 'variables not found for this vintage'})
                    continue
                for gid, rec in d.items():
                    if geo == 'place' and gid not in pmap:
                        stats['place_not_in_bridge'] += 1
                        continue
                    value, moe, n_, d_, sup, reason = a.compute(spec, rec, numv, denv)
                    unit = 'percent' if denv is not None else 'count'
                    value, sup, reason = c.zero_pct_high_moe(value, moe, unit, sup, reason)
                    row = {'indicator_id': spec['id'], 'indicator': spec['label'], 'domain': 'health_insurance', 'geography_id': gid, 'geography_level': geo, 'race_group': rslug, 'raceth_label': rlab,
                           'value': value, 'unit': unit, 'year': yr, 'moe': moe, 'numerator': n_, 'denominator': d_, 'suppressed': bool(sup), 'source': f'ACS{"1" if acs1 else "5"}-{yr}', 'table': tbl}
                    if geo == 'state':
                        row['geography_name'] = 'Nebraska'
                    elif geo == 'county':
                        row['geography_name'] = rec['NAME']
                    elif geo == 'place':
                        pm = pmap[gid]
                        row['geography_id'] = pm['city_id']
                        row['place_fips'] = gid
                        row['geography_name'] = pm['name']
                    elif geo == 'zcta':
                        row['geography_name'] = rec.get('NAME') or f'ZCTA5 {gid}'
                    elif geo == 'tract':
                        row['geography_name'] = rec['NAME']
                        row['tract_boundaries'] = '2020' if yr >= 2020 else '2010'
                    if value is not None:
                        row['reliability'] = c.cv_tier(value, moe)
                    if sup:
                        row['suppression_reason'] = reason
                    k = (spec['id'], row['geography_id'], yr, rslug)
                    if k in seen:
                        continue
                    seen.add(k)
                    fname = out_name(acs1, geo, yr, sup)
                    by_file[fname].append(row)
                    stats['suppressed' if sup else 'valued'] += 1
        print(yr, dict(stats), flush=True)
    c.dump_json(os.path.join(c.STAGE, f'acs_ext_{args.mode}_summary.json'), {'stats': dict(stats), 'skips': skips, 'files': {k: len(v) for k, v in by_file.items()}})
    meta = {}
    for sid, s in meta_specs.items():
        meta[sid] = dict(label=s['label'], domain='health_insurance', unit=s['unit'], kind=s['kind'], decimals=s['decimals'], direction=s['direction'], comparableAcrossRaces=bool(s['comparable']),
                         definition=s['definition'] + ' Margin of error is carried on every value (90% level).', source=f'U.S. Census Bureau, American Community Survey {"1-Year" if acs1 else "5-Year"} Estimates, table {s["table"]}',
                         vintage=('2010-2025' if acs1 else '2012-2016'), subtopic=s['sub'], race_basis=('mixed_iteration' if s['races'] == 'iter' else 'not_applicable'),
                         race_basis_note=('White alone non-Hispanic; Hispanic any race; other groups race alone any ethnicity (ACS race iterations)' if s['races'] == 'iter' else 'All races combined.'), per=s['per'])
    c.dump_json(os.path.join(c.STAGE, f'acs_ext_{args.mode}_meta.json'), meta, indent=1)
    if args.dry:
        print('dry', {k: len(v) for k, v in by_file.items()})
        return
    for fname, rows in sorted(by_file.items()):
        for wf, wn, wb in c.write_rows_split(c.OUT, fname, rows):
            print('wrote', wf, wn, wb)


if __name__ == '__main__':
    main()
