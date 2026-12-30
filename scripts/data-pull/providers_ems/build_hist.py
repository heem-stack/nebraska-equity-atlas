"""Back-fill to 2010 (user directive 2026-12-24): everything the sources publish by year, newest first.
 shortage areas 2010-2025 : HPSA / MUA designations reconstructed at each Dec 31 from the designation and withdrawal dates of the records HRSA still holds
                            (counts, entire-county flag, state totals, derived race shares with that year's ACS 5-year race populations)
 facilities 2011-2025     : CMS Provider of Services year-end versions (hospitals, critical access, beds, rural health clinics, nursing homes, dialysis facilities,
                            home health agencies, hospices) by county and state, rates with that year's ACS population
 business patterns ZIP    : Census ZIP Business Patterns files 2010-2017 (the API serves ZIP only from 2018)
Counts of NPI registrants, health center sites, SAMHSA facilities, trauma designations, EMS totals and the distance measures have NO published history and stay 2026."""
import json, os, sys, math, datetime, collections
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from framework import *
from build_hpsa import c_prop_moe, DISC, ACTIVE
from build_cbp import LABEL as CBP_LABEL
from county_fallback import resolve as resolve_county

STEM_S = 'geo_indicators_providers_ems_shortage_areas_2010_2025'
STEM_F = 'geo_indicators_providers_ems_facilities_county_2011_2025'
STEM_Z = 'geo_indicators_providers_ems_cbp_zcta_2010_2017'
FLAG_S = 'reconstructed_from_designation_dates'
FB_HIST = collections.Counter()   # (year, method) -> iQIES providers whose county came from the fallback order in county_fallback.py


def pdate(s):
    s = (s or '').strip()
    if not s:
        return None
    for f in ('%m/%d/%Y', '%Y-%m-%d', '%Y/%m/%d'):
        try:
            return datetime.datetime.strptime(s[:10], f).date()
        except ValueError:
            pass
    return None


def active_on(r, dstart, dend, asof, status_key=None, last_update_key=None):
    """Active on `asof`: designated on or before it and not yet withdrawn. A record whose status is Withdrawn but that carries no withdrawal date is
    treated as withdrawn on its last update date (HRSA stamps the status change there); without that date it is treated as withdrawn before 2010."""
    ds, de = pdate(r.get(dstart)), pdate(r.get(dend))
    if de is None and status_key and r.get(status_key) == 'Withdrawn':
        de = pdate(r.get(last_update_key)) or datetime.date(1990, 1, 1)
    return ds is not None and ds <= asof and (de is None or de > asof)


def hpsa_hist(G, ph):
    h = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    S = G.S
    info = {}
    for yr in range(2010, 2026):
        asof = datetime.date(yr, 12, 31)
        pop = ph[str(yr)] if str(yr) in ph else ph[str(min(yr, 2024))]
        for d, (nm, key) in DISC.items():
            act = [r for r in h[key] if active_on(r, 'HPSA Designation Date', 'Withdrawn Date', asof, 'HPSA Status', 'HPSA Designation Last Update Date')]
            by, whole, uniq = collections.defaultdict(set), set(), set()
            for r in act:
                cty = r['Common State County FIPS Code']
                uniq.add(r['HPSA ID'])
                if cty in S['county']:
                    by[cty].add(r['HPSA ID'])
                    if r['HPSA Type Code'] == 'Hpsa Geo' and r['HPSA Component Type Code'] == 'SCTY':
                        whole.add(cty)
            for cty in G.ids['county']:
                emit(STEM_S, f'nea_prov_hpsa_{d}_designations_count', cty, 'county', G.name['county'][cty], len(by.get(cty, ())), year=yr, quality_flag=FLAG_S)
                emit(STEM_S, f'nea_prov_hpsa_{d}_whole_county', cty, 'county', G.name['county'][cty], 1 if cty in whole else 0, year=yr, quality_flag=FLAG_S)
            emit(STEM_S, f'nea_prov_hpsa_{d}_designations_count', '31', 'state', 'Nebraska', len(uniq), year=yr, quality_flag=FLAG_S)
            for slug, lab in RACES:
                tot = [pop['county'].get(g, {}).get(slug, [None, None]) for g in G.ids['county']]
                den = sum(e for e, m in tot if e is not None); den_m = math.sqrt(sum((m or 0) ** 2 for e, m in tot if e is not None))
                for kind, sel in (('whole_county', whole),):
                    iid = f'nea_prov_hpsa_{d}_{kind}_residents_share'
                    if den < 100:
                        emit(STEM_S, iid, '31', 'state', 'Nebraska', None, year=yr, race=(slug, lab), suppressed=True, reason='Fewer than 100 residents of this group (ACS estimate)'); continue
                    num = sum((pop['county'].get(g, {}).get(slug, [0, 0])[0] or 0) for g in sel)
                    num_m = math.sqrt(sum(((pop['county'].get(g, {}).get(slug, [0, 0])[1]) or 0) ** 2 for g in sel))
                    p, pm = c_prop_moe(num, num_m, den, den_m)
                    emit(STEM_S, iid, '31', 'state', 'Nebraska', p * 100, year=yr, race=(slug, lab), numerator=num, denominator=den, moe=None if pm is None else pm * 100, moe_level=0.90,
                         quality_flag=FLAG_S + ('; acs_vintage_2024' if yr == 2025 else ''))
            info.setdefault(d, {})[yr] = {'designations': len(uniq), 'counties_any': len(by), 'counties_whole': len(whole)}
        act = [r for r in h['mua'] if active_on(r, 'MUA/P Designation Date String', 'Medically Underserved Area/Population (MUA/P) Withdrawal Date in Text Format', asof, 'MUA/P Status Description', 'MUA/P Update Date String')]
        by = collections.defaultdict(set); whole = set(); uniq = set()
        for r in act:
            cty = r['State and County Federal Information Processing Standard Code']; uniq.add(r['MUA/P ID'])
            if cty in S['county']:
                by[cty].add(r['MUA/P ID'])
                if r['Medically Underserved Area/Population (MUA/P) Component Geographic Type Code'] == 'SCTY':
                    whole.add(cty)
        for cty in G.ids['county']:
            emit(STEM_S, 'nea_prov_mua_designations_count', cty, 'county', G.name['county'][cty], len(by.get(cty, ())), year=yr, quality_flag=FLAG_S)
            emit(STEM_S, 'nea_prov_mua_whole_county', cty, 'county', G.name['county'][cty], 1 if cty in whole else 0, year=yr, quality_flag=FLAG_S)
        emit(STEM_S, 'nea_prov_mua_designations_count', '31', 'state', 'Nebraska', len(uniq), year=yr, quality_flag=FLAG_S)
        info.setdefault('mua', {})[yr] = {'designations': len(uniq), 'counties_any': len(by), 'counties_whole': len(whole)}
    # self-check: the same rule at the snapshot date must reproduce the observed 2026 active designations
    asof = datetime.date(2026, 12, 23); chk = {}
    for d, (nm, key) in DISC.items():
        rule = {r['HPSA ID'] for r in h[key] if active_on(r, 'HPSA Designation Date', 'Withdrawn Date', asof, 'HPSA Status', 'HPSA Designation Last Update Date')}
        obs = {r['HPSA ID'] for r in h[key] if r['HPSA Status'] in ACTIVE}
        chk[d] = {'rule': len(rule), 'observed_status': len(obs), 'symmetric_difference': len(rule ^ obs)}
    info['snapshot_check'] = chk
    return info


POS_TYPES = {  # indicator key -> predicate on (row, source) for active POS rows
    'hospitals': lambda r: r['PRVDR_CTGRY_CD'] == '01',
    'hospitals_acute': lambda r: r['PRVDR_CTGRY_CD'] == '01' and r['PRVDR_CTGRY_SBTYP_CD'] == '01',
    'hospitals_cah': lambda r: r['PRVDR_CTGRY_CD'] == '01' and r['PRVDR_CTGRY_SBTYP_CD'] == '11',
    'hospitals_reh': lambda r: r['PRVDR_CTGRY_CD'] == '01' and r['PRVDR_CTGRY_SBTYP_CD'] == '28',
    'rural_health_clinics': lambda r: r['PRVDR_CTGRY_CD'] == '12',
    'nursing_homes': lambda r: r['PRVDR_CTGRY_CD'] == '02',
    'dialysis_facilities': lambda r: r['PRVDR_CTGRY_CD'] == '09',
}


def pos_hist(G, ph):
    H = json.load(open(os.path.join(c.STAGE, 'pos_hist.json'), encoding='utf-8'))
    S = G.S
    info = {}
    fb_hist = FB_HIST
    for ys, v in H.items():
        yr = int(ys)
        pop = ph.get(ys)
        present_cat = {r['PRVDR_CTGRY_CD'] for r in v['rows']}
        act = {}
        for r in v['rows']:
            if r['PGM_TRMNTN_CD'] == '00' and r['STATE_CD'] == 'NE':
                act[(r['PRVDR_CTGRY_CD'], r['PRVDR_NUM'])] = r
        cnt = collections.defaultdict(collections.Counter)
        def add(key, r, w=1):
            cty = '31' + (r.get('FIPS_CNTY_CD') or '').zfill(3) if r.get('FIPS_CNTY_CD') else None
            cnt[key]['state:31'] += w
            if cty in S['county']:
                cnt[key]['county:' + cty] += w
        for r in act.values():
            for key, fn in POS_TYPES.items():
                if fn(r):
                    add(key, r)
            if r['PRVDR_CTGRY_CD'] == '01':
                add('hospital_beds', r, int(r['BED_CNT']) if (r['BED_CNT'] or '').strip().isdigit() else 0)
            if yr <= 2022:
                if r['PRVDR_CTGRY_CD'] == '05': add('home_health_agencies', r)
                if r['PRVDR_CTGRY_CD'] == '16': add('hospices', r)
        if 'iqies' in v:
            seen = set()
            for r in v['iqies']['rows']:
                if (r['pgm_trmntn_cd'] or '').strip() not in ('00', '') or r['state_cd'] != 'NE' or r['prvdr_num'] in seen:
                    continue
                seen.add(r['prvdr_num'])
                fc = (r['fips_cnty_cd'] or '').strip()
                if not fc.isdigit():
                    # iQIES lists 'Not Available' for some providers: use the county CMS reports elsewhere for the same CCN, the Medicare enrollment address or the ZIP polygon
                    cty_fb, how = resolve_county(r['prvdr_num'], r['zip_cd'], set(S['county']))
                    fb_hist[(yr, how)] += 1
                    fc = cty_fb[2:] if cty_fb else ''
                rr = {'FIPS_CNTY_CD': fc}
                if r['prvdr_type_id'] == '3': add('home_health_agencies', rr)
                if r['prvdr_type_id'] == '12': add('hospices', rr)
        iq_types = {r['prvdr_type_id'] for r in v['iqies']['rows']} if 'iqies' in v else set()
        avail = {'hospitals': '01' in present_cat, 'hospitals_acute': '01' in present_cat, 'hospitals_cah': '01' in present_cat, 'hospitals_reh': '01' in present_cat and yr >= 2023, 'hospital_beds': '01' in present_cat,
                 'rural_health_clinics': '12' in present_cat, 'nursing_homes': '02' in present_cat, 'dialysis_facilities': '09' in present_cat,
                 'home_health_agencies': ('05' in present_cat) if yr <= 2022 else ('3' in iq_types), 'hospices': ('16' in present_cat) if yr <= 2022 else ('12' in iq_types)}
        src = f"CMS Provider of Services file, {v['version']} version"
        for key in list(POS_TYPES) + ['hospital_beds', 'home_health_agencies', 'hospices']:
            if not avail[key]:
                continue   # the version does not contain this provider category (no row is better than a false zero)
            ci = f'nea_prov_fac_{key}_count'
            ri = f'nea_prov_fac_{key}_per1k' if key == 'hospital_beds' else f'nea_prov_fac_{key}_per100k'
            for lvl, ids in (('state', ['31']), ('county', G.ids['county'])):
                for g in ids:
                    n = cnt[key].get(f'{lvl}:{g}', 0)
                    emit(STEM_F, ci, g, lvl, G.name[lvl][g], n, year=yr, source_tag=src, quality_flag='pos_year_end_version')
                    if ri in META:
                        pe, pm = (pop['state'].get('31', {}).get('all', [None, None]) if lvl == 'state' else pop['county'].get(g, {}).get('all', [None, None])) if pop else (None, None)
                        pe = pe if isinstance(pe, (int, float)) else None
                        if pe and pe > 0:
                            f = 1000.0 if ri.endswith('per1k') else 100000.0
                            emit(STEM_F, ri, g, lvl, G.name[lvl][g], n / pe * f, year=yr, source_tag=src, numerator=n, denominator=pe, denominator_moe=pm, quality_flag='complete_count_over_acs_population')
        info[yr] = {'version': v['version'], 'hospitals': cnt['hospitals']['state:31'], 'cah': cnt['hospitals_cah']['state:31'], 'beds': cnt['hospital_beds']['state:31'],
                    'rhc': cnt['rural_health_clinics']['state:31'], 'snf': cnt['nursing_homes']['state:31'], 'esrd': cnt['dialysis_facilities']['state:31'],
                    'hha': cnt['home_health_agencies']['state:31'], 'hospice': cnt['hospices']['state:31']}
    return info


def zbp_hist(G):
    Z = json.load(open(os.path.join(c.STAGE, 'zbp_hist.json'), encoding='utf-8'))
    n = 0
    for ys, per in Z.items():
        derived = set(per.get('_derived', [])); not_pub = per.get('_not_published', {})
        for naics in CBP_LABEL:
            geo = per.get(naics, {}); np_ = set(not_pub.get(naics, []))
            flag = 'zbp_6digit_sum' if naics in derived else 'zbp_file'   # 2010-2011: 3-4 digit counts are sums of the 6-digit ZBP rows (pull_zbp.py)
            for z in G.ids['zcta']:
                if z in np_:   # the 6-digit rows of the sector do not add up to its 2-digit row here: not published, never a zero
                    emit(STEM_Z, f'nea_prov_cbp_{naics}_establishments', z, 'zcta', None, None, year=int(ys), suppressed=True, reason='not_available', quality_flag=flag); n += 1
                    continue
                emit(STEM_Z, f'nea_prov_cbp_{naics}_establishments', z, 'zcta', None, geo.get(z, 0), year=int(ys), quality_flag=flag); n += 1
    return {'rows': n, 'years': sorted(Z)}


def build(G):
    ph = json.load(open(os.path.join(c.STAGE, 'pop_hist.json'), encoding='utf-8'))
    ph['2025'] = ph['2024']
    out = {'hpsa': hpsa_hist(G, ph), 'pos': pos_hist(G, ph), 'zbp': zbp_hist(G)}
    out['county_fallback'] = {f'{y}:{m}': n for (y, m), n in sorted(FB_HIST.items())}
    pos_note = (' Back-filled 2011-2025 (county and state) from the year-end CMS Provider of Services versions; the 2026 value of this series is from the 2026 CMS snapshot '
                '(Medicare enrollment files for rural health clinics, nursing homes, home health agencies, hospices and dialysis facilities), so a definition difference of a few percent can appear between 2025 and 2026. '
                'Sub-county values exist for 2026 only.')
    for key in list(POS_TYPES) + ['hospital_beds', 'home_health_agencies', 'hospices']:
        for suf in ('_count', '_per100k', '_per1k'):
            m = META.get(f'nea_prov_fac_{key}{suf}')
            if m:
                m['definition'] += pos_note if key not in ('hospitals', 'hospitals_acute', 'hospitals_cah', 'hospitals_reh', 'hospital_beds') else ' Back-filled 2011-2025 (county and state) from the year-end CMS Provider of Services versions with the same definition; sub-county values exist for 2026 only.'
                m['vintage'] = '2011-2025 year-end versions; 2026 snapshot'
    for iid, m in META.items():
        if iid.startswith(('nea_prov_hpsa_', 'nea_prov_mua_')) and not iid.endswith(('_max_score', '_shortage_fte')):
            m['definition'] += (' Back-filled for 2010-2025 as of each December 31 from the designation and withdrawal dates of the records HRSA still holds (designations deleted from the warehouse cannot be reconstructed, so earlier years may undercount); '
                                'scores and shortage FTE have no history; 2026 is the observed 2026-12-23 snapshot.')
            m['vintage'] = '2010-2025 reconstructed at December 31; 2026 snapshot'
        if iid.startswith('nea_prov_cbp_') and iid.endswith('_establishments'):
            m['definition'] += ' ZIP-code values: 2010-2017 from the Census ZIP Business Patterns files and 2018-2023 from the County Business Patterns API (same establishment counts, different delivery).'
            m['vintage'] = 'county 2010-2023; ZIP 2010-2023'
    return out
