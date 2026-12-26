"""EPA Safe Drinking Water Information System (SDWIS/SDWA) for Nebraska, from the ECHO bulk download
(https://echo.epa.gov/files/echodownloads/SDWA_latest_downloads.zip, EPA public data, parsed only) -> county, place and (UCMR 5) ZIP
staged rows. Run water_sdwa_extract.py first (it writes the Nebraska-only CSVs under <scratch>/water/ne).

Rules (README "Water" section):
* A violation is counted once (PWSID + VIOLATION_ID; the bulk file repeats a violation for every enforcement action).
* Health-based = IS_HEALTH_BASED_IND 'Y' (MCL, MRDL and treatment-technique violations). Monitoring/reporting = category MR, MON, RPT.
* A violation 'began' in the year of NON_COMPL_PER_BEGIN_DATE (fallback COMPL_PER_BEGIN_DATE). It is 'active' in year Y when
  begin year <= Y <= end year; the end is NON_COMPL_PER_END_DATE, else (still Unaddressed/Addressed) the snapshot, else the calculated
  return-to-compliance date, else the compliance-period end, else the begin date.
* Counties served = SDWA_GEOGRAPHIC_AREAS rows of type CN (ANSI county code); a system serving n counties is counted in each of them
  (count measures) and its population served is split EQUALLY across them (population measures; an allocation, flagged).
  Population served is the CURRENT value (SDWIS keeps no history), so past-year population shares use today's system size.
* Places served = rows of type CT matched to a place by upper-cased name (unique matches only). ZIP codes served are not published in
  SDWIS for Nebraska (no ZC rows); UCMR 5 publishes ZIPs served, used for the UCMR 5 measures.
* Years 2000-2025 (2026 is a partial year of the 2026Q3 file: only snapshot measures carry 2026).
Output: geo_indicators_environment_water_sdwis_county.json, ..._place.json, geo_indicators_environment_lead_lcr_county.json,
        geo_indicators_environment_water_ucmr5_county.json, ..._zcta.json
"""
import collections
import csv
import datetime
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, acs_group, county_name, num, place_map, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

D = os.path.join(SCRATCH, 'water', 'ne')
U = os.path.join(SCRATCH, 'water', 'ucmr5')
Y0, Y1 = 2000, 2025
SNAP = 2026
SRC = 'EPA SDWIS via ECHO bulk download'
VINT = 'SDWIS 2026Q3'
FAM = {'110': 'microbial', '120': 'microbial', '130': 'microbial', '140': 'microbial', '210': 'dbp', '220': 'dbp', '230': 'dbp',
       '310': 'organic', '320': 'organic', '330': 'inorganic', '340': 'radionuclide', '350': 'leadcopper'}
CONT = {'nitrate': {'1040', '1038'}, 'arsenic': {'1005'}, 'uranium': {'4006'}}


def rd(name, d=D):
    with open(os.path.join(d, name + '.csv'), encoding='utf-8', newline='') as f:
        return list(csv.DictReader(f))


def dt(s):
    if not s or s == '--->':  # '--->' = open-ended non-compliance period (handled in viol_end)
        return None
    m, d, y = s.split('/')
    return datetime.date(int(y), int(m), int(d))


def to_int(s):
    try:
        return int(float(s))
    except (TypeError, ValueError):
        return None


CAP = 20 * 1024 * 1024  # stay well under the 25 MB per-file cap


def write_split(base, rows, entry):
    """Write rows to <base>.json, or split by year range (<base>_<y0>_<y1>.json) when the JSON would exceed CAP.
    Removes stale outputs of a previous layout. Returns {file: n_rows}."""
    import glob
    from common import OUT
    for old in glob.glob(os.path.join(OUT, base + '*.json')):
        os.remove(old)
    size = len(json.dumps(rows, separators=(',', ':'), ensure_ascii=False).encode('utf-8'))
    if size <= CAP:
        return {base + '.json': write_rows(base + '.json', rows, entry)}
    parts = -(-size // CAP)
    yrs = sorted({r['year'] for r in rows})
    per = -(-len(yrs) // parts)
    out = {}
    for i in range(0, len(yrs), per):
        ys = yrs[i:i + per]
        fn = f'{base}_{ys[0]}_{ys[-1]}.json'
        out[fn] = write_rows(fn, [r for r in rows if ys[0] <= r['year'] <= ys[-1]], entry)
    return out


# ---- loaders (pure functions, unit-tested) -------------------------------------------------------------------------
def load_systems():
    return {r['PWSID']: r for r in rd('SDWA_PUB_WATER_SYSTEMS')}


def load_counties(systems):
    """pwsid -> sorted list of 5-digit county FIPS (type CN rows, ANSI code), plus a list of mismatches vs COUNTY_SERVED name."""
    cw = {x['geography_id']: x['name'].replace(' County, NE', '') for x in crosswalk() if x['geography_type'] == 'county'}
    out, bad = collections.defaultdict(set), []
    for r in rd('SDWA_GEOGRAPHIC_AREAS'):
        if r['AREA_TYPE_CODE'] != 'CN' or r['PWSID'] not in systems:
            continue
        fips = '31' + r['ANSI_ENTITY_CODE'].zfill(3) if r['ANSI_ENTITY_CODE'] else None
        if fips not in cw:
            bad.append((r['PWSID'], r['ANSI_ENTITY_CODE'], r['COUNTY_SERVED']))
            continue
        if r['COUNTY_SERVED'] and r['COUNTY_SERVED'].lower() != cw[fips].lower():
            bad.append((r['PWSID'], fips, r['COUNTY_SERVED']))
        out[r['PWSID']].add(fips)
    return {k: sorted(v) for k, v in out.items()}, bad


def norm_name(s):
    return re.sub(r'[^A-Z0-9]', '', s.upper())


def load_places(systems):
    pm = place_map()
    byname = collections.defaultdict(list)
    for p in pm.values():
        byname[norm_name(p['name'])].append(p)
    out, unmatched = collections.defaultdict(set), collections.Counter()
    for r in rd('SDWA_GEOGRAPHIC_AREAS'):
        if r['AREA_TYPE_CODE'] != 'CT' or r['PWSID'] not in systems or r['STATE_SERVED'] not in ('NE', ''):
            continue
        c = norm_name(r['CITY_SERVED'])
        m = byname.get(c)
        if m and len(m) == 1:
            out[r['PWSID']].add(m[0]['city_id'])
        else:
            unmatched[c] += 1
    return {k: sorted(v) for k, v in out.items()}, unmatched


def viol_end(r, snapshot=datetime.date(2026, 9, 30)):
    e = dt(r['NON_COMPL_PER_END_DATE'])
    if e:
        return e
    if r['NON_COMPL_PER_END_DATE'] == '--->' or r['VIOLATION_STATUS'] in ('Unaddressed', 'Addressed'):
        return snapshot
    return dt(r['CALCULATED_RTC_DATE']) or dt(r['COMPL_PER_END_DATE']) or dt(r['NON_COMPL_PER_BEGIN_DATE']) or dt(r['COMPL_PER_BEGIN_DATE'])


def load_violations(systems):
    """Deduped violations: dict (pwsid, violation_id) -> parsed record. Also formal/informal enforcement actions deduped by id."""
    viol, enf, skipped = {}, {}, 0
    for r in rd('SDWA_VIOLATIONS_ENFORCEMENT'):
        if r['PWSID'] not in systems:
            continue
        if r['ENFORCEMENT_ID']:
            enf.setdefault((r['PWSID'], r['ENFORCEMENT_ID']), (dt(r['ENFORCEMENT_DATE']), r['ENF_ACTION_CATEGORY']))
        vid = r['VIOLATION_ID']
        if not vid or (r['PWSID'], vid) in viol:
            continue
        b = dt(r['NON_COMPL_PER_BEGIN_DATE']) or dt(r['COMPL_PER_BEGIN_DATE'])
        e = viol_end(r)
        if not b or not e:
            skipped += 1
            continue
        cat = r['VIOLATION_CATEGORY_CODE']
        viol[(r['PWSID'], vid)] = {'pwsid': r['PWSID'], 'by': b.year, 'ey': max(e.year, b.year), 'hb': r['IS_HEALTH_BASED_IND'] == 'Y',
                                   'mr': cat in ('MR', 'MON', 'RPT'), 'fam': FAM.get(r['RULE_FAMILY_CODE'], 'other'),
                                   'cont': r['CONTAMINANT_CODE'], 'open': r['VIOLATION_STATUS'] in ('Unaddressed', 'Addressed'),
                                   'cat': cat}
    return viol, enf, skipped


def acs_pop():
    """county FIPS -> {year: (pop, moe)} ACS 5-year B01003 vintages 2009-2024."""
    out = collections.defaultdict(dict)
    for y in range(2009, 2025):
        h, rows = acs_group(y, 'B01003', 'county')
        i, m = h.index('B01003_001E'), h.index('B01003_001M')
        n = h.index('state'), h.index('county')
        for r in rows:
            out[r[n[0]] + r[n[1]]][y] = (num(r[i]), num(r[m]))
    return out


def pct_row(ind, label, level, gid, gname, numer, denom, dmoe, year, **kw):
    if denom is None or denom <= 0:
        return None
    p = 100.0 * numer / denom
    moe = None if dmoe is None else abs(p) * dmoe / denom  # numerator is an administrative count; only the ACS denominator has error
    if p > 100.0:  # SDWIS population served counts wholesale customers twice and includes non-residents: a share above 100% is not a valid share
        return row(ind, label, level, gid, gname, None, year, 'percent_0_100', numerator=round(numer, 2), denominator=denom,
                   suppression_reason='allocated_population_exceeds_county_population', **kw)
    return row(ind, label, level, gid, gname, round(p, 3), year, 'percent_0_100', numerator=round(numer, 2), denominator=denom, moe=None if moe is None else round(moe, 3),
               moe_level=0.90 if moe is not None else None, **kw)


# ---- aggregation (county/place keyed) --------------------------------------------------------------------------------
def aggregate(systems, geo_of, viol, enf, split_pop=True):
    """geo_of: pwsid -> list of geography ids. Returns dict of measure -> {(geo, year): value}."""
    A = collections.defaultdict(lambda: collections.defaultdict(float))
    sysact = collections.defaultdict(lambda: collections.defaultdict(set))  # (kind) -> (geo,year) -> set(pwsid)
    pop_of = {k: (to_int(s['POPULATION_SERVED_COUNT']) or 0) for k, s in systems.items()}
    for v in viol.values():
        gs = geo_of.get(v['pwsid'])
        if not gs:
            continue
        for g in gs:
            if Y0 <= v['by'] <= Y1:
                if v['hb']:
                    A['hb_started'][(g, v['by'])] += 1
                    A[f"hb_{v['fam']}"][(g, v['by'])] += 1
                    for cn, codes in CONT.items():
                        if v['cont'] in codes:
                            A[f'hb_{cn}'][(g, v['by'])] += 1
                    if v['open']:
                        A['hb_open_started'][(g, v['by'])] += 1
                if v['mr']:
                    A['mr_started'][(g, v['by'])] += 1
            if v['hb']:
                for y in range(max(v['by'], Y0), min(v['ey'], Y1) + 1):
                    sysact['hb'][(g, y)].add(v['pwsid'])
    for (pw, eid), (d, cat) in enf.items():
        if d and Y0 <= d.year <= Y1 and cat in ('Formal', 'Informal'):
            for g in geo_of.get(pw, []):
                A[f'enf_{cat.lower()}'][(g, d.year)] += 1
    out = {k: dict(v) for k, v in A.items()}
    out['hb_systems'] = {k: len(s) for k, s in sysact['hb'].items()}
    if split_pop:
        pp = collections.defaultdict(float)
        for (g, y), s in sysact['hb'].items():
            pp[(g, y)] = sum(pop_of[p] / len(geo_of[p]) for p in s)
        out['hb_pop'] = dict(pp)
    return out


def main():
    systems = load_systems()
    counties, bad = load_counties(systems)
    places, unmatched = load_places(systems)
    viol, enf, skipped = load_violations(systems)
    print('systems', len(systems), 'with county', len(counties), 'county-name mismatches', len(bad), 'violations', len(viol), 'skipped', skipped)
    pops = acs_pop()
    cws = [k for k, s in systems.items() if s['PWS_TYPE_CODE'] == 'CWS']
    allc = sorted(pops)
    rows_c, rows_p = [], []

    # ---- county ---------------------------------------------------------------------------------------------------
    agg = aggregate(systems, counties, viol, enf)
    spec = {  # key -> (id, label)
        'hb_started': ('nea_env_water_hb_violations', 'Health-based drinking water violations that began in the year (count)'),
        'hb_microbial': ('nea_env_water_hb_microbial', 'Health-based drinking water violations for microbial contaminants that began in the year (count)'),
        'hb_dbp': ('nea_env_water_hb_dbp', 'Health-based drinking water violations for disinfection byproducts that began in the year (count)'),
        'hb_inorganic': ('nea_env_water_hb_inorganic', 'Health-based drinking water violations for inorganic chemicals that began in the year (count)'),
        'hb_organic': ('nea_env_water_hb_organic', 'Health-based drinking water violations for organic chemicals that began in the year (count)'),
        'hb_radionuclide': ('nea_env_water_hb_radionuclide', 'Health-based drinking water violations for radionuclides that began in the year (count)'),
        'hb_leadcopper': ('nea_env_water_hb_leadcopper', 'Health-based drinking water violations under the Lead and Copper Rule that began in the year (count)'),
        'hb_nitrate': ('nea_env_water_hb_nitrate', 'Health-based drinking water violations for nitrate that began in the year (count)'),
        'hb_arsenic': ('nea_env_water_hb_arsenic', 'Health-based drinking water violations for arsenic that began in the year (count)'),
        'hb_uranium': ('nea_env_water_hb_uranium', 'Health-based drinking water violations for uranium that began in the year (count)'),
        'hb_open_started': ('nea_env_water_hb_unresolved', 'Health-based drinking water violations that began in the year and are still unresolved (count)'),
        'mr_started': ('nea_env_water_monitoring_violations', 'Drinking water monitoring and reporting violations that began in the year (count)'),
        'enf_formal': ('nea_env_water_enforcement_formal', 'Formal drinking water enforcement actions taken in the year (count)'),
        'enf_informal': ('nea_env_water_enforcement_informal', 'Informal drinking water enforcement actions taken in the year (count)'),
        'hb_systems': ('nea_env_water_hb_systems', 'Public water systems with a health-based violation during the year (count)'),
    }
    served_any = {g for gs in counties.values() for g in gs}
    for key, (ind, label) in spec.items():
        for g in allc:
            if g not in served_any:
                continue
            for y in range(Y0, Y1 + 1):
                v = agg.get(key, {}).get((g, y), 0)
                rows_c.append(row(ind, label, 'county', g, county_name(g), float(v), y, 'count', source=SRC, vintage=VINT, estimate_type='administrative_count',
                                  quality_flag='administrative'))
    ind_pop, lab_pop = 'nea_env_water_hb_pop_served', 'People served by water systems with a health-based violation during the year (count, allocated to counties)'
    ind_sh, lab_sh = 'nea_env_water_hb_pop_share', 'Share of residents served by a water system with a health-based violation during the year'
    for g in sorted(served_any):
        for y in range(Y0, Y1 + 1):
            v = agg['hb_pop'].get((g, y), 0.0)
            rows_c.append(row(ind_pop, lab_pop, 'county', g, county_name(g), round(v, 1), y, 'count', source=SRC, vintage=VINT, estimate_type='allocated_estimate',
                              quality_flag='allocated'))
            pv = pops.get(g, {}).get(y)
            if pv:
                r = pct_row(ind_sh, lab_sh, 'county', g, county_name(g), v, pv[0], pv[1], y, source=SRC, vintage=VINT, estimate_type='allocated_estimate',
                            quality_flag='allocated')
                if r:
                    rows_c.append(r)

    # snapshot (current systems)
    act = {k: s for k, s in systems.items() if s['PWS_ACTIVITY_CODE'] == 'A'}
    snap = collections.defaultdict(lambda: collections.defaultdict(float))
    for pw, s in act.items():
        gs = counties.get(pw)
        if not gs:
            continue
        p = (to_int(s['POPULATION_SERVED_COUNT']) or 0)
        for g in gs:
            snap['pws_all'][g] += 1
            snap['pws_' + s['PWS_TYPE_CODE']][g] += 1
            if s['PWS_TYPE_CODE'] == 'CWS':
                snap['cws_pop'][g] += p / len(gs)
                srcg = 'gw' if s['PRIMARY_SOURCE_CODE'] in ('GW', 'GWP') else ('sw' if s['PRIMARY_SOURCE_CODE'] in ('SW', 'SWP', 'GU', 'GUP') else 'unk')
                snap['cws_' + srcg][g] += 1
    snap_spec = [('pws_all', 'nea_env_water_systems_active', 'Active public water systems serving the county (count)'),
                 ('pws_CWS', 'nea_env_water_cws_active', 'Active community water systems serving the county (count)'),
                 ('pws_NTNCWS', 'nea_env_water_ntncws_active', 'Active non-transient non-community water systems (schools, workplaces) serving the county (count)'),
                 ('pws_TNCWS', 'nea_env_water_tncws_active', 'Active transient non-community water systems (campgrounds, rest stops) serving the county (count)'),
                 ('cws_gw', 'nea_env_water_cws_groundwater', 'Active community water systems on ground water serving the county (count)'),
                 ('cws_sw', 'nea_env_water_cws_surface', 'Active community water systems on surface water or ground water under the influence of surface water serving the county (count)')]
    for key, ind, label in snap_spec:
        for g in sorted(served_any):
            rows_c.append(row(ind, label, 'county', g, county_name(g), float(snap[key].get(g, 0)), SNAP, 'count', source=SRC, vintage=VINT, estimate_type='administrative_count',
                              quality_flag='administrative'))
    for g in sorted(served_any):
        pv = pops.get(g, {}).get(2024)
        v = snap['cws_pop'].get(g, 0.0)
        rows_c.append(row('nea_env_water_cws_pop_served', 'People served by active community water systems (count, allocated to counties)', 'county', g, county_name(g), round(v, 1), SNAP, 'count',
                          source=SRC, vintage=VINT, estimate_type='allocated_estimate', quality_flag='allocated'))
        if pv:
            r = pct_row('nea_env_water_cws_pop_share', 'Share of residents served by a community water system', 'county', g, county_name(g), v, pv[0], pv[1], SNAP, source=SRC, vintage=VINT,
                        estimate_type='allocated_estimate', quality_flag='allocated')
            if r:
                rows_c.append(r)

    # ---- place (counts only: a system's population cannot be split between places) ------------------------------------
    pagg = aggregate(systems, places, viol, enf, split_pop=False)
    pm = place_map()
    pname = {p['city_id']: p['name'] for p in pm.values()}
    served_p = {g for gs in places.values() for g in gs}
    pspec = [('hb_started', 'nea_env_water_hb_violations', spec['hb_started'][1]), ('hb_systems', 'nea_env_water_hb_systems', spec['hb_systems'][1]),
             ('mr_started', 'nea_env_water_monitoring_violations', spec['mr_started'][1])]
    for key, ind, label in pspec:
        for g in sorted(served_p):
            for y in range(Y0, Y1 + 1):
                rows_p.append(row(ind, label, 'place', g, pname[g], float(pagg.get(key, {}).get((g, y), 0)), y, 'count', source=SRC, vintage=VINT,
                                  estimate_type='administrative_count', quality_flag='administrative'))
    psnap = collections.defaultdict(float)
    for pw, s in act.items():
        for g in places.get(pw, []):
            psnap[g] += 1
    for g in sorted(served_p):
        rows_p.append(row('nea_env_water_systems_active', snap_spec[0][2], 'place', g, pname[g], psnap.get(g, 0.0), SNAP, 'count', source=SRC, vintage=VINT,
                          estimate_type='administrative_count', quality_flag='administrative'))

    # ---- lead and copper rule samples (county) -------------------------------------------------------------------------
    lc = collections.defaultdict(dict)  # (pwsid, year, code) -> max value
    for r in rd('SDWA_LCR_SAMPLES'):
        if r['PWSID'] not in systems or r['CONTAMINANT_CODE'] not in ('PB90', 'CU90') or not r['SAMPLE_MEASURE']:
            continue
        e = dt(r['SAMPLING_END_DATE'])
        if not e or not (Y0 <= e.year <= Y1):
            continue
        k = (r['PWSID'], e.year, r['CONTAMINANT_CODE'])
        val = float(r['SAMPLE_MEASURE']) * (1000.0 if r['CONTAMINANT_CODE'] == 'PB90' else 1.0)  # lead mg/L -> ug/L; copper stays mg/L
        lc[k] = max(lc.get(k, -1), val)
    LCR = {'PB90': (15.0, 'nea_env_lead', 'lead', 'micrograms per liter'), 'CU90': (1.3, 'nea_env_water_copper', 'copper', 'milligrams per liter')}
    percounty = collections.defaultdict(lambda: collections.defaultdict(list))
    for (pw, y, code), val in lc.items():
        for g in counties.get(pw, []):
            percounty[(g, y, code)]['v'].append(val)
    rows_l = []
    for (g, y, code), d in sorted(percounty.items()):
        vals = d['v']
        al, pre, nm, per = LCR[code]
        n_ale = sum(1 for x in vals if x > al)
        rows_l.append(row(f'{pre}_p90_max', f'Highest {nm} 90th-percentile result among water systems serving the county ({per})', 'county', g, county_name(g), round(max(vals), 4), y, 'rate', per=per,
                          source=SRC, vintage=VINT, estimate_type='administrative_measure', quality_flag='administrative',
                          denominator=len(vals)))
        rows_l.append(row(f'{pre}_ale_systems', f'Water systems with a {nm} 90th-percentile above the action level (count)', 'county', g, county_name(g), float(n_ale), y, 'count',
                          source=SRC, vintage=VINT, estimate_type='administrative_count', quality_flag='administrative',
                          denominator=len(vals)))
        rows_l.append(row(f'{pre}_ale_share', f'Share of monitored water systems with a {nm} 90th-percentile above the action level', 'county', g, county_name(g), round(100.0 * n_ale / len(vals), 3), y, 'percent_0_100',
                          numerator=float(n_ale), denominator=len(vals), source=SRC, vintage=VINT, estimate_type='administrative_count',
                          quality_flag='small_denominator' if len(vals) < 5 else 'administrative'))

    ent = {'source': SRC, 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_water_sdwa.py'}
    f1 = write_split('geo_indicators_environment_water_sdwis_county', rows_c, dict(ent, geo_levels=['county']))
    f2 = write_split('geo_indicators_environment_water_sdwis_place', rows_p, dict(ent, geo_levels=['place']))
    f3 = write_split('geo_indicators_environment_lead_lcr_county', rows_l, dict(ent, geo_levels=['county']))
    n1, n2, n3 = f1, f2, f3
    print('rows', n1, n2, n3)
    json.dump({'unmatched_places': unmatched.most_common(), 'county_mismatches': bad, 'systems_without_county': sorted(set(systems) - set(counties)),
               'violations_skipped_no_dates': skipped}, open(os.path.join(SCRATCH, 'water', 'sdwa_diag.json'), 'w'), indent=1)
    register_meta(spec, snap_spec, ind_pop, lab_pop, ind_sh, lab_sh)


def register_meta(spec, snap_spec, ind_pop, lab_pop, ind_sh, lab_sh):
    files = ['geo_indicators_environment_water_sdwis_county*.json', 'geo_indicators_environment_water_sdwis_place*.json']
    common = dict(source='EPA Safe Drinking Water Information System (SDWIS), ECHO bulk download', vintage='SDWIS 2026Q3 file', race_basis='not_applicable',
                  race_basis_note='Water-system compliance data carry no race of person; values describe the systems serving an area. Race-weighted exposure is a separate derived series.',
                  comparableAcrossRaces=False, subtopic='drinking_water', files=files)
    for key, (ind, label) in spec.items():
        add_meta(ind, label=label, unit='count', kind='count', decimals=0, direction='lower_better', measureType='count',
                 definition=label.rstrip('.') + '. Violations are counted once per violation record; a system that serves several counties is counted in each. Health-based means a maximum contaminant level, maximum residual disinfectant level or treatment technique violation. Only federally regulated violations are included (the ECHO bulk file omits state-only violations of rule family 500, Not Federally Regulated; the Envirofacts tables hold a few hundred more). Year = year the non-compliance period began (systems measure: active during the year).',
                 estimate_type='administrative count (no margin of error)', **common)
    add_meta(ind_pop, label=lab_pop, unit='count', kind='count', decimals=0, direction='lower_better', measureType='count',
             definition='Current population served by each water system with a health-based violation active during the year, split equally across the counties the system serves (SDWIS publishes one population per system). Past years use today\'s system size.',
             estimate_type='allocated estimate (equal split across counties; current population served)', **common)
    add_meta(ind_sh, label=lab_sh, unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
             definition='People served by water systems with a health-based violation active during the year (allocated across counties, numerator) divided by the county population (ACS 5-year B01003 ending in the year, denominator). Values above 100 (population served double-counts customers of wholesale systems and includes non-residents) are withheld, not capped. Margin of error reflects the ACS denominator only.',
             estimate_type='allocated estimate; MOE from the ACS denominator only', **common)
    for key, ind, label in snap_spec:
        add_meta(ind, label=label, unit='count', kind='count', decimals=0, direction='neutral', measureType='count',
                 definition=label.rstrip('.') + ' (SDWIS activity status A at the 2026Q3 submission; a system is counted in every county it serves).', estimate_type='administrative count (no margin of error)', **common)
    add_meta('nea_env_water_cws_pop_served', label='People served by active community water systems (count, allocated to counties)', unit='count', kind='count', decimals=0, direction='neutral', measureType='count',
             definition='Population served by active community water systems (SDWIS), split equally across the counties each system serves.', estimate_type='allocated estimate', **common)
    add_meta('nea_env_water_cws_pop_share', label='Share of residents served by a community water system', unit='percent_0_100', kind='share', decimals=1, direction='higher_better', measureType='share',
             definition='Population served by active community water systems (allocated equally across counties served) divided by the ACS 5-year 2020-2024 county population. Residents not counted here rely on private wells or other supplies. SDWIS populations include non-residents and count wholesale customers in both the seller and the buyer, so values above 100 are withheld (not capped) and values near 100 are upper bounds.',
             estimate_type='allocated estimate; MOE from the ACS denominator only', **common)
    lcf = ['geo_indicators_environment_lead_lcr_county*.json']
    lc = dict(common, files=lcf, subtopic='lead')
    for pre, nm, per, al in (('nea_env_lead', 'lead', 'micrograms per liter', '15 micrograms per liter'), ('nea_env_water_copper', 'copper', 'milligrams per liter', '1.3 milligrams per liter')):
        add_meta(f'{pre}_p90_max', label=f'Highest {nm} 90th-percentile result among water systems serving the county ({per})', unit='rate', per=per, kind='amount', decimals=2, direction='lower_better', measureType='descriptive',
                 definition=f'Under the Lead and Copper Rule a system reports the 90th-percentile of its tap samples; this is the highest such result among systems serving the county whose monitoring period ended in the year. Action level {al}. Results flagged below detection are kept at the reported value.',
                 estimate_type='administrative measure (no margin of error)', **lc)
        add_meta(f'{pre}_ale_systems', label=f'Water systems with a {nm} 90th-percentile above the action level (count)', unit='count', kind='count', decimals=0, direction='lower_better', measureType='count',
                 definition=f'Systems serving the county whose {nm} 90th-percentile result for a monitoring period ending in the year exceeded the action level ({al}).', estimate_type='administrative count (no margin of error)', **lc)
        add_meta(f'{pre}_ale_share', label=f'Share of monitored water systems with a {nm} 90th-percentile above the action level', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
                 definition=f'Systems with a {nm} 90th-percentile above the action level ({al}) divided by systems serving the county with a result in the year. Small denominators (fewer than 5 systems) are flagged.', estimate_type='administrative count (no margin of error)', **lc)


if __name__ == '__main__':
    main()
