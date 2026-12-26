"""EPA facility and site inventories for Nebraska at county, ZCTA (facility ZIP), census tract and place level (point in polygon, TIGER 2020).

Sources (all open, no key, U.S. EPA public data):
  * ECHO facility search (https://echodata.epa.gov/echo/echo_rest_services.get_facilities + get_download, p_st=NE): every FRS facility with a
    program id or compliance record (47,683): RCRA handlers (LQG/SQG/VSQG/TSDF/transporter), RMP, NPDES (major), Clean Air Act (major), SEMS,
    and the compliance/enforcement fields (current violations, 5-year inspections, formal and informal actions, penalties, federal cases).
  * ECHO CWA service (cwa_rest_services): ICIS-NPDES permit records; CAFO permits are those whose PermitComponents contains CAFO.
  * Cleanups in My Community (CIMC) Sites FeatureServer (EPA OLEM): Superfund (NPL final/deleted, non-NPL), Brownfields (ACRES) properties and
    grants, RCRA corrective action (GPRA baseline).
Race: facilities have no race, so every row is an AREA measure (race_group all). Tract and place assignment uses ONLY coordinates precise enough
(not a state/county/ZIP/place-name centroid, accuracy <= 100 m); other facilities count in the county and ZIP rows only. County comes from the
tract when the point is usable, otherwise from the county FIPS the source publishes (never guessed from a city name). ZCTA = the facility's ZIP code
when it is a ZCTA id in geo_crosswalk.json (a mailing/street ZIP, not a boundary test).
Output: public/data/geo_indicators_environment_epa_sites_<level>.json (point-in-time inventory, year = snapshot year).
"""
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import http_json, pulled_at  # noqa: E402
from epa_echo import cwa_roster_ne, roster_ne  # noqa: E402
from epa_geo import Geo, good_point  # noqa: E402
from epa_out import GeoNames, STAGE_DIR, check_new_ids, write_chunks  # noqa: E402
from epa_pop import pop  # noqa: E402
from epa_sites_core import aggregate, cafo_facilities, cimc_measures, echo_measures, per_100k  # noqa: E402
from epa_sites_place import SF_MEASURES, UNCERTAIN_REASON, assign_superfund_places, city_index, uncertain_by_measure  # noqa: E402
from stage import add_meta, row  # noqa: E402

CIMC = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/ArcGIS/rest/services/Cleanups_in_my_Community_Sites/FeatureServer/0/query'
ACS_YEAR = 2024
SRC = {'echo': 'EPA ECHO', 'cimc': 'EPA CIMC', 'cwa': 'EPA ECHO NPDES'}

# key: (id suffix, label, unit, kind, measureType, subtopic, direction, source, definition)
W5 = 'The five-year window is the 20 most recently completed quarters plus the current quarter to the ECHO refresh date.'
SPEC = {
    'rcra_handlers': ('rcra_handlers', 'Hazardous waste handlers registered with the EPA (RCRAInfo)', 'count', 'count', 'count', 'hazardous_waste', 'neutral', 'echo',
                      'Facilities with a RCRAInfo handler record (generators of any size, transporters, treatment, storage and disposal facilities) in the area.'),
    'rcra_lqg': ('rcra_large_generators', 'Large quantity generators of hazardous waste', 'count', 'count', 'count', 'hazardous_waste', 'lower_better', 'echo',
                 'Facilities classified as RCRA large quantity generators (1,000 kg or more of hazardous waste, or more than 1 kg of acute hazardous waste, in a month).'),
    'rcra_sqg': ('rcra_small_generators', 'Small quantity generators of hazardous waste', 'count', 'count', 'count', 'hazardous_waste', 'neutral', 'echo',
                 'Facilities classified as RCRA small quantity generators (100 to under 1,000 kg of hazardous waste in a month).'),
    'rcra_vsqg': ('rcra_very_small_generators', 'Very small quantity generators of hazardous waste', 'count', 'count', 'count', 'hazardous_waste', 'neutral', 'echo',
                  'Facilities classified as RCRA very small quantity generators (100 kg or less of hazardous waste in a month).'),
    'rcra_tsdf': ('rcra_tsdf', 'Hazardous waste treatment, storage and disposal facilities', 'count', 'count', 'count', 'hazardous_waste', 'lower_better', 'echo',
                  'Facilities classified as RCRA treatment, storage and disposal facilities (operating or legacy).'),
    'rcra_transporter': ('rcra_transporters', 'Hazardous waste transporters', 'count', 'count', 'count', 'hazardous_waste', 'neutral', 'echo',
                         'Facilities (terminals and offices) registered as hazardous waste transporters in RCRAInfo.'),
    'rcra_corrective_action': ('rcra_corrective_action', 'RCRA corrective action sites (GPRA baseline)', 'count', 'count', 'count', 'hazardous_waste', 'lower_better', 'cimc',
                               'Hazardous waste facilities on EPA\'s RCRA Corrective Action GPRA baseline (sites needing or undergoing cleanup of releases), as listed in Cleanups in My Community.'),
    'rmp': ('rmp_facilities', 'Facilities with a Risk Management Plan', 'count', 'count', 'count', 'chemical_safety', 'lower_better', 'echo',
            'Facilities that registered a Risk Management Program plan with the EPA because they hold more than a threshold quantity of a regulated hazardous chemical.'),
    'npdes_permitted': ('npdes_facilities', 'Facilities with a Clean Water Act discharge permit', 'count', 'count', 'count', 'water_discharge', 'neutral', 'echo',
                        'Facilities with an NPDES (Clean Water Act) permit record in ICIS-NPDES, including general-permit coverage and terminated permits.'),
    'npdes_major': ('npdes_major_dischargers', 'Major Clean Water Act dischargers', 'count', 'count', 'count', 'water_discharge', 'lower_better', 'echo',
                    'NPDES facilities designated as major dischargers (larger municipal and industrial facilities).'),
    'cafo_active': ('cafo_active', 'Livestock feeding operations with an active discharge permit', 'count', 'count', 'count', 'water_discharge', 'neutral', 'cwa',
                    'Concentrated animal feeding operations (CAFOs) with an NPDES permit record whose permit is effective or administratively continued (ICIS-NPDES permit component CAFO). One facility counts once even with several permit records.'),
    'cafo_all': ('cafo_any_permit', 'Livestock feeding operations with any discharge permit record', 'count', 'count', 'count', 'water_discharge', 'neutral', 'cwa',
                 'Concentrated animal feeding operations with any NPDES permit record in ICIS-NPDES, including terminated and expired permits.'),
    'caa_permitted': ('caa_facilities', 'Facilities with a Clean Air Act permit record', 'count', 'count', 'count', 'air_permits', 'neutral', 'echo',
                      'Facilities with an ICIS-Air record (Clean Air Act permits, from major sources to small minor sources).'),
    'caa_major': ('caa_major_sources', 'Major Clean Air Act sources', 'count', 'count', 'count', 'air_permits', 'lower_better', 'echo',
                  'Facilities whose Clean Air Act permit classifies them as a major emissions source.'),
    'sems_records': ('superfund_records', 'Facilities with a Superfund site record', 'count', 'count', 'count', 'superfund', 'neutral', 'echo',
                     'Facilities linked to a Superfund Enterprise Management System (SEMS) site record: the broad inventory including sites assessed and found not to need federal cleanup.'),
    'sf_npl_final': ('superfund_npl_final', 'Superfund National Priorities List sites (final)', 'count', 'count', 'count', 'superfund', 'lower_better', 'cimc',
                     'Sites on the Superfund National Priorities List (final listing), the most serious uncontrolled hazardous waste sites.'),
    'sf_npl_proposed': ('superfund_npl_proposed', 'Superfund National Priorities List sites (proposed)', 'count', 'count', 'count', 'superfund', 'lower_better', 'cimc',
                        'Sites proposed for the Superfund National Priorities List.'),
    'sf_npl_deleted': ('superfund_npl_deleted', 'Superfund National Priorities List sites (deleted)', 'count', 'count', 'count', 'superfund', 'neutral', 'cimc',
                       'Sites deleted from the Superfund National Priorities List after cleanup goals were met.'),
    'sf_non_npl': ('superfund_non_npl', 'Superfund sites not on the National Priorities List', 'count', 'count', 'count', 'superfund', 'lower_better', 'cimc',
                   'Superfund program sites in Cleanups in My Community that are not on the National Priorities List (assessment, removal or other cleanup programs).'),
    'sf_all': ('superfund_sites', 'Superfund sites in Cleanups in My Community', 'count', 'count', 'count', 'superfund', 'lower_better', 'cimc',
               'All Superfund sites listed in Cleanups in My Community (NPL and non-NPL).'),
    'bf_properties': ('brownfield_properties', 'Brownfield properties in the EPA cleanup program database', 'count', 'count', 'count', 'brownfields', 'neutral', 'cimc',
                      'Properties recorded in EPA\'s ACRES (Assessment, Cleanup and Redevelopment Exchange System) Brownfields database.'),
    'bf_assessment_grants': ('brownfield_assessment_grants', 'Brownfield properties with assessment grant funding', 'count', 'count', 'count', 'brownfields', 'neutral', 'cimc',
                             'Brownfield properties flagged in Cleanups in My Community as supported by a Brownfield Assessment Grant.'),
    'bf_cleanup_grants': ('brownfield_cleanup_grants', 'Brownfield properties with cleanup grant funding', 'count', 'count', 'count', 'brownfields', 'neutral', 'cimc',
                          'Brownfield properties flagged in Cleanups in My Community as supported by a Brownfield Cleanup Grant.'),
    'bf_ready_for_reuse': ('brownfield_ready_for_reuse', 'Brownfield properties ready for reuse', 'count', 'count', 'count', 'brownfields', 'higher_better', 'cimc',
                           'Brownfield properties flagged in Cleanups in My Community as ready for anticipated reuse.'),
    'bf_state_tribal_128a': ('brownfield_state_tribal_128a', 'Brownfield properties supported by state or tribal response program grants', 'count', 'count', 'count', 'brownfields', 'neutral', 'cimc',
                             'Brownfield properties flagged in Cleanups in My Community as supported by a CERCLA 128(a) State and Tribal Response Program grant.'),
    'echo_sig_violation': ('echo_significant_violation', 'Facilities currently in significant violation', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                           'Facilities flagged by ECHO as currently in significant violation or significant noncompliance (Clean Air Act high priority violator, Clean Water Act significant noncompliance, RCRA significant noncompliance) at the latest quarter.'),
    'echo_current_violation': ('echo_current_violation', 'Facilities with a current violation', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                               'Facilities flagged by ECHO as having a current violation under the Clean Air Act, Clean Water Act, RCRA or Safe Drinking Water Act.'),
    'echo_violation_3yr': ('echo_violation_3yr', 'Facilities with a violation in the last three years', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                           'Facilities flagged by ECHO as having had a violation within the last three years.'),
    'echo_inspected_5yr': ('echo_inspected_5yr', 'Facilities inspected in the last five years', 'count', 'count', 'count', 'enforcement', 'neutral', 'echo',
                           'Facilities with at least one inspection or compliance evaluation in the last five years. ' + W5),
    'echo_formal_5yr': ('echo_formal_action_facilities', 'Facilities with a formal enforcement action in the last five years', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                        'Facilities with at least one formal enforcement action in the last five years. ' + W5),
    'echo_informal_5yr': ('echo_informal_action_facilities', 'Facilities with an informal enforcement action in the last five years', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                          'Facilities with at least one informal enforcement action (such as a notice of violation) in the last five years. ' + W5),
    'echo_inspections_5yr': ('echo_inspections', 'Inspections and compliance evaluations in the last five years', 'count', 'count', 'count', 'enforcement', 'neutral', 'echo',
                             'Number of inspections and compliance evaluations under the Clean Air Act, Clean Water Act and RCRA at facilities in the area, counted as in EPA\'s official inspection counts. ' + W5),
    'echo_formal_actions_5yr': ('echo_formal_actions', 'Formal enforcement actions in the last five years', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                                'Number of formal enforcement actions taken against facilities in the area under the Clean Air Act, Clean Water Act and RCRA. ' + W5),
    'echo_informal_actions_5yr': ('echo_informal_actions', 'Informal enforcement actions in the last five years', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                                  'Number of informal enforcement actions (notices of violation and similar) taken against facilities in the area. ' + W5),
    'echo_penalties_5yr': ('echo_penalties', 'Enforcement penalties assessed in the last five years (dollars)', 'usd', 'amount', 'total', 'enforcement', 'neutral', 'echo',
                           'Total dollars of assessed or final penalties against facilities in the area (Clean Air Act, Clean Water Act, RCRA). ' + W5),
    'fec_cases_5yr': ('echo_federal_cases', 'Federal enforcement cases in the last five years', 'count', 'count', 'count', 'enforcement', 'lower_better', 'echo',
                      'Number of federal civil and criminal enforcement cases (ICIS FE&C) tied to facilities in the area in the last five years.'),
}
TRACT_DROP = ('sf_npl_final', 'sf_npl_proposed', 'sf_npl_deleted', 'sf_all')  # not staged at tract level (see the row loop)
CAVEAT = ('Point-in-time inventory. Tract and place counts include only facilities with precise coordinates (not state, county, ZIP or place-name centroids; accuracy 100 m or better); other facilities appear in county and ZIP rows only, '
          'so a 0 at tract or place level can hide imprecisely located facilities. ZIP rows use the facility ZIP code (mailing/street ZIP), not a ZCTA boundary test, and omit facilities with no ZIP.')
CAVEAT_SF = ('Point-in-time inventory. County and ZIP counts use every site. EPA publishes most Superfund sites, and all National Priorities List sites, with a point accurate only to 17-35 km or not at all, so no tract count is staged for the NPL series '
             'and tract Superfund counts cover only sites with a point accurate to 100 m. Place counts place a site by its trusted point or, for an untrusted point, by its own city field when the published point falls in that same place; '
             'where the two disagree the place value is empty (site_location_uncertain) rather than a count that may be too low. ZIP rows use the facility ZIP code, not a ZCTA boundary test.')
RATE_MIN_STATE_TOTAL = 90  # per-100k rates only for counts large enough to be meaningful statewide


def nid(suffix):
    return 'nea_env_' + suffix


def _norm(n):
    n = (n or '').upper()
    n = n[:-7] if n.strip().endswith(' COUNTY') else n
    return ''.join(ch for ch in n if ch.isalpha())


def exact_county(name, geo):
    """Match a source county NAME (as published in the facility record) to a Nebraska county after dropping case, spaces, punctuation and a trailing
    'County' (so 'MC PHERSON' = McPherson). Anything else ('PORTABLE SOURCE', blank, other states' counties) is NOT matched: no guessing from city names."""
    n = _norm(name)
    if not n:
        return None
    return next((k for k, v in geo.counties.items() if _norm(v.replace(' County, NE', '')) == n), None)


def main():
    geo = Geo()
    names = GeoNames(geo)
    rost, snap, rsum = roster_ne()
    qual = {r['RegistryID']: (r['FacCollectionMethod'], r['FacAccuracyMeters']) for r in rost}
    recs, stats = [], {}

    def add_rec(src, rid, name, lat, lon, zipc, src_fips, county_name, meas, method, acc, known, city=None):
        ok = good_point(method, acc) if known else True
        by_fips = src_fips if src_fips in geo.counties else None
        by_name = exact_county(county_name, geo)
        # precise point: the point decides the county (source value only used to flag a difference); imprecise point: the county NAME the record
        # itself publishes first (as ECHO's own county filter does), then the source's FIPS field
        src_c = (by_fips or by_name) if ok else (by_name or by_fips)
        a = geo.assign(lat, lon, zipc, src_c, use_point=ok)
        recs.append({'src': src, 'id': rid, 'name': name, 'city': city, 'zip': (zipc or '')[:5], 'lat': lat, 'lon': lon, 'meas': meas, 'tract': a['tract'], 'county': a['county'],
                     'place': a['place_id'], 'zcta': a['zcta'], 'flags': a['flags'], 'precise': ok and known})

    for r in rost:
        add_rec('echo', r['RegistryID'], r['FacName'], r['FacLat'], r['FacLong'], r['FacZip'], r['FacDerivedStctyFIPS'], r['FacCounty'], echo_measures(r),
                r['FacCollectionMethod'], r['FacAccuracyMeters'], True)
    # CIMC
    cim, off = [], 0
    while True:
        d = http_json(CIMC + '?' + 'where=' + "STATE_CODE%3D%27NE%27" + f'&outFields=*&returnGeometry=false&orderByFields=OBJECTID&resultOffset={off}&resultRecordCount=1000&f=json')
        fs = [f['attributes'] for f in d['features']]
        cim += fs
        if not d.get('exceededTransferLimit'):
            break
        off += len(fs)
    refresh = max((a.get('DATA_REFRESH_DT') or 0) for a in cim)
    cimc_date = datetime.datetime.fromtimestamp(refresh / 1000, datetime.timezone.utc).strftime('%Y-%m-%d')
    for a in cim:
        q = qual.get(a.get('REGISTRY_ID'))
        add_rec('cimc', a.get('REGISTRY_ID'), a.get('PRIMARY_NAME'), a.get('LATITUDE'), a.get('LONGITUDE'), a.get('POSTAL_CODE'), None, a.get('COUNTY_NAME'),
                cimc_measures(a), q[0] if q else '', q[1] if q else '', bool(q), city=a.get('CITY_NAME'))
    # CAFO (ECHO CWA)
    cwa = cwa_roster_ne(snap)
    caf = cafo_facilities(cwa)
    for k, d in caf.items():
        r = d['row']
        q = qual.get(r.get('RegistryID'))
        add_rec('cwa', k, r.get('CWPName'), r.get('FacLat'), r.get('FacLong'), r.get('CWPZip'), r.get('FacFIPSCode'), r.get('CWPCounty'),
                {'cafo_all': 1, 'cafo_active': 1 if d['active'] else 0}, q[0] if q else '', q[1] if q else '', bool(q))
    # Superfund sites with an untrusted point: place by the site's own city field only when the point agrees (epa_sites_place.py); otherwise the place value is withheld
    sfp = assign_superfund_places(recs, geo, city_index(geo.place_by_fips))
    sf_unc = uncertain_by_measure(recs)
    json.dump({'summary': {k: v for k, v in sfp.items() if k != 'by_site'}, 'uncertain_places': {m: sorted(v) for m, v in sf_unc.items()}, 'sites': sfp['by_site']},
              open(os.path.join(STAGE_DIR, 'sites_superfund_place.json'), 'w'), indent=1)
    print('superfund place assignment', {k: v for k, v in sfp.items() if k != 'by_site'}, {m: len(v) for m, v in sf_unc.items()})
    print('records', len(recs), {s: sum(1 for r in recs if r['src'] == s) for s in SRC}, 'cimc refresh', cimc_date)
    json.dump([{k: v for k, v in r.items() if k != 'meas'} | {'meas': {m: x for m, x in r['meas'].items() if x}} for r in recs],
              open(os.path.join(STAGE_DIR, 'sites_facilities.json'), 'w'))
    meta = {nid(v[0]): v[1] for v in SPEC.values()}
    # rate ids
    totals = {m: sum(r['meas'].get(m, 0) for r in recs) for m in SPEC}
    rate_keys = [m for m in SPEC if SPEC[m][2] == 'count' and totals[m] >= RATE_MIN_STATE_TOTAL]
    rate_label = lambda m: SPEC[m][1] + ' per 100,000 residents'  # noqa: E731
    for m in rate_keys:
        meta[nid(SPEC[m][0] + '_rate')] = rate_label(m)
    check_new_ids(meta)
    year = int(snap[:4])
    vint = {'echo': f'ECHO {snap}', 'cimc': f'CIMC {cimc_date}', 'cwa': f'ECHO {snap}'}
    levels = {
        'county': (sorted(geo.counties), lambda r: r['county']),
        'tract': (sorted(set(geo.tr.shapes) & geo.tract_ids), lambda r: r['tract']),
        'zcta': (sorted(geo.zcta_ids), lambda r: r['zcta']),
        'place': (sorted(b['city_id'] for b in geo.place_by_fips.values() if b['place_fips'] in geo.pl.shapes), lambda r: r['place']),
    }
    pfips = {b['city_id']: b['place_fips'] for b in geo.place_by_fips.values()}
    manifest = {'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_epa_sites.py'}
    files, located = [], {}
    for level, (gids, keyfn) in levels.items():
        agg = {}
        for m in SPEC:
            sub = [r for r in recs if m in r['meas']]
            kf = (lambda r: r['place_sf'] if 'place_sf' in r else r['place']) if (level == 'place' and m in SF_MEASURES) else keyfn
            for g, d in aggregate(sub, kf, [m]).items():
                agg.setdefault(g, {}).update(d)
        located[level] = {m: sum(a.get(m, 0) for a in agg.values()) for m in SPEC}
        pm = pop(ACS_YEAR, level) if level != 'tract' else {}
        rows = []
        for m, (suf, label, unit, kind, mtype, sub_t, dirn, srck, defn) in SPEC.items():
            if m == 'sf_npl_proposed' and totals[m] == 0:
                continue  # no proposed NPL site in Nebraska at the snapshot: nothing to stage (ledger records it)
            qf = {'tract': 'precise_points_only', 'place': 'precise_points_only', 'zcta': 'zip_listed_only', 'county': None}[level]
            if level == 'tract' and m in TRACT_DROP:
                continue  # no point is precise enough to place these sites in a tract (NPL sites carry a stated accuracy of 17-35 km): a 0 would be wrong, so the series stops at place/ZIP/county
            if level == 'place' and m in SF_MEASURES:
                qf = 'city_name_and_point_checked'
            unc = sf_unc[m] if (level == 'place' and m in SF_MEASURES) else ()
            for g in gids:
                if g in unc:  # a Superfund site that may belong to this place could not be placed with confidence: publish no value rather than a count that may be too low
                    rows.append(row(nid(suf), label, level, g, names.name(level, g), None, year, unit, source=SRC[srck], vintage=vint[srck], quality_flag=qf, suppression_reason=UNCERTAIN_REASON))
                    continue
                v = agg.get(g, {}).get(m, 0)
                v = round(v, 2) if unit == 'usd' else int(v)
                rows.append(row(nid(suf), label, level, g, names.name(level, g), v, year, unit, source=SRC[srck], vintage=vint[srck], quality_flag=qf))
            if m in rate_keys and level != 'tract':
                for g in gids:
                    n = int(agg.get(g, {}).get(m, 0))
                    pe = pm.get(pfips[g]) if level == 'place' else pm.get(g)
                    den, moe = pe if pe else (None, None)
                    val = per_100k(n, den)
                    uncertain = g in unc
                    rows.append(row(nid(suf + '_rate'), rate_label(m), level, g, names.name(level, g), None if (val is None or uncertain) else round(val, 4), year, 'rate_per_100k',
                                    source=SRC[srck], vintage=vint[srck], quality_flag=qf, numerator=None if uncertain else n, denominator=den, denominator_moe=moe, denominator_acs_year=ACS_YEAR,
                                    suppression_reason=UNCERTAIN_REASON if uncertain else (None if val is not None else 'denominator_missing_or_below_100')))
        res = write_chunks(f'geo_indicators_environment_epa_sites_{level}', rows, dict(manifest, geo_levels=[level], source='U.S. EPA ECHO / CIMC'))
        for fn, n, y0, y1 in res:
            print(fn, n)
            files.append(fn)
    json.dump({'located': located, 'totals': totals}, open(os.path.join(STAGE_DIR, 'sites_located.json'), 'w'), indent=1)
    for m, (suf, label, unit, kind, mtype, sub_t, dirn, srck, defn) in SPEC.items():
        if m == 'sf_npl_proposed' and totals[m] == 0:
            continue
        add_meta(nid(suf), label=label, subtopic=sub_t, unit=unit, kind=kind, decimals=0, direction=dirn, comparableAcrossRaces=False, measureType=mtype, definition=defn,
                 source={'echo': 'U.S. EPA Enforcement and Compliance History Online (ECHO) facility data', 'cimc': 'U.S. EPA Cleanups in My Community (CIMC) Sites service',
                         'cwa': 'U.S. EPA ECHO Clean Water Act (ICIS-NPDES) permit data'}[srck],
                 vintage=vint[srck], race_basis='not_applicable',
                 race_basis_note='Facilities and sites have no race; these describe where regulated facilities are located, not who is exposed. No race-specific values exist.',
                 estimate_type='administrative records (no margin of error)', files=[f for f in files if not (m in TRACT_DROP and '_tract' in f)],
                 caveat=CAVEAT_SF if m in SF_MEASURES else CAVEAT)
    for m in rate_keys:
        suf, label, unit, kind, mtype, sub_t, dirn, srck, defn = SPEC[m]
        add_meta(nid(suf + '_rate'), label=rate_label(m), subtopic=sub_t, unit='rate_per_100k', kind='rate', decimals=1, direction=dirn, comparableAcrossRaces=True, measureType='per_capita',
                 definition=defn.rstrip('.') + f'. Expressed per 100,000 residents (ACS {ACS_YEAR} 5-year total population, B01003); county, place and ZIP only. Numerator and denominator (with margin of error) are carried.',
                 source=meta_src(srck), vintage=vint[srck], race_basis='not_applicable', race_basis_note='Area measure (all residents).',
                 estimate_type='calculated (facility count / ACS population)', files=[f for f in files if '_tract' not in f], caveat=CAVEAT_SF if m in SF_MEASURES else CAVEAT)
    print('files', files)


def meta_src(k):
    return {'echo': 'U.S. EPA ECHO facility data; U.S. Census Bureau ACS 5-year B01003', 'cimc': 'U.S. EPA Cleanups in My Community; U.S. Census Bureau ACS 5-year B01003',
            'cwa': 'U.S. EPA ECHO (ICIS-NPDES); U.S. Census Bureau ACS 5-year B01003'}[k]


if __name__ == '__main__':
    main()
