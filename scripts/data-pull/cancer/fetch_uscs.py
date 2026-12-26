"""Pre-fetch (cache) every USCS payload the cancer loader needs. Idempotent; reruns hit the cache."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _uscs_http as h

sel = h.get('Selectors_CancerSites')['Selectors_CancerSites']
SITES = [x['val'] for x in sel]
for n in ['Selectors_Year', 'Selectors_GeoLocation_State', 'Selectors_GeoLocation_County', 'Selectors_Race_Incidence', 'Selectors_Race_Mortality',
          'Selectors_Sex', 'Selectors_Stage', 'Selectors_StageByCancerSite', 'Selectors_CancerSitesbySex', 'Selectors_CancerSites']:
    h.get(n)
for s in SITES:
    for n in (f'Explore_Inci_By_GeoID_28_CancerSiteID_{s}', f'Explore_Mort_By_GeoID_28_CancerSiteID_{s}',
              f'TrendsMapData_Inci_byCancerSiteID_{s}', f'TrendsMapData_Mort_byCancerSiteID_{s}'):
        try:
            h.get(n); print('ok', n, flush=True)
        except RuntimeError as e:
            print('MISSING', n, e, flush=True)
    if s != 1:
        try:
            h.get(f'Stage_byState_Data_byCancerSiteID_{s}'); print('ok stage', s, flush=True)
        except RuntimeError as e:
            print('MISSING stage', s, e, flush=True)
print('done')
