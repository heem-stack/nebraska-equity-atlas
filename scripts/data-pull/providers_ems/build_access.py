"""Distance access (DERIVED): straight-line miles from each 2020 census tract's population-weighted centroid (Census CenPop2020) to the nearest
hospital / primary-care site / ambulance organisation, and race-specific exposure: for every county and the state, the population-weighted mean
distance and the share of each racial group's residents (ACS 5-year tract race populations) farther than 10 and 30 miles.
Straight-line distance understates road distance and says nothing about travel time, capacity, insurance or whether a site has an emergency department."""
import json, os, sys, math, csv
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from framework import *
from build_hpsa import c_prop_moe

STEM = 'geo_indicators_providers_ems_access_distance_2026'
CENPOP = os.path.join(c.SCRATCH, 'raw', 'cenpop', 'CenPop2020_Mean_TR31.txt')
TYPES = {
    'hospital': ('hospital', 'Medicare-certified short-term acute care, critical access, rural emergency and children\'s hospitals (CMS Provider of Services, active); VA, military, psychiatric, rehabilitation and long-term hospitals are excluded. Not every site has a 24-hour emergency department.'),
    'primary_care_site': ('federally qualified health center site or rural health clinic', 'HRSA health center service delivery sites (including seasonal and school-based sites) and Medicare-enrolled rural health clinics. Private practices, urgent care and other clinics are not included, so distances overstate the distance to any primary care.'),
    'ambulance': ('ambulance organization', 'organisations with an ambulance (ground or air) taxonomy in the NPI Registry or enrolled as Medicare ambulance suppliers, at their registered practice address. This is the registered office, not a station: station locations and response areas are not published in any open source.'),
}
SRC = {'hospital': 'CMS Provider of Services file; tract centroids from the U.S. Census Bureau (CenPop2020)', 'primary_care_site': 'HRSA Data Warehouse and CMS Rural Health Clinic Enrollments; tract centroids from the U.S. Census Bureau (CenPop2020)',
       'ambulance': 'CMS NPPES NPI Registry and CMS Medicare Provider Enrollment; tract centroids from the U.S. Census Bureau (CenPop2020)'}


def hav(lat1, lon1, lat2, lon2):
    R = 3958.7613
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dphi = p2 - p1; dl = np.radians(lon2) - np.radians(lon1)
    a = np.sin(dphi / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * R * np.arcsin(np.sqrt(a))


def defs():
    for k, (what, note) in TYPES.items():
        define(f'nea_prov_access_{k}_miles_tract', f'Straight-line miles from the tract center to the nearest {what}', 'index', 'score', 1, 'lower_better',
               f'Great-circle miles from the 2020 population-weighted center of the census tract to the nearest {what}. {note}', SRC[k], '2026 snapshot', 'access', per='miles',
               measure_type='descriptive', estimate_type='derived distance (straight line)')
        define(f'nea_prov_access_{k}_mean_miles', f'Average straight-line miles to the nearest {what} (residents of each racial group, derived)', 'index', 'score', 1, 'lower_better',
               f'DERIVED. Population-weighted mean over census tracts of the straight-line miles from the tract center to the nearest {what}, weighting each tract by the ACS 5-year number of residents of the racial group. {note} The distance is a property of where people live, not of their race; the group dimension reflects residential patterns.',
               SRC[k] + '; race populations from the U.S. Census Bureau', '2026 snapshot; 2020-2024 population', 'access', per='miles', race_basis='acs_iteration',
               race_note='Group populations from ACS race-iteration tables (White = alone, not Hispanic; Black, Asian, Native American, Pacific Islander, Mixed/other, Other = alone or two or more races, any ethnicity; Latino = any race). Groups overlap, never sum them.',
               comparable=True, measure_type='descriptive', estimate_type='derived mean (margin of error not propagated)')
        for t in (10, 30):
            define(f'nea_prov_access_{k}_beyond_{t}mi_share', f'Share of residents more than {t} straight-line miles from the nearest {what} (derived, by race)', 'percent_0_100', 'share', 1, 'lower_better',
                   f'DERIVED. Residents of the racial group living in census tracts whose center is more than {t} straight-line miles from the nearest {what}, divided by all residents of the group in the area (ACS 5-year tract race populations). {note}',
                   SRC[k] + '; race populations from the U.S. Census Bureau', '2026 snapshot; 2020-2024 population', 'access', race_basis='acs_iteration',
                   race_note='Group populations from ACS race-iteration tables (see the average-miles measure). Groups overlap, never sum them.', comparable=True, measure_type='share',
                   estimate_type='derived share with margin of error from aggregated ACS estimates')


def build(G, pts):
    defs()
    rows = [r for r in csv.DictReader(open(CENPOP, encoding='utf-8-sig'))]
    tr = {}
    for r in rows:
        tid = r['STATEFP'] + r['COUNTYFP'] + r['TRACTCE']
        if tid in G.ids['tract']:
            tr[tid] = (float(r['LATITUDE']), float(r['LONGITUDE']))
    tids = sorted(tr)
    tlat = np.array([tr[t][0] for t in tids]); tlon = np.array([tr[t][1] for t in tids])
    report = {}
    for k in TYPES:
        pp = {(round(p['lat'], 4), round(p['lon'], 4)) for p in pts[k] if p.get('lon') is not None}
        pl = np.array([p[0] for p in pp]); po = np.array([p[1] for p in pp])
        d = np.min(hav(tlat[:, None], tlon[:, None], pl[None, :], po[None, :]), axis=1)
        dist = dict(zip(tids, d.tolist()))
        report[k] = {'sites': len(pp), 'tracts': len(tids), 'median_tract_miles': float(np.median(d)), 'max_tract_miles': float(d.max())}
        for t in tids:
            emit(STEM, f'nea_prov_access_{k}_miles_tract', t, 'tract', G.name['tract'][t], round(dist[t], 3))
        cty_of = {t: t[:5] for t in tids}
        for lvl, groups in (('county', {cty: [t for t in tids if cty_of[t] == cty] for cty in G.ids['county']}), ('state', {'31': tids})):
            for gid, tl in groups.items():
                gname = G.name[lvl][gid]
                for slug, lab in RACES:
                    pop = [(G.pop['tract'][t].get(slug, [None, None])) for t in tl]
                    den = sum(p[0] or 0 for p in pop)
                    den_m = math.sqrt(sum((p[1] or 0) ** 2 for p in pop))
                    mid = f'nea_prov_access_{k}_mean_miles'
                    if den < 100:
                        reason = 'Fewer than 100 residents of this group (ACS estimate)'
                        emit(STEM, mid, gid, lvl, gname, None, race=(slug, lab), suppressed=True, reason=reason)
                        for t_ in (10, 30):
                            emit(STEM, f'nea_prov_access_{k}_beyond_{t_}mi_share', gid, lvl, gname, None, race=(slug, lab), suppressed=True, reason=reason)
                        continue
                    mean = sum((p[0] or 0) * dist[t] for p, t in zip(pop, tl)) / den
                    emit(STEM, mid, gid, lvl, gname, round(mean, 3), race=(slug, lab), denominator=den, denominator_moe=den_m, quality_flag='mean_moe_not_propagated')
                    for t_ in (10, 30):
                        sel = [(p, t) for p, t in zip(pop, tl) if dist[t] > t_]
                        num = sum(p[0] or 0 for p, t in sel)
                        num_m = math.sqrt(sum((p[1] or 0) ** 2 for p, t in sel))
                        pr, pm = c_prop_moe(num, num_m, den, den_m)
                        emit(STEM, f'nea_prov_access_{k}_beyond_{t_}mi_share', gid, lvl, gname, pr * 100, race=(slug, lab), numerator=num, denominator=den,
                             moe=None if pm is None else pm * 100, moe_level=0.90, quality_flag='derived_from_acs_tract_estimates')
    return report
