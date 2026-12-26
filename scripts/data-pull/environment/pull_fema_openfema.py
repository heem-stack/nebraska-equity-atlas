"""OpenFEMA (https://www.fema.gov/api/open, public, no key) for Nebraska: federal disaster declarations by county, NFIP flood
insurance claims (county, ZIP, census tract), NFIP residential penetration (county), and FEMA Individual Assistance registrations and
approved assistance by disaster (county, ZIP, tract). Area measures (race_group all).
Output: geo_indicators_environment_fema_openfema_{county,zcta,tract}.json"""
import collections
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_json, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, tract_name, write_rows  # noqa: E402

B = 'https://www.fema.gov/api/open'
SRC = 'FEMA OpenFEMA'
CATS = {'Flood': 'flood', 'Dam/Levee Break': 'flood', 'Severe Storm': 'storm', 'Severe Storm(s)': 'storm', 'Tornado': 'storm', 'Snowstorm': 'winter', 'Severe Ice Storm': 'winter',
        'Winter Storm': 'winter', 'Fire': 'fire', 'Drought': 'drought', 'Biological': 'biological'}
CAT_LABEL = {'all': 'all incident types', 'flood': 'flood and dam or levee break', 'storm': 'severe storm and tornado', 'winter': 'snow and ice storm', 'fire': 'wildfire', 'drought': 'drought', 'biological': 'biological (COVID-19)', 'other': 'other incident types'}


def fetch(ep, ver, flt, select=None, page=1000):
    out, skip = [], 0
    while True:
        p = {'$filter': flt, '$top': str(page), '$skip': str(skip), '$orderby': 'id'}
        if select:
            p['$select'] = select
        d = http_json(f"{B}/{ver}/{ep}?{urllib.parse.urlencode(p, quote_via=urllib.parse.quote)}")
        recs = d[ep]
        out += recs
        if len(recs) < page:
            return out
        skip += page


def main():
    xw = crosswalk()
    counties = {x['geography_id'] for x in xw if x['geography_type'] == 'county'}
    zctas = {x['geography_id'] for x in xw if x['geography_type'] == 'zcta'}
    tracts = {x['geography_id'] for x in xw if x['geography_type'] == 'tract'}
    out = {'county': [], 'zcta': [], 'tract': []}
    notes = collections.Counter()

    # ---- disaster declarations by county and year
    decl = fetch('DisasterDeclarationsSummaries', 'v2', "state eq 'NE'")
    seen = set()
    cnt = collections.defaultdict(set)
    for r in decl:
        if r['fipsCountyCode'] == '000' or r['declarationType'] not in ('DR', 'EM'):
            notes['declaration rows without a county (statewide/tribal) or fire-management'] += 1
            continue
        gid = '31' + r['fipsCountyCode']
        if gid not in counties:
            notes['declaration county not in crosswalk'] += 1
            continue
        y = int(r['declarationDate'][:4])
        cat = CATS.get(r['incidentType'], 'other')
        for c in ('all', cat):
            cnt[(gid, y, c)].add(r['femaDeclarationString'])
    for gid in sorted(counties):
        for y in range(1953, 2027):
            for c in ('all', 'flood', 'storm', 'winter'):
                if c != 'all' and y < 1990:
                    continue  # category series start 1990 (row budget); the all-types series starts 1953
                n = len(cnt.get((gid, y, c), ()))
                out['county'].append(row(f'nea_env_fema_declarations_{c}', f'Federal disaster declarations covering the county in the year ({CAT_LABEL[c]})', 'county', gid, county_name(gid), n, y, 'count',
                                         source=SRC + ' DisasterDeclarationsSummaries v2', estimate_type='administrative count', period=f'{y} (declaration year)', vintage='OpenFEMA 2026-12'))

    # ---- NFIP claims
    claims = fetch('NfipClaims', 'v3', "state eq 'NE'", select='id,yearOfLoss,countyCode,reportedZipCode,censusGeoid,netBuildingPaymentAmount,netContentsPaymentAmount,netIccPaymentAmount,dateOfLoss')
    agg = {lv: collections.defaultdict(lambda: [0, 0.0]) for lv in ('county', 'zcta', 'tract')}
    for r in claims:
        y = r.get('yearOfLoss')
        if not y:
            continue
        paid = sum(float(r.get(k) or 0) for k in ('netBuildingPaymentAmount', 'netContentsPaymentAmount', 'netIccPaymentAmount'))
        keys = []
        if r.get('countyCode') in counties:
            keys.append(('county', r['countyCode']))
        else:
            notes['NFIP claim county missing/not in crosswalk'] += 1
        z = str(r.get('reportedZipCode') or '')[:5]
        if z in zctas:
            keys.append(('zcta', z))
        else:
            notes['NFIP claim ZIP not a Nebraska ZCTA id'] += 1
        g = str(r.get('censusGeoid') or '')[:11]
        if g in tracts:
            keys.append(('tract', g))
        else:
            notes['NFIP claim tract missing/not in crosswalk'] += 1
        for lv, g2 in keys:
            a = agg[lv][(g2, int(y))]
            a[0] += 1
            a[1] += paid
    nm = {'county': county_name, 'zcta': lambda g: f'ZCTA5 {g}', 'tract': tract_name}
    for lv in agg:
        for (g, y), (n, paid) in sorted(agg[lv].items()):
            kw = dict(source=SRC + ' NfipClaims v3', estimate_type='administrative count', period=f'{y} (year of loss)', vintage='OpenFEMA 2026-11-16',
                      tract_boundaries='mixed 2010/2020 block-group GEOID prefix' if lv == 'tract' else None)
            out[lv].append(row('nea_env_nfip_claims', 'Flood insurance (NFIP) claims filed, by year of loss', lv, g, nm[lv](g), n, y, 'count', **kw))
            out[lv].append(row('nea_env_nfip_paid', 'Flood insurance (NFIP) claim payments, by year of loss (dollars)', lv, g, nm[lv](g), round(paid, 2), y, 'usd', **kw))

    # ---- NFIP penetration (county)
    pen = fetch('NfipResidentialPenetrationRates', 'v1', "state eq 'NEBRASKA'")
    for r in pen:
        gid = '31' + str(r['fipsCode']).zfill(5)[2:]
        if gid not in counties:
            continue
        den, num = r.get('totalResStructures'), r.get('resContractsInForce')
        if not den:
            continue
        out['county'].append(row('nea_env_nfip_penetration', 'Residential structures covered by a flood insurance (NFIP) policy', 'county', gid, county_name(gid), None if num is None else round(num / den, 6), 2026, 'proportion',
                                 numerator=num, denominator=den, suppression_reason=None if num is not None else 'fema_no_value_published', source=SRC + ' NfipResidentialPenetrationRates v1', estimate_type='administrative count / structure estimate', vintage='as of ' + str(r['asOfDate'])[:10]))
        den2, num2 = r.get('totalResStructuresSfha'), r.get('resContractsInForceSfha')
        if den2:
            out['county'].append(row('nea_env_nfip_penetration_sfha', 'Residential structures in a Special Flood Hazard Area covered by a flood insurance (NFIP) policy', 'county', gid, county_name(gid), None if num2 is None else round(num2 / den2, 6), 2026, 'proportion',
                                     numerator=num2, denominator=den2, suppression_reason=None if num2 is not None else 'fema_no_value_published', source=SRC + ' NfipResidentialPenetrationRates v1', estimate_type='administrative count / structure estimate', vintage='as of ' + str(r['asOfDate'])[:10]))

    # ---- Individual Assistance aggregate by disaster
    ia = fetch('IndividualAssistanceAggregateData', 'v1', "damagedState eq 'NE'", select='id,disasterNumber,fips,censusGeoid,damagedZipCode,registrations,ihpAmount,ihpEligible,haAmount,onaAmount')
    ddy = {}
    for r in decl:
        ddy.setdefault(r['disasterNumber'], int(r['declarationDate'][:4]))
    iagg = {lv: collections.defaultdict(lambda: [0, 0.0, 0]) for lv in ('county', 'zcta', 'tract')}
    for r in ia:
        y = ddy.get(r['disasterNumber'])
        if y is None:
            notes['IA record disaster not in declarations'] += 1
            continue
        keys = []
        if r.get('fips') in counties:
            keys.append(('county', r['fips']))
        z = str(r.get('damagedZipCode') or '')[:5]
        if z in zctas:
            keys.append(('zcta', z))
        g = str(r.get('censusGeoid') or '')[:11]
        if g in tracts:
            keys.append(('tract', g))
        else:
            notes['IA tract missing/not in crosswalk'] += 1
        for lv, g2 in keys:
            a = iagg[lv][(g2, y)]
            a[0] += int(r.get('registrations') or 0)
            a[1] += float(r.get('ihpAmount') or 0)
            a[2] += int(r.get('ihpEligible') or 0)
    for lv in iagg:
        for (g, y), (reg, amt, elig) in sorted(iagg[lv].items()):
            kw = dict(source=SRC + ' IndividualAssistanceAggregateData v1', estimate_type='administrative count', period=f'{y} (declaration year of the disaster)', vintage='OpenFEMA 2026-12')
            out[lv].append(row('nea_env_fema_ia_registrations', 'Households registering for FEMA Individual Assistance after disasters, by declaration year', lv, g, nm[lv](g), reg, y, 'count', **kw))
            out[lv].append(row('nea_env_fema_ia_approved', 'FEMA Individuals and Households Program assistance approved after disasters, by declaration year (dollars)', lv, g, nm[lv](g), round(amt, 2), y, 'usd', **kw))
    for lv, fn in (('county', 'geo_indicators_environment_fema_openfema_county.json'), ('zcta', 'geo_indicators_environment_fema_openfema_zcta.json'), ('tract', 'geo_indicators_environment_fema_openfema_tract.json')):
        n = write_rows(fn, out[lv], {'source': SRC, 'geo_levels': [lv], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_fema_openfema.py'})
        print(fn, n)
    print(dict(notes))
    print('declaration records', len(decl), 'claims', len(claims), 'IA records', len(ia), 'penetration', len(pen))
    M = {
        'nea_env_fema_declarations_all': ('Federal disaster declarations covering the county in the year (all incident types)', 'count', 'count', 'lower_better', 0, 'count', 'Number of federal major disaster (DR) and emergency (EM) declarations that designate the county, by declaration year, 1953 onward. Statewide and tribal-area designations are not county rows.'),
        'nea_env_fema_declarations_flood': ('Federal disaster declarations covering the county in the year (flood and dam or levee break)', 'count', 'count', 'lower_better', 0, 'count', 'Federal DR/EM declarations for floods or dam/levee breaks designating the county, by declaration year.'),
        'nea_env_fema_declarations_storm': ('Federal disaster declarations covering the county in the year (severe storm and tornado)', 'count', 'count', 'lower_better', 0, 'count', 'Federal DR/EM declarations for severe storms or tornadoes designating the county, by declaration year.'),
        'nea_env_fema_declarations_winter': ('Federal disaster declarations covering the county in the year (snow and ice storm)', 'count', 'count', 'lower_better', 0, 'count', 'Federal DR/EM declarations for snowstorms or severe ice storms designating the county, by declaration year.'),
        'nea_env_nfip_claims': ('Flood insurance (NFIP) claims filed, by year of loss', 'count', 'count', 'lower_better', 0, 'count', 'Number of National Flood Insurance Program claims with a date of loss in the year (paid or closed without payment).'),
        'nea_env_nfip_paid': ('Flood insurance (NFIP) claim payments, by year of loss (dollars)', 'usd', 'amount', 'lower_better', 0, 'total', 'Net building, contents and increased-cost-of-compliance payments on NFIP claims with a date of loss in the year, dollars (as reported, not inflation adjusted).'),
        'nea_env_nfip_penetration': ('Residential structures covered by a flood insurance (NFIP) policy', 'proportion', 'share', 'higher_better', 1, 'share', 'Residential NFIP contracts in force as a share of residential structures in the county (FEMA estimate, current as-of date shown in the vintage).'),
        'nea_env_nfip_penetration_sfha': ('Residential structures in a Special Flood Hazard Area covered by a flood insurance (NFIP) policy', 'proportion', 'share', 'higher_better', 1, 'share', 'Residential NFIP contracts in force inside Special Flood Hazard Areas as a share of residential structures in those areas (FEMA estimate).'),
        'nea_env_fema_ia_registrations': ('Households registering for FEMA Individual Assistance after disasters, by declaration year', 'count', 'count', 'lower_better', 0, 'count', 'Registrations for FEMA Individual Assistance from disasters declared in the year, by damaged-property location.'),
        'nea_env_fema_ia_approved': ('FEMA Individuals and Households Program assistance approved after disasters, by declaration year (dollars)', 'usd', 'amount', 'lower_better', 0, 'total', 'Individuals and Households Program dollars approved for disasters declared in the year, by damaged-property location.'),
    }
    for ind, (label, unit, kind, direction, dec, mt, defn) in M.items():
        add_meta(ind, label=label, subtopic='disasters_flood_insurance', unit=unit, kind=kind, decimals=dec, direction=direction, comparableAcrossRaces=(unit == 'proportion'), measureType=mt,
                 definition=defn, source='FEMA OpenFEMA (www.fema.gov/about/openfema)', vintage='OpenFEMA, pulled 2026-12', race_basis='not_applicable', race_basis_note='Area measure; FEMA publishes no race detail in these datasets.',
                 estimate_type='administrative counts')


if __name__ == '__main__':
    main()
