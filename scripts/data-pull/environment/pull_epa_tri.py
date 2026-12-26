"""EPA Toxics Release Inventory (TRI), Nebraska, every reporting year 1987-latest, at county, ZCTA (facility ZIP), census tract (point in polygon,
TIGER 2020) and place (point in polygon, TIGER 2020 place) level.

Source: TRI Basic Data Files (Envirofacts file service, https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/<year>_NE/csv), the
facility-by-chemical Form R / Form A records with release quantities. No key needed. Public domain (U.S. EPA); EPA asks that the TRI be cited.
Race: TRI has no person-level data, so these are AREA measures (race_group 'all'). A facility's location is its most recent reported coordinates
for every year (no facility in this file changes coordinates, ZIP or county between years).
Independent check: verify_epa_tri.py recomputes county-year cells from the Envirofacts REST tables (TRI_REPORTING_FORM, TRI_RELEASE_QTY, TRI_TRANSFER_QTY).
Output: public/data/geo_indicators_environment_epa_tri_<level>[_<y0>_<y1>].json (+ metadata in the scratch meta folder).
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import pulled_at  # noqa: E402
from epa_fetch_tri_csv import fetch_all  # noqa: E402
from epa_geo import Geo, good_point  # noqa: E402
from epa_echo import roster_ne  # noqa: E402
from epa_out import GeoNames, STAGE_DIR, check_new_ids, write_chunks  # noqa: E402
from epa_pop import pop  # noqa: E402
from epa_tri_core import facility_year, parse_basic_csv, per_100k, roll_up  # noqa: E402
from stage import add_meta, row  # noqa: E402

SRC = 'U.S. EPA Toxics Release Inventory (TRI), Basic Data Files'
ROWSRC = 'EPA TRI'
LAST_ACS = 2024  # latest ACS 5-year vintage published
IDS = {
    'facilities': ('nea_env_tri_facilities', 'Facilities reporting to the Toxics Release Inventory', 'count'),
    'total': ('nea_env_tri_releases_total', 'Toxic chemical releases, all media (TRI, pounds)', 'count'),
    'onsite': ('nea_env_tri_releases_onsite', 'Toxic chemical releases on site (TRI, pounds)', 'count'),
    'offsite': ('nea_env_tri_releases_offsite', 'Toxic chemical releases transferred off site for disposal (TRI, pounds)', 'count'),
    'air': ('nea_env_tri_releases_air', 'Toxic chemical releases to air (TRI, pounds)', 'count'),
    'water': ('nea_env_tri_releases_water', 'Toxic chemical releases to water (TRI, pounds)', 'count'),
    'land': ('nea_env_tri_releases_land', 'Toxic chemical releases to land and underground injection (TRI, pounds)', 'count'),
    'carcinogen': ('nea_env_tri_releases_carcinogens', 'Releases of TRI chemicals classed as carcinogens (pounds)', 'count'),
}
RATE = ('nea_env_tri_facilities_rate', 'Facilities reporting to the Toxics Release Inventory per 100,000 residents', 'rate_per_100k')
DEFS = {
    'facilities': 'Number of facilities that filed at least one TRI report (Form R or short Form A) for the reporting year, located in the area by their reported coordinates (tract, place), ZIP code (ZCTA) or county.',
    'total': 'Total pounds of TRI-listed toxic chemicals released by reporting facilities in the area in the reporting year: on-site releases to air, water, land and underground injection plus off-site transfers for disposal or release (TRI "total releases"). Dioxins reported in grams are converted to pounds. Form A reports carry no quantities.',
    'onsite': 'Pounds of TRI-listed chemicals released on site (air, water, land, underground injection) by reporting facilities in the area in the reporting year.',
    'offsite': 'Pounds of TRI-listed chemicals transferred off site to be disposed of or released (including the released share of transfers to sewage treatment plants), as reported by facilities in the area. Off-site transfers for recycling, energy recovery and treatment are not releases and are excluded.',
    'air': 'Pounds of TRI-listed chemicals released to air (fugitive plus stack) on site by reporting facilities in the area in the reporting year.',
    'water': 'Pounds of TRI-listed chemicals released to surface water on site by reporting facilities in the area in the reporting year.',
    'land': 'Pounds of TRI-listed chemicals released on site to land (landfills, land treatment, surface impoundments, other disposal) and to underground injection wells, by reporting facilities in the area in the reporting year.',
    'carcinogen': 'Total pounds released (on site plus off site) of TRI chemicals that the TRI program flags as carcinogens (OSHA-listed carcinogens). A flag on the chemical, not a measure of cancer risk or exposure.',
}


def county_fips_by_name(geo):
    return {v.replace(' County, NE', '').upper(): k for k, v in geo.counties.items()}


def build_facilities(forms, geo, quality=None):
    """{trifd: {...}} using the most recent record of each facility; geography via epa_geo.Geo."""
    latest = {}
    for f in forms:
        if f['trifd'] not in latest or f['year'] > latest[f['trifd']]['year']:
            latest[f['trifd']] = f
    cmap = county_fips_by_name(geo)
    fac = {}
    for t, f in latest.items():
        # The same facility in EPA's Facility Registry (via the FRS id) carries a collection method and an accuracy; TRI's own coordinate does not.
        # Precise FRS point -> use the FRS point (it differs from the TRI-reported point by more than 1 km for ~66 facilities); imprecise FRS
        # record -> no tract/place; no FRS record -> TRI's point is used and flagged.
        q = (quality or {}).get(f['frs'])
        ok = True if q is None else good_point(q[0], q[1])
        lat, lon = (f['lat'], f['lon']) if (q is None or not ok) else (q[2], q[3])
        a = geo.assign(lat, lon, f['zip'], cmap.get(f['county'].upper()), use_point=ok)
        a['flags'] = a['flags'] + (['frs_precision_unknown'] if q is None else []) + (['frs_point_used'] if (q is not None and ok and (lat, lon) != (f['lat'], f['lon'])) else [])
        fac[t] = {'trifd': t, 'frs': f['frs'], 'name': f['name'], 'city': f['city'], 'county_name': f['county'], 'zip': f['zip'][:5], 'lat': lat, 'lon': lon, 'tri_lat': f['lat'], 'tri_lon': f['lon'],
                  'last_year': f['year'], 'source_county': cmap.get(f['county'].upper()), **a}
    return fac


def main():
    raw = fetch_all()
    forms = []
    for y in sorted(raw):
        forms += parse_basic_csv(raw[y])
    years = sorted(raw)
    print('forms', len(forms), 'years', years[0], years[-1])
    geo = Geo()
    names = GeoNames(geo)
    rost, _snap, _ = roster_ne()
    quality = {r['RegistryID']: (r['FacCollectionMethod'], r['FacAccuracyMeters'], r['FacLat'], r['FacLong']) for r in rost}
    fac = build_facilities(forms, geo, quality)
    fy = facility_year(forms)
    json.dump({'facilities': fac, 'years': years}, open(os.path.join(STAGE_DIR, 'tri_facilities.json'), 'w'), indent=0)
    json.dump({f'{k[0]}|{k[1]}': v for k, v in fy.items()}, open(os.path.join(STAGE_DIR, 'tri_facility_year.json'), 'w'), indent=0)
    # geography maps per level (facility -> id)
    gmap = {'county': {t: f['county'] for t, f in fac.items()}, 'tract': {t: f['tract'] for t, f in fac.items()},
            'zcta': {t: f['zcta'] for t, f in fac.items()}, 'place': {t: f['place_id'] for t, f in fac.items()}}
    flags = {}
    for f in fac.values():
        for x in f['flags']:
            flags[x] = flags.get(x, 0) + 1
    print('facilities', len(fac), 'flags', flags, {lv: sum(1 for v in m.values() if v) for lv, m in gmap.items()})
    meta = {v[0]: v[1] for v in IDS.values()}
    meta[RATE[0]] = RATE[1]
    check_new_ids(meta)
    VINT = f'RY{years[0]}-{years[-1]}'
    manifest = {'source': SRC, 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_epa_tri.py'}
    allfiles = []
    pops = {}
    pfips = {b['city_id']: b['place_fips'] for b in geo.place_by_fips.values()}
    for level in ('county', 'tract', 'zcta', 'place'):
        agg = roll_up(fy, gmap[level])
        ever = sorted({g for (g, _y) in agg})
        if level == 'county':
            ever = sorted(geo.counties)  # complete grid: a county with no TRI facility is a true 0
        rows = []
        for g in ever:
            for y in years:
                a = agg.get((g, y))
                for m, (ind, label, unit) in IDS.items():
                    v = 0.0 if a is None else a[m]
                    v = round(v, 3) if m != 'facilities' else int(v)
                    rows.append(row(ind, label, level, g, names.name(level, g), v, y, unit, source=ROWSRC, vintage=VINT,
                                    **({} if m == 'facilities' else {'n_facilities': 0 if a is None else int(a['facilities'])})))
        # per-100k facility rate: county, place, ZCTA (ACS 5-year B01003 ending that year, 2009+; 2025 uses the 2024 vintage). No tract rates.
        if level != 'tract':
            for y in years:
                if y < 2009:
                    continue
                acs_y = min(y, LAST_ACS)
                key = (acs_y, level)
                if key not in pops:
                    pops[key] = pop(acs_y, level)
                pm = pops[key]
                for g in ever:
                    a = agg.get((g, y))
                    n = 0 if a is None else int(a['facilities'])
                    pe = pm.get(pfips[g]) if level == 'place' else pm.get(g)
                    den, moe = (pe if pe else (None, None))
                    val = per_100k(n, den)
                    extra = {'numerator': n, 'denominator': den, 'denominator_moe': moe, 'denominator_acs_year': acs_y}
                    if y > LAST_ACS:
                        extra['quality_flag'] = f'denominator_from_acs_{acs_y}'
                    rows.append(row(RATE[0], RATE[1], level, g, names.name(level, g), None if val is None else round(val, 4), y, RATE[2], source=ROWSRC,
                                    vintage=VINT,
                                    suppression_reason=None if val is not None else 'denominator_missing_or_below_100', **extra))
        base = f'geo_indicators_environment_epa_tri_{level}'
        res = write_chunks(base, rows, dict(manifest, geo_levels=[level]))
        for fn, n, y0, y1 in res:
            print(fn, n, y0, y1)
        allfiles += [r[0] for r in res]
    for m, (ind, label, unit) in IDS.items():
        pounds = m != 'facilities'
        add_meta(ind, label=label, subtopic='toxic_releases', unit='count', kind='count', decimals=0, direction='lower_better', comparableAcrossRaces=False,
                 measureType='total' if pounds else 'count', definition=DEFS[m], source='U.S. EPA Toxics Release Inventory (TRI) Basic Data Files, data.epa.gov Envirofacts',
                 vintage=f'reporting years {years[0]}-{years[-1]} (RY{years[-1]} as published {pulled_at()[:10]})', race_basis='not_applicable',
                 race_basis_note='Facilities have no race. These describe the area where reporting facilities are located, not who is exposed; race-specific exposure is a separate derived series.',
                 estimate_type='reported by facilities (self-reported, EPA-reviewed; no margin of error)', files=allfiles,
                 caveat='Reported releases are not exposure or risk. TRI covers only facilities in covered industries above employee and chemical thresholds. Absence of a row at tract, ZCTA or place level means no TRI facility was located there in any year; county rows are a complete grid (0 = no reporting facility).')
    add_meta(RATE[0], label=RATE[1], subtopic='toxic_releases', unit='rate_per_100k', kind='rate', decimals=1, direction='lower_better', comparableAcrossRaces=True,
             measureType='per_capita', definition='Facilities that filed a TRI report in the reporting year per 100,000 residents of the area (ACS 5-year total population ending that year, 2009 onward; 2025 uses the ACS 2024 population). County, place and ZCTA only; tract rates are not computed. Numerator and denominator (with the denominator margin of error) are carried.',
             source='U.S. EPA TRI Basic Data Files; U.S. Census Bureau ACS 5-year B01003', vintage=f'TRI {years[0]}-{years[-1]}; ACS 5-year 2009-{LAST_ACS}', race_basis='not_applicable',
             race_basis_note='Area measure (all residents); no race detail.', estimate_type='calculated; denominator is an ACS estimate (margin of error carried)', files=allfiles)
    print('files', allfiles)


if __name__ == '__main__':
    main()
