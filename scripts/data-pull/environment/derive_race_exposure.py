"""DERIVED race-specific environmental exposure for Nebraska counties and the state: how much of a hazard the residents of each race
group live with. Method (documented, reproducible, all inputs published):
  exposure series  X_t   = published tract value (CDC/EPA modeled PM2.5 annual mean; FEMA NRI rating) from the staged tract files;
  group counts     N_g,t = ACS 5-year B01001B..I (race iteration tables, total population of the group) for the tract, ACS vintage matched to
                           the year and tract boundaries (2010 tracts through vintage 2019, 2020 tracts from vintage 2020);
  mean exposure    = sum_t N_g,t * X_t / sum_t N_g,t                         (population-weighted mean for group g, unit of X)
  share exposed    = sum_{t: X_t in the high class} N_g,t / sum_t N_g,t       (percent of the group's residents)
Cells whose group population is under 100 are suppressed (null + reason), never shown as zero. Shares carry the ACS margin of error of
the group counts (proportion formula, sum of squared MOEs). Race basis: ACS iteration tables: Black..Other = race alone (any ethnicity),
White = alone and not Hispanic, Hispanic = any race; groups OVERLAP and are never summed. The tract value is a modeled/area value assigned
to everyone in the tract; it is NOT a measurement of any individual's exposure. These series are labelled derived.
Output: geo_indicators_environment_derived_race_exposure_{county,state}.json"""
import collections
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import BASE, OUT, STATE, county_name, http_json, key, num, pulled_at, prop_moe, sum_moe  # noqa: E402
from stage import add_meta, row, write_rows  # noqa: E402

GROUPS = {'all': 'B01001', 'white': 'B01001H', 'black': 'B01001B', 'hispanic': 'B01001I', 'asian': 'B01001D', 'aian': 'B01001C', 'nhpi': 'B01001E', 'multiracial': 'B01001G', 'other': 'B01001F'}
MIN_N = 100
HIGH = {'Relatively High', 'Very High'}
SRC = 'Derived: ACS 5-year race-iteration tract counts x published tract exposure values'


def acs_tract_counts(vintage):
    ck = key('CENSUS_API_KEY')
    vs = ','.join(f'{t}_001{s}' for t in GROUPS.values() for s in ('E', 'M'))
    d = http_json(f'{BASE}/{vintage}/acs/acs5?get=NAME,{vs}&for=tract:*&in=state:{STATE}&in=county:*&key={ck}')
    h = d[0]
    out = {}
    for r in d[1:]:
        rec = dict(zip(h, r))
        gid = rec['state'] + rec['county'] + rec['tract']
        out[gid] = {g: (num(rec[f'{t}_001E']), num(rec[f'{t}_001M'])) for g, t in GROUPS.items()}
    return out


def load(fn):
    return json.load(open(os.path.join(OUT, fn), encoding='utf-8'))


def pm_tract_values():
    vals = collections.defaultdict(dict)  # year -> tract -> value
    for fn in ('geo_indicators_environment_cdc_air_tract_2001_2008.json', 'geo_indicators_environment_cdc_air_tract_2009_2015.json', 'geo_indicators_environment_cdc_air_tract_2016_2022.json'):
        for r in load(fn):
            if r['indicator_id'] == 'nea_env_pm25_annual_mean' and r['value'] is not None:
                vals[r['year']][r['geography_id']] = r['value']
    return vals


def nri_tract_ratings():
    out = collections.defaultdict(dict)  # indicator -> tract -> rating
    for r in load('geo_indicators_environment_fema_nri_tract.json'):
        if r['indicator_id'] in ('nea_env_nri_risk_score', 'nea_env_nri_riverine_flooding_risk', 'nea_env_nri_heat_wave_risk', 'nea_env_nri_tornado_risk') and r.get('rating'):
            out[r['indicator_id']][r['geography_id']] = r['rating']
    return out


def top_quintile_cut(vals):
    """Value at the 80th percentile (nearest rank) of the tract values of one year; tracts at or above it are 'the most polluted fifth'."""
    v = sorted(vals)
    if len(v) < 20:
        return None
    return v[math.ceil(0.8 * len(v)) - 1]


def aggregate(counts, xval, high_fn=None, mean=False):
    """Return {(level, geoid, group): (value, numerator, denominator, moe_pct, n_tracts)}"""
    acc = collections.defaultdict(lambda: [0.0, 0.0, [], [], 0])  # den, num/sumxN, den_moes, num_moes, n
    for t, x in xval.items():
        c = counts.get(t)
        if not c:
            continue
        flag = high_fn(x) if high_fn else None
        for g, (e, m) in c.items():
            if e is None:
                continue
            for key_ in (('county', t[:5], g), ('state', STATE, g)):
                a = acc[key_]
                a[0] += e
                if mean:
                    a[1] += e * x
                elif flag:
                    a[1] += e
                    a[3].append(m)
                a[2].append(m)
                a[4] += 1
    res = {}
    for k, (den, s, dm, nm, n) in acc.items():
        if den < MIN_N:
            res[k] = (None, None, den, None, n, 'group_population_under_100')
            continue
        if mean:
            res[k] = (s / den, None, den, None, n, None)
        else:
            p, moe = prop_moe(s, sum_moe(nm) if nm else 0.0, den, sum_moe(dm))
            res[k] = (100.0 * p, s, den, None if moe is None else 100.0 * moe, n, None)
    return res


def main():
    pm = pm_tract_values()
    nri = nri_tract_ratings()
    counts_cache = {}

    def counts(v):
        if v not in counts_cache:
            counts_cache[v] = acs_tract_counts(v)
        return counts_cache[v]

    rows = {'county': [], 'state': []}

    def emit(ind, label, unit, year, res, per=None, vintage=None, basis=None):
        for (lv, gid, g), (v, numer, den, moe, n, why) in res.items():
            name = 'Nebraska' if lv == 'state' else county_name(gid)
            rows[lv].append(row(ind, label, lv, gid, name, None if v is None else round(v, 4), year, unit, race=g, numerator=None if numer is None else round(numer),
                                denominator=round(den), group_population=round(den), moe=None if moe is None else round(moe, 3), n_tracts=n, suppression_reason=why,
                                per=per, source=SRC, estimate_type='derived (population-weighted)', quality_flag='derived', vintage=vintage, derived=True, method=basis))

    for y in range(2010, 2023):
        c = counts(y)
        xs = pm.get(y, {})
        m = aggregate(c, xs, mean=True)
        emit('nea_env_pm25_exposure_by_race', 'Fine particle pollution (PM2.5): average exposure of residents, by race (micrograms per cubic meter, derived)', 'rate', y, m, per='micrograms per cubic meter',
             vintage=f'ACS {y} 5-year tract counts; CDC/EPA modeled PM2.5 {y}', basis='population-weighted mean of tract annual PM2.5')
        # Relative cut instead of the fixed 9.0 standard: the modeled tract values of 2009-2015 cluster at 8-10 micrograms, so a fixed cut makes the
        # share jump from 0 to 100 percent between years (batch2 SCALE_MIX). The top quintile of tracts keeps one scale (about 20 percent overall).
        cut = top_quintile_cut([x for t, x in xs.items() if t in c])
        if cut is not None:
            s = aggregate(c, xs, high_fn=lambda x, cut=cut: x >= cut)
            emit('nea_env_pm25_top_quintile_tract_share_by_race', 'Residents living in the most polluted fifth of tracts for fine particles (PM2.5), by race (percent, derived)', 'percent_0_100', y, s,
                 vintage=f'ACS {y} 5-year tract counts; CDC/EPA modeled PM2.5 {y}', basis=f'share of group living in the top fifth of Nebraska tracts by annual mean PM2.5 (cut {cut:.2f} micrograms per cubic meter in {y})')
    c = counts(2023)
    for ind, label, nid in (('nea_env_nri_high_risk_share_by_race', 'Residents living in tracts with high natural hazard risk, by race (percent, derived)', 'nea_env_nri_risk_score'),
                            ('nea_env_nri_high_flood_risk_share_by_race', 'Residents living in tracts with high riverine flood risk, by race (percent, derived)', 'nea_env_nri_riverine_flooding_risk'),
                            ('nea_env_nri_high_heat_risk_share_by_race', 'Residents living in tracts with high heat wave risk, by race (percent, derived)', 'nea_env_nri_heat_wave_risk'),
                            ('nea_env_nri_high_tornado_risk_share_by_race', 'Residents living in tracts with high tornado risk, by race (percent, derived)', 'nea_env_nri_tornado_risk')):
        rt = nri[nid]
        xs = {t: r for t, r in rt.items()}
        res = aggregate(c, xs, high_fn=lambda r: r in HIGH)
        emit(ind, label, 'percent_0_100', 2025, res, vintage='ACS 2023 5-year tract counts; FEMA NRI v1.20 (Dec 2025)', basis='share of group living in tracts rated Relatively High or Very High')
    for lv, fn in (('county', 'geo_indicators_environment_derived_race_exposure_county.json'), ('state', 'geo_indicators_environment_derived_race_exposure_state.json')):
        n = write_rows(fn, rows[lv], {'source': SRC, 'geo_levels': [lv], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/derive_race_exposure.py'})
        print(fn, n)
    note = ('Derived series: tract values are area values assigned to everyone in the tract; groups overlap (Hispanic is any race; White is non-Hispanic; the others are race alone). '
            'Cells with a group population under 100 are suppressed. Compare groups within the same geography and year only.')
    add_meta('nea_env_pm25_exposure_by_race', label='Fine particle pollution (PM2.5): average exposure of residents, by race (micrograms per cubic meter, derived)', subtopic='environmental_justice', unit='rate',
             per='micrograms per cubic meter', kind='amount', decimals=2, direction='lower_better', comparableAcrossRaces=True, measureType='mean',
             definition='Population-weighted mean of the tract annual PM2.5 concentration over the tracts where the group lives (weights: ACS 5-year race-iteration tract counts). A residential exposure estimate, not individual exposure.',
             source=SRC, vintage='2010-2022 (ACS vintage matched to year)', race_basis='acs_iteration', race_basis_note=note, estimate_type='derived (population-weighted mean of modeled values)')
    for ind, label, defn in (
        ('nea_env_pm25_top_quintile_tract_share_by_race', 'Residents living in the most polluted fifth of tracts for fine particles (PM2.5), by race (percent, derived)', 'Percent of the group living in tracts whose modeled annual PM2.5 was in the highest fifth of Nebraska tracts that year (80th percentile or above, nearest rank). A relative measure: about 20 percent of all residents are in the top fifth by construction, so a group above 20 percent is over-represented in the most polluted tracts. It replaces a fixed 9 microgram cut, which flipped from 0 to 100 percent between years because the modeled values cluster around 9.'),
        ('nea_env_nri_high_risk_share_by_race', 'Residents living in tracts with high natural hazard risk, by race (percent, derived)', 'Percent of the group living in tracts with a FEMA National Risk Index overall rating of Relatively High or Very High (NRI v1.20, December 2025).'),
        ('nea_env_nri_high_flood_risk_share_by_race', 'Residents living in tracts with high riverine flood risk, by race (percent, derived)', 'Percent of the group living in tracts rated Relatively High or Very High for riverine flooding risk (NRI v1.20).'),
        ('nea_env_nri_high_heat_risk_share_by_race', 'Residents living in tracts with high heat wave risk, by race (percent, derived)', 'Percent of the group living in tracts rated Relatively High or Very High for heat wave risk (NRI v1.20).'),
        ('nea_env_nri_high_tornado_risk_share_by_race', 'Residents living in tracts with high tornado risk, by race (percent, derived)', 'Percent of the group living in tracts rated Relatively High or Very High for tornado risk (NRI v1.20).')):
        add_meta(ind, label=label, subtopic='environmental_justice', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', comparableAcrossRaces=True, measureType='share', definition=defn,
                 source=SRC, vintage='ACS 2023 5-year tract counts; NRI v1.20' if 'nri' in ind else '2010-2022 (ACS vintage matched to year)', race_basis='acs_iteration', race_basis_note=note,
                 estimate_type='derived share with ACS margin of error of the group counts')


if __name__ == '__main__':
    main()
