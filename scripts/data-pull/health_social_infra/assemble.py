"""Assemble cached pull outputs into NEW public/data/geo_indicators_<domain>_<source>_<vintage>.json files
plus the provenance manifest scripts/data-pull/manifests/health_social_infra.json.

Rules: additive only (never overwrites a file this script did not itself create); one indicator_id = one measure
and one scale; no duplicate identity keys; rows slimmed to the housing_census_gaps schema + moe/n.
Usage: python assemble.py [--place-years 2019,2022,2024] [--zcta-years 2019,2024] [--dry]
"""
import argparse, collections, glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c
import specs
from indicator_meta import META, EXCLUDE_IDS
LABELS = {i['id']: i['label'] for sp in specs.SPECS.values() for i in sp['indicators']}
LABELS['sahie_uninsured_under65_pct'] = 'Uninsured rate, under 65 (SAHIE model estimate) (%)'
LABELS['sahie_uninsured_under19_pct'] = 'Uninsured rate, children under 19 (SAHIE model estimate) (%)'

DOMAIN_OF = {  # spec/cached output name -> file domain
    'c27001_health_insurance_by_race': 'health', 'b27001_health_insurance_all': 'health', 'b18101_disability_all': 'health', 'b18101_disability_by_race': 'health', 'c27007_medicaid_coverage': 'health',
    'b27002_private_coverage': 'health', 'b27003_public_coverage': 'health', 'sahie_uninsured': 'health',
    'b22005_snap_by_race': 'social_services', 'b22003_snap_all': 'social_services', 'b19057_public_assistance': 'social_services',
    'b17010_family_poverty_by_race': 'social_services', 'b10051_grandparents': 'social_services', 'b11001_household_type': 'social_services',
    'b09010_child_benefit_receipt': 'social_services', 'b09005_children_household_type': 'social_services',
    'b28009_computer_internet_by_race': 'infrastructure', 'b28003_computer_internet_households': 'infrastructure', 'b28002_internet_subscriptions': 'infrastructure', 'b25044_vehicles_by_tenure': 'infrastructure',
    'b08201_vehicles_by_household_size': 'infrastructure', 'b08141_workers_vehicles': 'infrastructure', 'b08105_commute_mode_by_race': 'infrastructure',
    'b08301_commute_mode_all': 'infrastructure', 'b08303_travel_time': 'infrastructure', 'b25047_plumbing': 'infrastructure',
    'b25051_kitchen': 'infrastructure', 'b25040_heating_fuel': 'infrastructure',
}
MAX_BYTES = 8_500_000  # split multi-year state/county files so none exceeds ~8.5 MB (client-side load cost)
ZCTA_MAX_BYTES = 20_000_000  # one ZCTA file per domain-year; split by topic only when above this (Cloudflare Pages caps a file at 25 MiB)
# Same measure already published by another data-gap session under a different id (docs/data-standard.md section 7: one id per measure).
# We publish these measures under THAT id and only for keys not already in their files (place, ZCTA, tract, and state/county years/races they lack).
ALIAS = {'acs5_snap_receipt_pct': 'acs_snap_receipt_rate', 'acs5_commute_drove_alone_pct': 'acs_commute_share_drove_alone',
         'acs5_commute_carpool_pct': 'acs_commute_share_carpooled', 'acs5_commute_public_transit_pct': 'acs_commute_share_public_transit',
         'acs5_commute_worked_from_home_pct': 'acs_commute_share_worked_from_home', 'acs5_commute_walked_pct': 'acs_commute_share_walked'}
ALIAS_LABELS = {'acs_snap_receipt_rate': 'Households receiving SNAP', 'acs_commute_share_drove_alone': 'Commute: drove alone',
                'acs_commute_share_carpooled': 'Commute: carpooled', 'acs_commute_share_public_transit': 'Commute: public transportation',
                'acs_commute_share_worked_from_home': 'Worked from home', 'acs_commute_share_walked': 'Commute: walked'}
OWNED_ELSEWHERE = set(ALIAS.values()) - {'acs_commute_share_walked'}  # walked is a new id (econ/workforce publish no walk-to-work series): registered from our manifest
OTHER_SESSION_FILES = ['geo_indicators_economics_acs5_snap_state_county_2015_2024.json', 'geo_indicators_workforce_acs5_commute_state_county_2019_2024.json']
PART_OF = {  # topic part used only to split an over-size ZCTA domain-year file
    'b28009_computer_internet_by_race': 'digital', 'b28003_computer_internet_households': 'digital', 'b28002_internet_subscriptions': 'digital',
    'b25044_vehicles_by_tenure': 'transport', 'b08201_vehicles_by_household_size': 'transport', 'b08141_workers_vehicles': 'transport',
    'b08105_commute_mode_by_race': 'transport', 'b08301_commute_mode_all': 'transport', 'b08303_travel_time': 'transport',
    'b25047_plumbing': 'homequality', 'b25051_kitchen': 'homequality', 'b25040_heating_fuel': 'homequality',
    'b22005_snap_by_race': 'benefits', 'b22003_snap_all': 'benefits', 'b19057_public_assistance': 'benefits', 'b09010_child_benefit_receipt': 'benefits',
    'b17010_family_poverty_by_race': 'family', 'b10051_grandparents': 'family', 'b11001_household_type': 'family', 'b09005_children_household_type': 'family',
    'c27001_health_insurance_by_race': 'insurance', 'b27001_health_insurance_all': 'insurance', 'b18101_disability_all': 'disability', 'c27007_medicaid_coverage': 'insurance', 'b27002_private_coverage': 'insurance', 'b27003_public_coverage': 'insurance',
    'b18101_disability_by_race': 'disability',
}


def existing_alias_keys():
    keys = set()
    for fn in OTHER_SESSION_FILES:
        p = os.path.join(c.OUT, fn)
        if not os.path.exists(p): continue
        for r in json.load(open(p, encoding='utf-8-sig')):
            if r['indicator_id'] in ALIAS.values(): keys.add((r['indicator_id'], r['year'], r['geography_level'], r['geography_id'], r['race_group']))
    return keys


def place_bridge():
    """place_fips -> {city_id, name, crosswalk_id} from public/data/geo_place_bridge.json (City:<Name> ids used by the app)."""
    b = json.load(open(os.path.join(c.OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    return {x['place_fips']: x for x in b}


def pack(years_rows):
    """years_rows: {year: [rows]} -> list of (y0, y1, rows) groups, contiguous, each <= MAX_BYTES (>=1 year each)."""
    out, cur, cur_b, cur_y = [], [], 0, []
    for y in sorted(years_rows):
        rows = years_rows[y]
        b = len(json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
        if cur and cur_b + b > MAX_BYTES:
            out.append((cur_y[0], cur_y[-1], cur)); cur, cur_b, cur_y = [], 0, []
        cur += rows; cur_b += b; cur_y.append(y)
    if cur: out.append((cur_y[0], cur_y[-1], cur))
    return out


NOT_IN_BRIDGE = {}


def shape(r, lvl, bridge):
    """Final row: sibling-pipeline field set (indicator label, geography_level, City:<Name> place ids, suppression_reason,
    low_reliability flag); None-valued optional fields dropped so files stay lean. Returns None for rows to exclude."""
    if r['indicator_id'] in EXCLUDE_IDS: return None
    out = dict(r)
    out['indicator'] = LABELS[r['indicator_id']]
    rel = out.pop('reliability', None)
    if lvl == 'place':
        b = bridge.get(r['geography_id'])
        if b is None:
            NOT_IN_BRIDGE[r['geography_id']] = r.get('geography_name')
            return None  # place not in the City:<Name> bridge (cannot pass lint PLACE_ID): recorded in the manifest
        out['place_fips'] = r['geography_id']; out['geography_id'] = b['city_id']; out['geography_name'] = b['name']
    if not out.get('suppressed') and rel == 'low': out['low_reliability'] = True
    if lvl == 'tract': out['tract_boundaries'] = '2010' if r['year'] <= 2019 else '2020'  # ACS 5-year API: 2015-2019 vintages = 2010 tracts, 2020+ = 2020 tracts (verified: 19 ids only in 2019, 39 only in 2020)
    if lvl == 'zcta':
        for k in ('geography_name', 'table'): out.pop(k, None)
        if out.get('suppressed'): out.pop('source', None)
    else:
        if rel is not None: out['reliability'] = rel
    for k in ('moe', 'numerator', 'denominator'):
        if out.get(k) is None: out.pop(k, None)
    order = ['indicator_id', 'indicator', 'domain', 'geography_id', 'place_fips', 'geography_level', 'geography_name', 'race_group', 'raceth_label',
             'value', 'unit', 'year', 'moe', 'numerator', 'denominator', 'suppressed', 'suppression_reason', 'low_reliability', 'reliability', 'tract_boundaries', 'source', 'table']
    return {k: out[k] for k in order if k in out} | {k: v for k, v in out.items() if k not in order}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--place-years', default=','.join(str(y) for y in range(2015, 2025))); ap.add_argument('--zcta-years', default=','.join(str(y) for y in range(2015, 2025)))
    ap.add_argument('--tract-years', default=','.join(str(y) for y in range(2015, 2025))); ap.add_argument('--dry', action='store_true')
    a = ap.parse_args()
    PY = {int(y) for y in a.place_years.split(',')}; ZY = {int(y) for y in a.zcta_years.split(',')}; TY = {int(y) for y in a.tract_years.split(',')}
    bridge = place_bridge(); taken = existing_alias_keys()
    shared = {}
    byfile = collections.defaultdict(lambda: collections.defaultdict(list))  # (dom, level) -> year -> [(spec, row)]
    seen = set(); dups = 0; place_map = {}
    manifest = {'domain': 'health_social_infra', 'assembled_at': c.pulled_at(), 'sources': [], 'files': {}, 'indicators': {},
                'geography': {}, 'rules': {}, 'skips': []}
    for f in sorted(glob.glob(os.path.join(c.CACHE, 'out', '*.json'))):
        d = json.load(open(f, encoding='utf-8'))
        nm = d['name']
        if nm not in DOMAIN_OF: continue
        if d['years'] != list(range(2015, 2025)) and not os.path.basename(f).count('__'): continue
        dom = DOMAIN_OF[nm]
        prov = d['provenance'][:1] if nm == 'sahie_uninsured' else sorted({(p['table'], p['race'], p['race_basis']) for p in d['provenance']})
        manifest['sources'].append({'name': nm, 'dataset': d['dataset'], 'pulled_at': d['pulled_at'], 'years': d['years'], 'geos': d['geos'],
                                    'min_n': d.get('min_n'), 'provenance': prov})
        manifest['skips'] += [dict(s, source=nm) for s in d['skips']]
        for r0 in d['rows']:
            lvl, yr = r0['geography_level'], r0['year']
            if lvl == 'place' and yr not in PY: continue
            if lvl == 'zcta' and yr not in ZY: continue
            if lvl == 'tract' and yr not in TY: continue
            k = (r0['indicator_id'], yr, lvl, r0['geography_id'], r0['race_group'])
            if k in seen: dups += 1; continue
            seen.add(k)
            r = shape(r0, lvl, bridge)
            if r is None: continue
            orig = r['indicator_id']
            if orig in ALIAS:
                r['indicator_id'] = ALIAS[orig]; r['indicator'] = ALIAS_LABELS[ALIAS[orig]]; r['domain'] = 'economics' if 'snap' in ALIAS[orig] else 'workforce'
                if (r['indicator_id'], yr, lvl, r['geography_id'], r['race_group']) in taken: continue  # already published by the other session
            if lvl == 'place':
                place_map[r['place_fips']] = {'city_id': r['geography_id'], 'name': r['geography_name'], 'crosswalk_id': bridge[r['place_fips']].get('crosswalk_id')}
            meta = META[orig]
            ind = (shared if r['indicator_id'] in OWNED_ELSEWHERE else manifest['indicators']).setdefault(r['indicator_id'], {'label': r['indicator'], 'domain': r['domain'], 'file_domain': dom,
                'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1, 'direction': meta[0], 'definition': meta[1],
                'comparableAcrossRaces': True, 'source_tables': set(), 'race_groups': set(), 'geography_levels': set(), 'years': set(),
                'files': set(), 'suppression_reasons': collections.Counter()})
            if r.get('table') or r0.get('table'): ind['source_tables'].add(r0['table'])
            ind['race_groups'].add(r['race_group']); ind['geography_levels'].add(lvl); ind['years'].add(yr)
            if r.get('suppression_reason'): ind['suppression_reasons'][r['suppression_reason']] += 1
            lv = 'sahie' if nm == 'sahie_uninsured' else ('statecounty' if lvl in ('state', 'county') else lvl)
            byfile[(dom, lv)][yr].append((nm, r))
    mp = os.path.join(c.MANIFEST_DIR, 'health_social_infra.json')
    prev = json.load(open(mp)).get('files', {}) if os.path.exists(mp) else {}
    srt = lambda r: (r[1]['indicator_id'], r[1]['geography_id'], r[1]['race_group'])
    plan = []  # (name, rows, specs)
    wave = {'new': [], 'rewritten': [], 'unchanged': []}
    for (dom, lv), yrs in sorted(byfile.items()):
        for yr in yrs: yrs[yr].sort(key=srt)
        if lv == 'sahie':
            plan.append((f'geo_indicators_{dom}_sahie_{min(yrs)}_{max(yrs)}.json', [r for y in sorted(yrs) for _, r in yrs[y]]))
        elif lv in ('zcta', 'tract', 'place'):
            for y in sorted(yrs):
                rows = [r for _, r in yrs[y]]
                size = len(json.dumps(rows, separators=(',', ':'), ensure_ascii=False).encode('utf-8'))
                if size <= ZCTA_MAX_BYTES:
                    plan.append((f'geo_indicators_{dom}_acs5_{lv}_{y}.json', rows)); continue
                parts = collections.defaultdict(list)
                for nm, r in yrs[y]: parts[PART_OF[nm]].append(r)
                for pn, prow in sorted(parts.items()):
                    plan.append((f'geo_indicators_{dom}_acs5_{lv}_{y}_{pn}.json', prow))
        else:
            for y0, y1, rows in pack({y: [r for _, r in v] for y, v in yrs.items()}):
                span = f'{y0}' if y0 == y1 else f'{y0}_{y1}'
                plan.append((f'geo_indicators_{dom}_acs5_{lv}_{span}.json', rows))
    for name, rows in plan:
        ids = sorted({r['indicator_id'] for r in rows})
        reasons = collections.Counter(r.get('suppression_reason') for r in rows if r.get('suppressed'))
        manifest['files'][name] = {'rows': len(rows), 'geography_levels': sorted({r['geography_level'] for r in rows}),
                                   'domain': name.split('_')[2] if not name.split('_')[2] == 'social' else 'social_services',
                                   'years': sorted({r['year'] for r in rows}), 'indicator_ids': ids,
                                   'suppressed_rows': sum(reasons.values()), 'suppression_reasons': dict(reasons)}
        for i in ids: (manifest['indicators'].get(i) or shared[i])['files'].add(name)
        if a.dry:
            print(name, len(rows), f"~{len(json.dumps(rows, separators=(',', ':')))/1e6:.1f}MB"); continue
        path = os.path.join(c.OUT, name)
        if os.path.exists(path) and name not in prev:
            sys.exit(f'REFUSING: {name} exists and was not created by this pipeline')
        os.environ['ALLOW_OVERWRITE_OWN'] = '1'
        _, status = c.write_json_status(name, rows)
        wave[status].append(name)
        manifest['files'][name]['bytes'] = os.path.getsize(path)
    for v in list(manifest['indicators'].values()) + list(shared.values()):
        for k in ('source_tables', 'race_groups', 'geography_levels', 'years', 'files'): v[k] = sorted(v[k])
        v['suppression_reasons'] = dict(v['suppression_reasons'])
        v['source'] = 'U.S. Census Bureau, ' + ('Small Area Health Insurance Estimates (SAHIE)' if v['source_tables'] == ['SAHIE'] else 'American Community Survey 5-Year Estimates, table(s) ' + ', '.join(v['source_tables']))
        v['vintage'] = f"{v['years'][0]}-{v['years'][-1]}"
    manifest['shared_id_indicators'] = {'note': 'ids owned by another session (economics/workforce); rows here only cover keys absent from their files. NOT in indicators{} so build-registry keeps their registry entries.', 'indicators': shared}
    prev_ret = json.load(open(mp)).get('retired_files_pending_removal', []) if os.path.exists(mp) else []
    retired = sorted(n for n in (set(prev) | set(prev_ret)) - set(manifest['files']) if os.path.exists(os.path.join(c.OUT, n)))  # NOT deleted: wiring retires them in the registry first, then tells us to delete
    manifest['retired_files_pending_removal'] = retired
    manifest['last_assembly'] = {k: sorted(v) for k, v in wave.items()}
    manifest['places_not_in_bridge_skipped'] = NOT_IN_BRIDGE
    manifest['geography'] = {'state': 'FIPS 31', 'county': '93 Nebraska counties, 5-digit FIPS (geography_id)',
                             'place': 'geography_id = City:<Name> (geo_place_bridge.json city_id); place_fips = 7-digit Census place GEOID kept as an extra field',
                             'zcta': '586 current Nebraska ZCTAs (geo_zip_crosswalk.json status zcta_current) + the retired 2010-only ZCTA 68969; one row per ZCTA x race group x indicator x vintage 2015-2024',
                             'tract': '11-digit tract GEOID (2024 vintage, 2020 boundaries)',
                             'place_map': place_map}
    manifest['rules'] = {'scale': 'every value is percent 0-100 (never a fraction, never a count)',
                         'suppression': 'value null + suppressed true + suppression_reason when the universe (denominator) < 100 (low_n), = 0 (zero_population), the API returned no estimate (api_no_estimate), or the ZCTA is not defined in a pre-2020 vintage (zcta_not_defined_for_vintage). Suppressed rows are kept explicitly for state, county and ZCTA (never dropped, never zero-filled); place and tract files carry published estimates only.',
                         'moe': 'ACS 90% margin of error in percentage points (Census approximation formulas); SAHIE 90% confidence interval',
                         'low_reliability': 'true when CV of the published estimate > 0.40 (value kept, flagged; docs/data-standard.md section 6)',
                         'numerator_denominator': 'counts behind each percentage (persons, households, families or workers per indicator)',
                         'race_groups': {s[1]: {'label': s[2], 'definition': s[3], 'acs_table_suffix': s[0]} for s in c.RACE_ITER},
                         'sahie_race': 'SAHIE race groups are non-Hispanic (state level only); county SAHIE is all-race',
                         'excluded_alias_ids': sorted(EXCLUDE_IDS),
                         'dedupe_dropped': dups, 'identity_key': 'indicator_id, year, geography_level, geography_id, race_group'}
    if not a.dry:
        os.makedirs(c.MANIFEST_DIR, exist_ok=True)
        c.dump_json(mp, manifest, indent=1, default=list)
    print('new', len(wave['new']), 'rewritten', len(wave['rewritten']), 'unchanged', len(wave['unchanged']), 'retired(pending)', retired)
    print('dups dropped', dups, '| files', len(manifest['files']), '| rows', sum(f['rows'] for f in manifest['files'].values()))


if __name__ == '__main__':
    main()
