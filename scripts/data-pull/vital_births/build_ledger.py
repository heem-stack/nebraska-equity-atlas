"""Coverage ledger for topic-vital-births (protocol rule 6 and rule 8d).

Writes (outside the repo, in the shared notes folder):
  fix-reports\\coverage-ledger-vital-births.csv        measure x indicator x geography level x race group x year range
  fix-reports\\coverage-ledger-vital-births-gaps.csv   rural / local geographies with no published race-specific value (rule 8d) + reasons
The ledger is computed from the staged public/data files plus a static table of measures that cannot be loaded (with the evidence).
"""
import collections
import csv
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

NOTES = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
CSV_MAIN = os.path.join(NOTES, 'coverage-ledger-vital-births.csv')
CSV_GAPS = os.path.join(NOTES, 'coverage-ledger-vital-births-gaps.csv')

MEASURE = {  # indicator id (or prefix) -> measure name
    'gfr_per1000': 'Fertility proxy: births per 1,000 women 15-50 by race (ACS)', 'women_with_birth_count': 'Women with a birth in past 12 months, count by race (ACS)',
    'pct_births_unmarried': 'Births to unmarried mothers by race (ACS share of women with a birth)', 'gfr_married_per1000': 'Fertility by marital status (ACS)',
    'gfr_unmarried_per1000': 'Fertility by marital status (ACS)', 'asfr_': 'Age-specific fertility / teen birth proxy (ACS B13016)',
    'pct_mothers_15_19': 'Teen share of births (ACS B13016)', 'pct_mothers_35_plus': 'Age of mothers (ACS B13016)', 'pct_mothers_edu_': "Births by mother's education (ACS B13014)",
    'gfr_edu_': "Fertility by mother's education (ACS B13014)", 'pct_mothers_poverty_': 'Births by poverty status (ACS B13010)', 'gfr_poverty_': 'Fertility by poverty status (ACS B13010)',
    'pct_mothers_in_labor_force': 'Births by labor force status (ACS B13012)', 'pct_mothers_public_assistance': 'Births by public assistance (ACS B13015)',
    'pct_mothers_spouse_present': 'Births by household arrangement (ACS B13004)', 'pct_mothers_cohabiting': 'Births by household arrangement (ACS B13004)',
    'pct_mothers_other_living': 'Births by household arrangement (ACS B13004)', 'pct_mothers_foreign_born': 'Births by nativity (ACS B13008)',
}


def measure_of(ind):
    if ind.startswith('nea_births_acs_'):
        s = ind[len('nea_births_acs_'):]
        for k, v in MEASURE.items():
            if s == k or (k.endswith('_') and s.startswith(k)):
                return v
        return 'ACS fertility proxy'
    return {'chr_lbw': 'Low birth weight (CHR pooled county)', 'chr_teen': 'Teen birth rate (CHR pooled county)', 'chr_infant': 'Infant deaths per 1,000 live births (CHR pooled county)',
            'nchs_teen_birth_rate_county': 'Teen birth rate, model-based county (NCHS)', 'nchs_teen_birth': 'Teen births state (NCHS)',
            'nchs_lbw': 'Low birth weight, state all-race (NCHS DQS)', 'nchs_infant': 'Infant mortality by race, state, pooled to 2013-2015 (NCHS)', 'cdc_breast': 'Breastfeeding initiation by county (CDC)',
            'pep_births': 'Births count (Census PEP)', 'pep_crude': 'Crude birth rate (Census PEP)', 'wonder_lbw': 'Low birth weight by race, state (WONDER export)',
            'wonder_vlbw': 'Very low birth weight by race, state (WONDER export)', 'wonder_preterm': 'Preterm birth by race, state (WONDER export)',
            'wonder_very_preterm': 'Very preterm birth by race, state (WONDER export)'}.get(next((k for k in ('chr_lbw', 'chr_teen', 'chr_infant', 'nchs_teen_birth_rate_county', 'nchs_teen_birth', 'nchs_lbw',
                                                                                                   'nchs_infant', 'cdc_breast', 'pep_births', 'pep_crude', 'wonder_very_preterm', 'wonder_vlbw', 'wonder_lbw', 'wonder_preterm')
                                                                                                  if ind.startswith('nea_births_' + k)), ''), ind)


STATIC = [  # measure, geography, race, status, source tested, note
    ('Births (count) by race of mother, county', 'county', 'all races', 'needs a manual export', 'CDC WONDER Natality (web tool; API is national only)', 'recipe in README: Group By County, Year, Mother\'s Single Race; counts 1-9 are hidden'),
    ('Births (count) by race of mother, state', 'state', 'by race', 'partially loaded', 'ACS women with a birth (count, with MOE) loaded for 8 groups; WONDER visible-cell counts are lower bounds only', 'exact state births by race need a WONDER export with totals (totals are withheld when any cell is suppressed)'),
    ('Births (count), all races', 'state, county', 'all', 'loaded', 'Census PEP components, newest vintage per period', '2011-2025 (July-June periods); the partial 2010 and 2020 April-June periods are not staged'),
    ('General fertility rate (vital statistics, per 1,000 women 15-44) by race', 'state, county', 'by race', 'needs a manual export', 'WONDER natality + population', 'ACS fertility proxy (15-50 denominator) loaded for all levels; label states that it is not the NVSS GFR'),
    ('Teen birth rate by race', 'county (CHR, pooled)', 'Black, White, Hispanic, AIAN, Asian, two or more where published', 'partially loaded', 'CHR releases 2019-2025', 'Black: 3-6 counties per release; WONDER export (Mother\'s Age by Race) would add state-level annual values'),
    ('Teen birth rate, all races', 'county, state', 'all', 'loaded', 'CHR, NCHS county model-based 2003-2020, NCHS state 1990-2019, ACS B13016 (all levels)', ''),
    ('Low birth weight by race, county', 'county', 'Black, White, Hispanic, AIAN, Asian, NHOPI, two+', 'partially loaded', 'CHR 2019-2025 + supplement', 'race cells published for 1-20 counties per race (CHR suppresses small numbers); rural counties without a published cell are listed in the gaps ledger'),
    ('Low birth weight by race, state', 'state', 'by race', 'partially loaded', 'CDC WONDER export (user-run) + CHR state row', 'WONDER hides cells of 1-9 births; only groups whose bounds agree to one decimal are published (White all years, Black 1 of 9 years)'),
    ('Very low birth weight by race, state', 'state', 'by race', 'partially loaded', 'CDC WONDER export', 'same rule'),
    ('Preterm birth by race, state', 'state', 'by race', 'partially loaded', 'CDC WONDER export', 'same rule; White 7 of 9 years, other groups suppressed'),
    ('Preterm birth, county or place', 'county, place', 'all', 'needs a manual export / not publicly published', 'WONDER (county) ; CHR has no preterm measure', ''),
    ('Late or no prenatal care', 'state', 'White, Black, Hispanic, other non-Hispanic (PRAMS)', 'partially loaded', 'CDC PRAMStat 2010 and 2011 (data.cdc.gov xvu4-xjdb, ese6-rqpq): survey estimates with 95% limits', 'PRAMStat on data.cdc.gov stops at 2011; 2012-latest PRAMS state tables are not published through an API; vital-records basis needs a WONDER export ("Month Prenatal Care Began"); county not published'),
    ('Cesarean delivery', 'state, county', 'by race', 'needs a manual export', 'WONDER natality "Delivery Method"', 'CDC VSRR quarterly cesarean estimates are national only'),
    ('Births to unmarried mothers (vital statistics basis)', 'state, county', 'by race', 'needs a manual export', 'WONDER natality "Mother\'s Marital Status"', 'ACS proxy (share of women with a birth who were unmarried) loaded for all levels and 8 groups, ACS 5-year 2010-2024 and ACS 1-year 2010-2025 (state, Douglas, Lancaster, Sarpy, Omaha, Lincoln)'),
    ("Births by mother's education (vital statistics basis)", 'state, county', 'by race', 'needs a manual export', 'WONDER natality "Mother\'s Education"', 'ACS B13014 loaded (all-race only; the Census publishes no race iteration for it)'),
    ('Maternal mortality', 'state', 'by race', 'restricted / not publicly published', 'data.cdc.gov e2d5-ggg7 (VSRR provisional maternal deaths) has United States rows only; zero Nebraska rows tested', 'Nebraska counts are 1-9 per year: suppressed by NCHS; Nebraska Maternal Mortality Review Committee publishes narrative reports'),
    ('Severe maternal morbidity', 'state', 'by race', 'restricted', 'HCUP State Inpatient Databases require a data-use agreement; no open Nebraska series', ''),
    ('Fetal death / stillbirth', 'state, county', 'by race', 'needs a manual export', 'CDC WONDER "Fetal Deaths" database (web tool only)', 'NCHS fetal death public-use files are national'),
    ('Infant mortality (rate and counts), all races', 'county (CHR pooled), state', 'all', 'loaded', 'CHR 2014-2025 + supplement; NCHS DQS state pooled', ''),
    ('Infant mortality by race', 'state (NCHS pooled to 2013-2015), county (CHR 1-12 counties)', 'Black, White, Hispanic (CHR); five groups (NCHS)', 'partially loaded', 'NCHS pjb2-jvdr, CHR', 'recent state-by-race values require WONDER Linked Birth/Infant Death export; existing KIDS COUNT and 2018-2022 pooled series remain unverified'),
    ('Neonatal and postneonatal mortality', 'state', 'all / by race', 'needs a manual export', 'WONDER Linked Birth / Infant Death Records', 'no open API series for Nebraska'),
    ('Sudden unexpected infant death (SUID)', 'state', 'by race', 'restricted / needs a manual export', 'CDC SUID and SDY Case Registry (not public by state); WONDER cause-of-death route', 'counts for Nebraska are below the suppression threshold by race'),
    ('Child and teen death rates by race', 'county (CHR pooled), state', 'Black, White, Hispanic', 'owned by topic-vital-deaths', 'CHR child mortality (agreed split 2026-12-23: id nea_health_chr_child_mortality_rate staged by topic-vital-deaths); KIDS COUNT series already in the registry', 'CHR definition changed: deaths under age 18 up to the 2024 release, under age 20 from the 2025 release; earlier releases 2013-2024 are in the cached analytic files (v128 columns) if a history is wanted'),
    ('KIDS COUNT infant, child, teen deaths', 'state, county', 'by race', 'not publicly published as an API', 'datacenter.aecf.org: robots.txt disallows */rawdata; no API; Cloudflare challenge to automated clients', 'manual export through the site\'s Export button only; existing kidscount_11050-11057 cells unchanged'),
    ('Place, ZIP and tract level vital statistics from vital records', 'place, ZCTA, tract', 'all', 'not publicly published', 'NCHS/Nebraska DHHS publish no sub-county natality; MIOV/USALEEP are deaths (topic-vital-deaths)', 'ACS fertility proxies (B13xxx) are the only sub-county natality source and are loaded for all levels'),
    ('Breastfeeding initiation', 'county', 'all', 'loaded', 'CDC DNPAO (NVSS)', '2018-2019, 2023-2024; 93 counties: suppressed counties listed with reasons; 6 top-coded at >=90%'),
]


def main():
    agg = collections.defaultdict(lambda: {'years': set(), 'valued': 0, 'suppressed': 0, 'rows': 0, 'reasons': collections.Counter(), 'src': set(), 'file': set()})
    latest = {}  # (level, race) -> {gid: (bool valued, reason)} for core indicator in the latest ACS year
    for f in sorted(g for g in glob.glob(os.path.join(c.OUT, 'geo_indicators_vital_births_*.json')) if not g.endswith('_suppressed.json')):
        for r in c.load_rows(os.path.basename(f)):
            k = (r['indicator_id'], r['geography_level'], r['race_group'])
            e = agg[k]
            e['rows'] += 1
            e['years'].add(r['year'])
            e['src'].add(r['source'].split(',')[0].split(' (')[0][:60])
            if r.get('suppressed') or r.get('value') is None:
                e['suppressed'] += 1
                e['reasons'][r.get('suppression_reason', 'no value')[:60]] += 1
            else:
                e['valued'] += 1
            if r['indicator_id'] == 'nea_births_acs_gfr_per1000' and r['year'] == 2024:
                latest.setdefault((r['geography_level'], r['race_group']), {})[r['place_fips'] if r['geography_level'] == 'place' else r['geography_id']] = (
                    not (r.get('suppressed') or r.get('value') is None), r.get('suppression_reason', ''))
    os.makedirs(NOTES, exist_ok=True)
    with open(CSV_MAIN, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['measure', 'indicator_id', 'geography_level', 'race_group', 'years', 'status', 'n_cells_valued', 'n_cells_suppressed', 'source', 'note'])
        for (ind, lvl, race), e in sorted(agg.items()):
            ys = sorted(e['years'])
            status = 'loaded' if e['valued'] and not e['suppressed'] else ('partially loaded' if e['valued'] else 'suppressed')
            note = '; '.join(f'{k}: {v}' for k, v in e['reasons'].most_common(3))
            w.writerow([measure_of(ind), ind, lvl, race, f'{ys[0]}-{ys[-1]}' if ys[0] != ys[-1] else ys[0], status, e['valued'], e['suppressed'], '; '.join(sorted(e['src']))[:120], note])
        for m, g, r, st, src, note in STATIC:
            w.writerow([m, '', g, r, '', st, 0, 0, src, note])
    # gaps (rule 8d): geographies with no valued core-indicator cell, latest ACS vintage
    cw = json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    counties = {x['geography_id']: x['name'] for x in cw if x['geography_type'] == 'county'}
    with open(CSV_GAPS, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['level', 'race_group', 'indicator', 'year', 'geographies_with_row', 'valued', 'not_valued', 'top_reasons', 'county_ids_not_valued (county level only)'])
        for (lvl, race), d in sorted(latest.items()):
            nv = [g for g, (ok, why) in d.items() if not ok]
            reasons = collections.Counter(why for g, (ok, why) in d.items() if not ok)
            miss_counties = ''
            if lvl == 'county':
                absent = [g for g in counties if g not in d]
                miss_counties = ' '.join(sorted(nv + absent))
            w.writerow([lvl, race, 'nea_births_acs_gfr_per1000', 2024, len(d), len(d) - len(nv), len(nv), '; '.join(f'{k or "no reason"}: {v}' for k, v in reasons.most_common(3)), miss_counties])
    n = sum(1 for _ in open(CSV_MAIN, encoding='utf-8')) - 1
    print('ledger rows', n, '->', CSV_MAIN)


if __name__ == '__main__':
    main()


# ---- year coverage (user directive 2026-12-24): first year, last year, missing years and reasons per indicator x level -------------------------------------
def year_rows():
    present = collections.defaultdict(set)
    for f in sorted(g for g in glob.glob(os.path.join(c.OUT, 'geo_indicators_vital_births_*.json')) if not g.endswith('_suppressed.json')):
        for r in c.load_rows(os.path.basename(f)):
            if not (r.get('suppressed') or r.get('value') is None):
                present[(r['indicator_id'], r['geography_level'])].add(r['year'])
    out = []
    for (ind, lvl), ys in sorted(present.items()):
        newest_note = ''
        if ind.startswith('nea_births_acs1_'):
            exp, why = set(range(2010, 2026)) - {2020}, {2020: 'no standard 2020 ACS 1-year release (Census: experimental only)'}
            newest_note = 'ACS 1-year 2025 is the newest published'
        elif ind.startswith('nea_births_acs_'):
            exp = set(range(2010, 2025))
            why = {}
            for y in range(2010, 2025):
                if lvl == 'zcta' and y == 2010:
                    why[y] = 'API: no ZCTA table for the 2006-2010 5-year vintage'
                elif ind.endswith(('spouse_present', 'cohabiting', 'other_living')) and y < 2019:
                    why[y] = 'B13004 layout differs before the 2019 vintage; not comparable'
                else:
                    why[y] = 'suppressed in every cell (small universe) or no estimate'
            newest_note = 'ACS 5-year 2021-2025 not yet published (API 404 on 2026-12-24); 2024 is the newest'
        elif ind.startswith('nea_births_chr_'):
            exp, why = set(), {}
            newest_note = 'pooled windows end 2006-2024; newest release is the 2026-03-25 supplement (data 2018-2024); years are window end years, one per release'
        elif ind.startswith('nea_births_pep_'):
            exp, why = set(range(2011, 2026)), {y: 'not published' for y in range(2011, 2026)}
            newest_note = 'PEP vintage 2025 is the newest; 2010 and 2020 April-June partial periods not staged'
        elif ind.startswith('nea_births_nchs_teen_birth_rate_county'):
            exp, why = set(range(2010, 2021)), {}
            newest_note = 'NCHS publishes county teen birth rates only to 2020; 2021+ not published'
        elif 'nchs_teen' in ind:
            exp, why = set(range(2010, 2020)), {}
            newest_note = 'NCHS state teen-birth dataset ends 2019; 2020+ only in NVSR PDF tables'
        elif ind == 'nea_births_nchs_lbw_pct_state':
            exp, why = set(range(2014, 2024)), {}
            newest_note = 'DQS table starts 2014; 2010-2013 state all-race LBW only in CHR windows and WONDER manual export; 2024 not published yet'
        elif 'nchs_lbw_pct_state_race' in ind:
            exp, why = {2010}, {}
            newest_note = 'only the 2008-2010 pooled window reaches 2010'
        elif 'nchs_infant' in ind:
            exp, why = {2010, 2012, 2015}, {}
            newest_note = 'NCHS archived the table; latest pooled period is 2013-2015 (2010-2012 and 2013-2015 staged)'
        elif 'breastfeeding' in ind:
            exp, why = {2019, 2024}, {}
            newest_note = 'two 2-year periods published (2018-2019, 2023-2024)'
        elif 'wonder' in ind and ind.endswith('_pooled'):
            exp, why = set(), {}
            newest_note = 'one pooled 2016-2024 value (year 2024, data_window 2016-2024)'
        elif 'wonder' in ind:
            exp, why = set(range(2016, 2025)), {y: 'cell suppressed: hidden WONDER cells keep the one-decimal value inexact' for y in range(2016, 2025)}
            newest_note = 'WONDER Natality 2007-2024 database; single-race exports start 2016; 2010-2015 need a manual bridged-race export'
        elif 'prams' in ind:
            exp, why = {2010, 2011}, {}
            newest_note = 'PRAMStat on data.cdc.gov ends 2011'
        else:
            exp, why = set(), {}
        miss = sorted(exp - ys)
        out.append([ind, lvl, min(ys), max(ys), len(ys), ' '.join(map(str, miss)), '; '.join(sorted({why.get(m, 'not published') for m in miss}))[:200], newest_note])
    return out


def write_year_csv():
    path = os.path.join(NOTES, 'coverage-ledger-vital-births-years.csv')
    with open(path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['indicator_id', 'geography_level', 'first_year', 'last_year', 'years_with_values', 'missing_years_in_expected_range', 'reason_missing', 'newest_published_note'])
        w.writerows(year_rows())
    print('year ledger ->', path)


if __name__ == '__main__' and os.environ.get('YEARS'):
    write_year_csv()
