"""FEMA National Risk Index (NRI) v1.20 (December 2025): county and census-tract expected annual loss, risk, social
vulnerability and community resilience for Nebraska, from FEMA's public ArcGIS feature services (no key).
Race: the NRI publishes no race detail (stored race_group all). Race-weighted exposure is derived separately
(derive_race_exposure.py) and labelled derived.
Output: geo_indicators_environment_fema_nri_county.json, geo_indicators_environment_fema_nri_tract.json"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_json, pulled_at  # noqa: E402
from stage import add_meta, row, tract_name, write_rows  # noqa: E402

B = 'https://services.arcgis.com/XG15cJAlne2vxtgt/ArcGIS/rest/services'
LAYERS = {'county': 'National_Risk_Index_Counties', 'tract': 'National_Risk_Index_Census_Tracts'}
YEAR = 2025
SRC = 'FEMA National Risk Index v1.20 (December 2025)'
HAZ = {'CWAV': 'Cold wave', 'DRGT': 'Drought', 'ERQK': 'Earthquake', 'HAIL': 'Hail', 'HWAV': 'Heat wave', 'ISTM': 'Ice storm',
       'LNDS': 'Landslide', 'LTNG': 'Lightning', 'IFLD': 'Riverine flooding', 'SWND': 'Strong wind', 'TRND': 'Tornado',
       'WFIR': 'Wildfire', 'WNTW': 'Winter weather'}
RATING_OK = {'Very Low', 'Relatively Low', 'Relatively Moderate', 'Relatively High', 'Very High'}
EAL_ZERO = 'No Expected Annual Losses'  # a real $0 expected loss (no exposure), kept as 0


def fetch(level):
    out, off = [], 0
    while True:
        d = http_json(f"{B}/{LAYERS[level]}/FeatureServer/0/query?where=STATEABBRV%3D%27NE%27&outFields=*&returnGeometry=false"
                      f"&resultOffset={off}&resultRecordCount=1000&orderByFields=OBJECTID&f=json")
        fs = d['features']
        out += [f['attributes'] for f in fs]
        if not d.get('exceededTransferLimit'):
            return out
        off += len(fs)


def spec():
    """(indicator_id, label, field, rating_field, unit, kind, direction, definition)"""
    s = [
        ('nea_env_nri_risk_score', 'Natural hazard risk score (FEMA National Risk Index)', 'RISK_SCORE', 'RISK_RATNG', 'index', 'lower_better',
         'Composite natural-hazard risk: expected annual loss scaled by social vulnerability and community resilience, expressed as a national percentile score (0-100; 100 = highest risk in the U.S.) with a FEMA rating.'),
        ('nea_env_nri_eal_total', 'Expected annual loss from natural hazards (dollars per year)', 'EAL_VALT', 'EAL_RATNG', 'usd', 'lower_better',
         'FEMA expected annual loss from 18 natural hazards (building, population-equivalence and agriculture losses), dollars per year for the whole area.'),
        ('nea_env_nri_social_vulnerability_score', 'Social vulnerability score (FEMA National Risk Index)', 'SOVI_SCORE', 'SOVI_RATNG', 'index', 'lower_better',
         'University of South Carolina Social Vulnerability Index score used in the NRI (a national percentile score; higher means less ability to prepare for, respond to and recover from hazards).'),
        ('nea_env_nri_community_resilience_score', 'Community resilience score (FEMA National Risk Index)', 'RESL_SCORE', 'RESL_RATNG', 'index', 'higher_better',
         'Baseline Resilience Indicators for Communities (BRIC) score used in the NRI (a national percentile score; higher means greater ability to withstand and recover from hazards).'),
    ]
    for h, n in HAZ.items():
        s.append((f'nea_env_nri_{n.lower().replace(" ", "_")}_eal', f'{n}: expected annual loss (dollars per year)', f'{h}_EALT', f'{h}_EALR', 'usd', 'lower_better',
                  f'FEMA expected annual loss from {n.lower()} (dollars per year for the whole area; building, population-equivalence and agriculture losses).'))
        s.append((f'nea_env_nri_{n.lower().replace(" ", "_")}_risk', f'{n}: risk score (FEMA National Risk Index)', f'{h}_RISKS', f'{h}_RISKR', 'index', 'lower_better',
                  f'FEMA National Risk Index risk score for {n.lower()} (national percentile 0-100; higher means higher risk) with a FEMA rating.'))
    return s


def rows_for(a, level, specs):
    """Staged rows for one NRI feature record `a` (county or tract)."""
    gid = a['STCOFIPS'] if level == 'county' else a['TRACTFIPS']
    gname = county_name(gid) if level == 'county' else tract_name(gid)
    rows = []
    for ind, label, f, rf, unit, direction, defn in specs:
        v = a.get(f)
        rt = a.get(rf)
        if v is None and rt in (None, 'Not Applicable'):
            continue  # hazard not applicable to the area: no row
        reason = None
        if rt not in RATING_OK and rt != EAL_ZERO:
            v, reason = None, 'nri_' + str(rt).lower().replace(' ', '_')  # 'No Rating' / 'Insufficient Data' / 'Not Applicable': the 0 is a placeholder
        if v is not None and rt != EAL_ZERO and unit == 'index' and f.endswith('_RISKS') and v == 0:
            v, reason = None, 'nri_no_rating'
        rows.append(row(ind, label, level, gid, gname, None if v is None else float(v), YEAR, unit,
                        rating=rt if rt in RATING_OK or rt == EAL_ZERO else None, suppression_reason=reason,
                        population=a.get('POPULATION'), source=SRC,
                        estimate_type='modeled', quality_flag='modeled', vintage='NRI v1.20 December 2025',
                        tract_boundaries='2020' if level == 'tract' else None, nri_field=f))
    return rows


def main():
    specs = spec()
    files = {}
    for level in ('county', 'tract'):
        recs = fetch(level)
        rows = []
        for a in recs:
            rows += rows_for(a, level, specs)
        fn = f'geo_indicators_environment_fema_nri_{level}.json'
        files[fn] = write_rows(fn, rows, {'source': SRC, 'geo_levels': [level], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_nri.py'})
        print(fn, len(recs), 'areas', files[fn], 'rows')
    for ind, label, f, rf, unit, direction, defn in specs:
        add_meta(ind, label=label, subtopic='natural_hazards', unit=unit, kind='amount' if unit == 'usd' else 'score',
                 decimals=0 if unit == 'usd' else 1, direction=direction, comparableAcrossRaces=False, definition=defn,
                 source='FEMA National Risk Index (hazards.fema.gov/nri), v1.20 December 2025', vintage='NRI v1.20 (December 2025)',
                 measureType='index' if unit == 'index' else 'total', race_basis='not_applicable',
                 race_basis_note='The NRI publishes no race detail; values describe the area, not a group. Race-weighted shares are separate derived series.',
                 estimate_type='modeled (hazard model; no margin of error published)', files=list(files))


if __name__ == '__main__':
    main()
