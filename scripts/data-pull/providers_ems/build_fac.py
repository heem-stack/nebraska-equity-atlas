"""Facility counts and capacity: CMS (hospitals/Provider of Services, RHC, SNF, HHA, hospice, dialysis, OTP, Medicare ambulance suppliers),
HRSA health center sites, SAMHSA treatment locator, Nebraska DHHS trauma designations and EMS licence totals. Supply measures only."""
import json, os, sys, collections, re
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from framework import *
import geo_assign as ga
from geocode import akey
from county_fallback import resolve as resolve_county

STEM = 'geo_indicators_providers_ems_facilities_2026'
CMS = 'CMS data.cms.gov (Provider of Services file and Medicare enrollment files; snapshot 2026-12)'
HRSA = 'HRSA Data Warehouse: Health Center Service Delivery and Look-Alike Sites (snapshot 2026-12-23)'
SAMHSA = 'SAMHSA Behavioral Health Treatment Services Locator (findtreatment.gov, snapshot 2026-12)'
DHHS = 'Nebraska DHHS, Office of Emergency Health Systems (published list / web page)'
FAC_MEAS = {}   # key -> (label, definition, source, sub, rate_label or None)


def fdef(key, label, definition, source, sub, rate=True, direction='higher_better', per_unit=100000, per_label='per 100,000 residents'):
    define(f'nea_prov_fac_{key}_count', f'{label} (count)', 'count', 'count', 0, 'neutral', definition, source, '2026 snapshot', sub, measure_type='count')
    if rate:
        define(f'nea_prov_fac_{key}_per{"100k" if per_unit == 100000 else "1k"}', f'{label} {per_label}', 'rate', 'rate', 1 if per_unit == 100000 else 2, direction,
               definition + f' Divided by the area population (all races) {per_label}.', source, '2026 snapshot', sub, per=per_label, measure_type='rate',
               estimate_type='complete count over a population estimate')
    FAC_MEAS[key] = rate


def build(G, loc, npi_geo, recs_by_npi):
    """G: framework.Geo; loc: located.json addr map; npi_geo: npi -> {level: id} for every NPPES record; returns (point records) for access build."""
    cms = json.load(open(os.path.join(c.STAGE, 'cms_ne.json'), encoding='utf-8'))['datasets']
    hrsa = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    sam = json.load(open(os.path.join(c.STAGE, 'samhsa_ne.json'), encoding='utf-8'))['rows_ne']
    state = json.load(open(os.path.join(c.STAGE, 'state_ne.json'), encoding='utf-8'))
    S = G.S
    pts = {}      # facility type -> list of dict(id, geo{level:id}, lon, lat, w)
    fdef('hospitals', 'Medicare-certified hospitals', 'Hospitals active in the CMS Provider of Services file (all types: short-term acute care, critical access, rural emergency, children\'s, rehabilitation, long-term, psychiatric, VA and military), by location of the facility.', CMS, 'facilities')
    fdef('hospitals_acute', 'Short-term acute care hospitals', 'Active short-term acute care hospitals (Provider of Services subtype 01).', CMS, 'facilities')
    fdef('hospitals_cah', 'Critical access hospitals', 'Active critical access hospitals (Provider of Services subtype 11): rural hospitals with 25 or fewer acute beds.', CMS, 'facilities')
    fdef('hospitals_reh', 'Rural emergency hospitals', 'Active rural emergency hospitals (Provider of Services subtype 28; a designation open to hospitals from 2023).', CMS, 'facilities', rate=False)
    fdef('hospital_beds', 'Certified hospital beds', 'Certified beds of active hospitals in the CMS Provider of Services file (BED_CNT, as reported by each hospital to CMS; a hospital that reports no certified beds contributes zero).', CMS, 'facilities', per_unit=1000, per_label='per 1,000 residents')
    fdef('rural_health_clinics', 'Medicare rural health clinics', 'Rural health clinics enrolled in Medicare (CMS Rural Health Clinic Enrollments; one per CMS certification number).', CMS, 'facilities')
    fdef('health_center_sites', 'Federally qualified health center sites', 'Active HRSA-funded health center service delivery sites (federally qualified health centers; the HRSA file also lists look-alike sites under a separate type, none are listed for Nebraska). Includes seasonal and school-based sites.', HRSA, 'facilities')
    fdef('nursing_homes', 'Medicare/Medicaid-certified nursing homes', 'Skilled nursing facilities enrolled in Medicare (CMS Skilled Nursing Facility Enrollments; one per certification number).', CMS, 'facilities')
    fdef('nursing_home_residents', 'Residents of certified nursing homes', 'Total residents on the survey date of certified nursing homes (CMS Long-Term Care Facility Characteristics).', CMS, 'facilities', rate=False)
    fdef('home_health_agencies', 'Medicare home health agencies', 'Home health agencies enrolled in Medicare (CMS Home Health Agency Enrollments).', CMS, 'facilities')
    fdef('hospices', 'Medicare hospice providers', 'Hospices enrolled in Medicare (CMS Hospice Enrollments).', CMS, 'facilities')
    fdef('dialysis_facilities', 'Medicare dialysis facilities', 'Dialysis facilities in the CMS Medicare Dialysis Facilities file (one per certification number), located by the NPPES practice address of the facility NPI.', CMS, 'facilities')
    fdef('opioid_treatment_programs', 'Medicare-enrolled opioid treatment programs', 'Opioid treatment programs enrolled in Medicare (CMS Opioid Treatment Program Providers).', CMS, 'behavioral_health', rate=False)
    fdef('samhsa_substance_use', 'Substance use treatment facilities', 'Facilities in the SAMHSA treatment locator that list substance use treatment as a type of care.', SAMHSA, 'behavioral_health')
    fdef('samhsa_mental_health', 'Mental health treatment facilities', 'Facilities in the SAMHSA treatment locator that list mental health treatment as a type of care.', SAMHSA, 'behavioral_health')
    fdef('samhsa_buprenorphine', 'Treatment facilities using buprenorphine for opioid use disorder', 'SAMHSA locator facilities that list buprenorphine among the opioid medications used in treatment.', SAMHSA, 'behavioral_health', rate=False)
    fdef('medicare_ambulance_suppliers', 'Medicare-enrolled ambulance suppliers', 'Part B ambulance service suppliers in the Medicare Fee-For-Service Public Provider Enrollment file (one per NPI), located by the NPPES practice address of the NPI. Counts suppliers, not vehicles or stations; many services bill through a parent organisation.', CMS, 'ems')
    fdef('trauma_designated_hospitals', 'State-designated trauma hospitals', 'Hospitals on the Nebraska DHHS Trauma Designated Hospitals list (levels I to IV, list last updated 2025-01-10), located by hospital city and name matched to the CMS hospital file.', DHHS, 'ems', rate=False)
    fdef('trauma_level_i_to_iii', 'Trauma hospitals designated level I, II or III', 'Hospitals on the Nebraska DHHS trauma list designated Level I, Level II, Level III or Pediatric Level II (advanced or comprehensive care); Level IV (basic) hospitals are excluded.', DHHS, 'ems', rate=False)

    cnt = collections.defaultdict(collections.Counter)
    fb_methods = collections.Counter()
    def add(key, geo, w=1):
        for lvl, g in geo.items():
            cnt[key][f'{lvl}:{g}'] += w
    def geo_from_loc(L):
        return G.geo_of(L) if L else {'state': '31'}

    # --- CMS hospitals (Provider of Services) --------------------------------------------------------
    hosp = []
    for r in cms['pos_hospital']['rows']:
        if r['PGM_TRMNTN_CD'] != '00':
            continue
        L = loc.get(akey(r['ST_ADR'], r['CITY_NAME'], r['ZIP_CD'])) or {}
        gg = geo_from_loc(L)
        cty = '31' + r['FIPS_CNTY_CD'] if r.get('FIPS_CNTY_CD') else None
        if cty in S['county']:
            gg['county'] = cty            # CMS-reported FIPS county is authoritative for hospitals
        sb = r['PRVDR_CTGRY_SBTYP_CD']
        beds = int(r['BED_CNT']) if r['BED_CNT'].strip().isdigit() else 0
        h = {'name': r['FAC_NAME'], 'city': r['CITY_NAME'], 'ccn': r['PRVDR_NUM'], 'sub': sb, 'beds': beds, 'geo': gg, 'lon': L.get('lon'), 'lat': L.get('lat')}
        hosp.append(h)
        add('hospitals', gg)
        if sb == '01': add('hospitals_acute', gg)
        if sb == '11': add('hospitals_cah', gg)
        if sb == '28': add('hospitals_reh', gg)
        add('hospital_beds', gg, beds)
    pts['hospital'] = [h for h in hosp if h['sub'] in ('01', '11', '28', '06') and h['lon'] is not None]

    # --- CMS enrollment files (unique CCN, address geocoded) ------------------------------------------
    def enr(key, ds, ccn='CCN', npi='NPI'):
        seen = set()
        out = []
        for r in cms[ds]['rows']:
            idk = r.get(ccn) or r.get(npi)
            if not idk or idk in seen:
                continue
            seen.add(idk)
            L = loc.get(akey(r.get('ADDRESS LINE 1'), r.get('CITY'), r.get('ZIP CODE'))) or {}
            gg = geo_from_loc(L)
            add(key, gg)
            out.append({'id': idk, 'name': r.get('ORGANIZATION NAME'), 'geo': gg, 'lon': L.get('lon'), 'lat': L.get('lat')})
        return out
    rhc = enr('rural_health_clinics', 'enr_rhc')
    snf = enr('nursing_homes', 'enr_snf')
    hha = enr('home_health_agencies', 'enr_hha')
    enr('hospices', 'enr_hospice')
    snf_by_ccn = {s['id']: s for s in snf}
    for r in cms['ltc']['rows']:
        s = snf_by_ccn.get(r['Provider Number'])
        res = int(r['Total Residents'] or 0)
        if s:
            add('nursing_home_residents', s['geo'], res)
        else:
            # certified nursing home with no Medicare enrollment record: the county comes from CMS's own Provider of Services FIPS code for the same CCN
            # (or the ZIP polygon as a last resort), so that the state total equals the sum of the counties
            z = r['Zip Code'][:5]
            cty, how = resolve_county(r['Provider Number'], z, set(S['county']))
            fb_methods[how] += 1
            add('nursing_home_residents', {'state': '31', **({'county': cty} if cty else {}), **({'zcta': z} if z in S['zcta'] else {})}, res)
    # OTP (NPI) via enrollment address
    for r in cms['otp']['rows']:
        L = loc.get(akey(r.get('ADDRESS LINE 1'), r.get('CITY'), r.get('ZIP'))) or {}
        add('opioid_treatment_programs', geo_from_loc(L))
    # dialysis: unique CCN, location by NPI -> NPPES practice address
    seen = set(); dial = []
    for r in cms['dialysis']['rows']:
        if r['CCN'] in seen:
            continue
        seen.add(r['CCN'])
        gg = npi_geo.get(r['NPI'])
        if gg is None:
            cty, how = resolve_county(r['CCN'], None, set(S['county']))
            fb_methods['dialysis_' + how] += 1
            gg = {'state': '31', **({'county': cty} if cty else {})}
        add('dialysis_facilities', gg)
        dial.append({'id': r['CCN'], 'geo': gg})
    # Medicare ambulance suppliers (PPEF, unique NPI) via NPPES practice location
    amb_seen = set(); amb_unlocated = 0
    for r in cms['ppef']['rows']:
        if r['PROVIDER_TYPE_DESC'] != 'PART B SUPPLIER - AMBULANCE SERVICE SUPPLIER' or r['NPI'] in amb_seen:
            continue
        amb_seen.add(r['NPI'])
        gg = npi_geo.get(r['NPI'])
        if gg is None:
            amb_unlocated += 1
            gg = {'state': '31'}
        add('medicare_ambulance_suppliers', gg)
    pts['ambulance'] = [{'id': n, 'geo': recs_by_npi[n]['geo'], 'lon': recs_by_npi[n]['lon'], 'lat': recs_by_npi[n]['lat']}
                        for n in amb_seen if n in recs_by_npi and recs_by_npi[n].get('lon') is not None]

    # --- HRSA health center sites (coordinates -> polygons; county from HRSA FIPS) ----------------------
    hc = [r for r in hrsa['hc_sites'] if r['Site Status Description'] == 'Active']
    xy = [(float(r['Geocoding Artifact Address Primary X Coordinate']), float(r['Geocoding Artifact Address Primary Y Coordinate'])) for r in hc]
    pg = ga.points_to_geo(xy)
    hc_pts = []
    for r, (lon, lat), p in zip(hc, xy, pg):
        gg = {'state': '31'}
        cty = r['State and County Federal Information Processing Standard Code']
        if cty in S['county']: gg['county'] = cty
        if p.get('tract') in S['tract']: gg['tract'] = p['tract']
        z = r['Site Postal Code'][:5]
        if z in S['zcta']: gg['zcta'] = z
        if p.get('place_fips') in S['place_by_fips']: gg['place'] = S['place_by_fips'][p['place_fips']]
        add('health_center_sites', gg)
        hc_pts.append({'id': r['BPHC Assigned Number'], 'geo': gg, 'lon': lon, 'lat': lat})
    pts['primary_care_site'] = hc_pts + [{'id': 'rhc:' + s['id'], 'geo': s['geo'], 'lon': s['lon'], 'lat': s['lat']} for s in rhc if s['lon'] is not None]

    # --- SAMHSA ---------------------------------------------------------------------------------------
    xy = [(float(r['longitude']), float(r['latitude'])) for r in sam]
    pg = ga.points_to_geo(xy)
    for r, p in zip(sam, pg):
        gg = {'state': '31'}
        if p.get('county') in S['county']: gg['county'] = p['county']
        if p.get('tract') in S['tract']: gg['tract'] = p['tract']
        z = r['zip'][:5]
        if z in S['zcta']: gg['zcta'] = z
        if p.get('place_fips') in S['place_by_fips']: gg['place'] = S['place_by_fips'][p['place_fips']]
        types = ' '.join(s['f3'] for s in (r.get('services') or []) if s['f2'] == 'TC')
        om = ' '.join(s['f3'] for s in (r.get('services') or []) if s['f2'] == 'OM')
        if 'Substance use' in types: add('samhsa_substance_use', gg)
        if 'Mental health' in types: add('samhsa_mental_health', gg)
        if 'Buprenorphine used in Treatment' in om: add('samhsa_buprenorphine', gg)

    # --- trauma designations: match to CMS hospitals by city and name tokens -----------------------------
    def toks(s): return set(re.findall(r'[a-z]+', s.lower())) - {'hospital', 'medical', 'center', 'health', 'community', 'memorial', 'county', 'the', 'of', 'chi', 'services', 'regional', 'systems', 'and'}
    unmatched = []
    for t in state['trauma']:
        ncity = lambda x: re.sub(r'[^a-z]', '', x.lower().replace('saint', 'st').replace('st.', 'st'))
        cands = [h for h in hosp if ncity(h['city']) == ncity(t['city'])]
        if len(cands) > 1:
            cands.sort(key=lambda h: -len(toks(h['name']) & toks(t['name'])))
        if not cands:
            unmatched.append(t); continue
        gg = cands[0]['geo']
        add('trauma_designated_hospitals', gg)
        if t['level'] != 'Level IV': add('trauma_level_i_to_iii', gg)
    # --- emit rows -----------------------------------------------------------------------------------
    for key, has_rate in FAC_MEAS.items():
        ci = f'nea_prov_fac_{key}_count'
        ri = f'nea_prov_fac_{key}_per100k' if f'nea_prov_fac_{key}_per100k' in META else f'nea_prov_fac_{key}_per1k'
        for lvl in G.levels:
            for g in G.ids[lvl]:
                v = cnt[key].get(f'{lvl}:{g}', 0)
                emit(STEM, ci, g, lvl, G.name[lvl][g], v)
                if has_rate and lvl in ('state', 'county'):
                    pe, pm = G.pop_of(lvl, g)
                    if pe and pe > 0:
                        f = 100000.0 if ri.endswith('100k') else 1000.0
                        emit(STEM, ri, g, lvl, G.name[lvl][g], v / pe * f, numerator=v, denominator=pe, denominator_moe=pm, quality_flag='complete_count_over_acs_population')
    # --- state licence totals (DHHS web page; state only) ----------------------------------------------
    ems = state['ems']['values']
    for k, lab, sub in [('emr', 'Emergency medical responders', 'providers'), ('emt', 'Emergency medical technicians', 'providers'), ('aemt', 'Advanced emergency medical technicians', 'providers'),
                        ('paramedic', 'Paramedics', 'providers'), ('total_providers', 'EMS providers (all levels)', 'providers'), ('critical_care_paramedic', 'Critical care paramedics', 'providers'),
                        ('community_care', 'Community care (community paramedic) providers', 'providers'), ('services_basic', 'Basic life support EMS services', 'services'),
                        ('services_advanced', 'Advanced life support EMS services', 'services'), ('total_services', 'Licensed EMS services (ambulance and rescue squads)', 'services'),
                        ('training_agencies', 'EMS training agencies', 'services'), ('instructors', 'EMS instructors', 'providers')]:
        iid = f'nea_prov_ems_dhhs_{k}_licensed'
        define(iid, f'{lab} licensed in Nebraska (state total)', 'count', 'count', 0, 'neutral',
               f'Number of {lab.lower()} holding a Nebraska DHHS EMS licence on {state["ems"]["updated"]} (DHHS Emergency Medical Services Licensing web page). The state publishes statewide totals only: no county, ZIP or race detail.',
               DHHS, 'as of ' + state['ems']['updated'], 'ems', measure_type='count')
        emit(STEM, iid, '31', 'state', 'Nebraska', ems[k], year=SNAP_YEAR)
    extra = {'county_fallback': dict(fb_methods), 'unmatched_trauma': [t['name'] for t in unmatched], 'ambulance_unlocated': amb_unlocated, 'hospital_records': len(hosp),
             'counts': {k: sum(v for kk, v in cnt[k].items() if kk.startswith('state:')) for k in cnt}}
    return pts, extra


if __name__ == '__main__':
    pass
