"""Fetch the Nebraska rows of two public CMS datasets (data.cms.gov data-api, no key, no login):
  * Medicare Monthly Enrollment (annual 'Year' rows, state + county, 2013-2025): total / aged / disabled beneficiaries (DSBLD_TOT_BENES),
    race totals of ALL beneficiaries.
  * Medicare Geographic Variation - by National, State & County (2014-2024): BENE_AGE_LVL All / <65 / >=65 with race shares at STATE level;
    county rows exist for age level 'All' only.
Usage: python fetch_cms.py      (about 8 requests, 15.5 s apart: robots.txt Crawl-delay 15)
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cms_client as cc  # noqa: E402

NE = 'filter[BENE_STATE_ABRVTN]=NE'
MONTH_YEAR = 'filter[MONTH]=Year'
GV_STATE = 'filter[a][condition][path]=BENE_GEO_DESC&filter[a][condition][value]=NE&filter[b][condition][path]=BENE_GEO_LVL&filter[b][condition][value]=State'
GV_COUNTY = 'filter[a][condition][path]=BENE_GEO_DESC&filter[a][condition][operator]=STARTS_WITH&filter[a][condition][value]=NE-&filter[b][condition][path]=BENE_GEO_LVL&filter[b][condition][value]=County'


def main():
    out = {}
    out['monthly_year'] = cc.rows(cc.MONTHLY, f'{NE}&{MONTH_YEAR}', 'cms/monthly_ne_year')
    out['monthly_state_all_months'] = cc.rows(cc.MONTHLY, f'{NE}&filter[BENE_GEO_LVL]=State', 'cms/monthly_ne_state_months')
    out['gv_state'] = cc.rows(cc.GEOVAR, GV_STATE, 'cms/gv_ne_state')
    out['gv_county'] = cc.rows(cc.GEOVAR, GV_COUNTY, 'cms/gv_ne_county')
    out['stats'] = {
        'monthly_ne_year': cc.cms_get(f'{cc.DATA_API}/{cc.MONTHLY}/data/stats?{NE}&{MONTH_YEAR}', 'cms/monthly_stats.json'),
        'gv_state': cc.cms_get(f'{cc.DATA_API}/{cc.GEOVAR}/data/stats?{GV_STATE}', 'cms/gv_state_stats.json'),
        'gv_county': cc.cms_get(f'{cc.DATA_API}/{cc.GEOVAR}/data/stats?{GV_COUNTY}', 'cms/gv_county_stats.json'),
    }
    for k, v in out.items():
        print(k, len(v) if isinstance(v, list) else v)


if __name__ == '__main__':
    main()
