"""Second half of verify_idea.py: oracles for Part C, exiting, discipline; reconciliations; static-table cross-check.
Independent of build_idea.py / extract_idea.py (no imports from them)."""
import json, math, os, re

C_FILE = {2012: 'cchildcountandsettings2012.csv', 2013: 'cchildcountandsettings2013.csv', 2014: 'cchildcountandsettings2014.csv',
          2015: 'cchildcountandsettings2015.csv', 2016: 'cchildcountandsettings2016-17.csv', 2017: 'cchildcountandsettings2017-18.csv',
          2018: 'cchildcountandsettings2018-19.csv', 2019: 'cchildcountsettings2019-20.csv', 2020: 'cchildcountsettings2020-21.csv',
          2021: 'cchildcountsettings2021-22.csv', 2022: 'cchildcountsettings2022-23.csv', 2023: 'cchildcountsettings2023-24.csv',
          2024: 'cchildcountsettings2024-25.csv'}
B_EXIT = ['bexiting2005-06.csv', 'bexiting2006-07.csv', 'bexiting2007-08.csv', 'bexiting2008-09.csv', 'bexiting2009-10.csv', 'bexiting2010-11.csv',
          'bexiting2011-12.csv', 'bexiting2012-13.csv', 'bexiting2013-14.csv', 'bexiting2014-15.csv', 'bexiting2015-16.csv', 'bexiting2016-17.csv',
          'bexiting2017-18.csv', 'bexiting2018-19-4.csv', 'bexiting2019-20-10.csv', 'bexiting2020-21-13.csv', 'bexiting2021-22-2.csv',
          'bexiting2022-23.csv', 'bexiting2023-24-1.csv']
B_DISC = ['bdiscipline2006-07.csv', 'bdiscipline2007-08.csv', 'bdiscipline2008-09.csv', 'bdiscipline2009-10.csv', 'bdiscipline2010-11.csv',
          'bdiscipline2011-12.csv', 'bdiscipline2012-13.csv', 'bdiscipline2013-14.csv', 'bdiscipline2014-15.csv', 'bdiscipline2015-16.csv',
          'bdiscipline2016-17.csv', 'bdiscipline2017-18.csv', 'bdiscipline2018-19.csv', 'bdiscipline2019-20.csv', 'bdiscipline2020-21.csv',
          'bdiscipline2021-22.csv', 'bdiscipline2022-23.csv', 'bdiscipline2023-24.csv']
C_EXIT = ['cexiting2010-11.csv', 'cexiting2011-12.csv', 'cexiting2012-13.csv', 'cexiting2013-14.csv', 'cexiting2014-15.csv', 'cexiting2015-16.csv',
          'cexiting2016-17.csv', 'cexiting2017-18.csv', 'cexiting2018-19.csv', 'cexiting2019-20.csv', 'cexiting2020-21.csv', 'cexiting2021-22.csv',
          'cexiting2022-23.csv', 'cexiting2023-24-1.csv']
RACES = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']


def pct(n, d):
    return 100.0 * n / d if (n is not None and d) else None


def c_count_file(y):
    return 'cchildcount%d.csv' % y if y <= 2011 else C_FILE[y]


def birth2_race_cols(hdr, ne, cell, race_tok):
    """race -> column of the birth-through-2 block (7-category block only when Nebraska has numbers in it)."""
    cand = {}
    for i, h in enumerate(hdr):
        low = h.lower()
        if any(w in low for w in ('at risk', 'cumulative', 'older', 'age 3', ' male', 'female', 'total')):
            continue
        rt = race_tok(h)
        if rt:
            tag = '7' if '(7' in low else '5' if '(5' in low else 'x'
            cand.setdefault(rt, {})[tag] = i
    use7 = any(cell(r[d['7']])[0] is not None for r in ne for d in cand.values() if '7' in d)
    out = {}
    for rt, d in cand.items():
        col = next((d[t] for t in (['7', 'x'] if use7 else ['5', 'x']) if t in d), None)
        if col is not None and rt != 'asianpi':
            out[rt] = col
    return out


def oracle_more(table, cell, race_tok, cat_tok, cnt, P):
    O = {}
    # ----------------------------------------------------------- Part C counts, rates
    cc = {}
    for y in range(2005, 2025):
        hdr, ne = table(c_count_file(y))
        cols = birth2_race_cols(hdr, ne, cell, race_tok)
        if y <= 2011:
            r = ne[0]
            tot = next(i for i, h in enumerate(hdr) if h.lower() in ('age birth to 3 years', 'age 0-3', 'age 0-2', 'ages birth through 2'))
            vals = {'all': cell(r[tot]), **{k: cell(r[i]) for k, i in cols.items()}}
        else:
            rr = next(r for r in ne if r[2].strip().lower() == 'total')
            names = {'hispanic': 'birth thru 2 - hi', 'aian': 'birth thru 2 - am', 'asian': 'birth thru 2 - as', 'black': 'birth thru 2 - bl',
                     'nhpi': 'birth thru 2 - pi', 'white': 'birth thru 2 - wh', 'multiracial': 'birth thru 2 - mu'}
            low = [h.lower() for h in hdr]
            vals = {k: cell(rr[low.index(n)]) for k, n in names.items()}
            tcol = next(i for i, h in enumerate(low) if h.startswith('birth thru 2 - total') or h == 'birth thru 2 total')
            vals['all'] = cell(rr[tcol])
        cc[y] = vals
        for race, (v, f) in vals.items():
            if y == 2012 and race in ('white', 'multiracial'):
                v = None          # label swap in the 2012 source columns: staged as withheld
            O[('dd.idea_c.child_count.birth_2', race, y + 1)] = (v, None, None)
            if y >= 2010:
                d = P.get((y, race, '0-2'))
                O[('dd.idea_c.served_rate.birth_2', race, y + 1)] = (pct(v, d), v, d)
    # ----------------------------------------------------------- Part C settings (2009+)
    for y in range(2009, 2025):
        fn = 'csettings%d.csv' % y if y <= 2011 else C_FILE[y]
        hdr, ne = table(fn)
        low = [h.lower() for h in hdr]
        if y >= 2012:
            names = {'hispanic': 'birth thru 2 - hi', 'aian': 'birth thru 2 - am', 'asian': 'birth thru 2 - as', 'black': 'birth thru 2 - bl',
                     'nhpi': 'birth thru 2 - pi', 'white': 'birth thru 2 - wh', 'multiracial': 'birth thru 2 - mu'}
            cols = {k: low.index(n) for k, n in names.items()}
            tcol = next(i for i, h in enumerate(low) if h.startswith('birth thru 2 - total') or h == 'birth thru 2 total')
        else:
            cand = {}
            for i, h in enumerate(hdr):
                lh = h.lower()
                if 'birth' not in lh or 'older' in lh or 'total' in lh or 'at risk' in lh:
                    continue
                rt = race_tok(h)
                if rt:
                    tag = '7' if '(7' in lh else '5' if '(5' in lh else 'x'
                    cand.setdefault(rt, {})[tag] = i
            use7 = any(cell(r[d['7']])[0] is not None for r in ne for d in cand.values() if '7' in d)
            cols = {}
            for rt, d in cand.items():
                col = next((d[t] for t in (['7', 'x'] if use7 else ['5', 'x']) if t in d), None)
                if col is not None and rt != 'asianpi':
                    cols[rt] = col
            tcol = next(i for i, h in enumerate(low) if h in ('ages birth through 2',))
        rows = {}
        for r in ne:
            s = r[2].strip().lower()
            key = 'home' if s == 'home' else 'community' if s.startswith('community') else 'other' if s.startswith('other') else 'total' if s == 'total' else None
            if key:
                rows[key] = r
        for key in ('home', 'community', 'other'):
            r = rows.get(key)
            if r is None:
                continue
            for race in ['all'] + list(cols):
                n = cell(r[tcol if race == 'all' else cols[race]])[0]
                if y >= 2012:
                    d = cell(rows['total'][tcol if race == 'all' else cols[race]])[0]
                else:
                    d = cc[y].get(race, (None,))[0]
                if y == 2012 and race in ('white', 'multiracial'):
                    O[('dd.idea_c.setting_share.' + key, race, y + 1)] = (None, None, None)
                    continue
                O[('dd.idea_c.setting_share.' + key, race, y + 1)] = (pct(n, d), n, d)
    # ----------------------------------------------------------- Part B exiting
    codes = {'grad_regular': 'graduated with regular high school diploma', 'certificate': 'received a certificate', 'max_age': 'reached maximum age',
             'died': 'died', 'dropped_out': 'dropped out', 'transferred_regular': 'transferred to regular education',
             'moved_continuing': 'moved, known to be continuing', 'total_school': 'total exiting school', 'total_sped': 'total exiting special education'}
    for k, fn in enumerate(B_EXIT):
        fy = 2005 + k
        hdr, ne = table(fn)
        ad = [r for r in ne if cat_tok(r[3]) == 'all_disabilities']
        allcol = next(i for i, h in enumerate(hdr) if h.lower() in ('age 14 to 21 total', 'age 14 to 21'))
        cand = {}
        for i, h in enumerate(hdr):
            lh = h.lower()
            if i <= allcol and 'age' in lh:
                continue
            if any(w in lh for w in ('male', 'female', 'english', 'learner', 'lep', 'total', 'age')):
                continue
            rt = race_tok(h)
            if rt and rt != 'asianpi':
                cand.setdefault(rt, []).append(i)
        cols = {}
        for rt, idxs in cand.items():
            cols[rt] = next((i for i in idxs if any(cell(r[i])[1] != '-' for r in ad)), idxs[0])
        byc = {}
        for r in ad:
            s = r[2].strip().lower()
            for ck, name in codes.items():
                if s == name:
                    byc[ck] = r
        present = ['all'] + [rt for rt, i in cols.items() if any(cell(r[i])[1] != '-' for r in ad)]
        def val(ck, race):
            r = byc.get(ck)
            if r is None:
                return None
            return cell(r[allcol if race == 'all' else cols[race]])[0]
        for race in present:
            for ck in ('grad_regular', 'dropped_out'):
                n, d = val(ck, race), val('total_school', race)
                if byc.get(ck) is not None and byc.get('total_school') is not None:
                    O[('dd.idea_b.exit_leaver_share.' + ck, race, fy + 1)] = (pct(n, d), n, d)
            if fy >= 2008:
                for ck in ('grad_regular', 'certificate', 'max_age', 'died', 'dropped_out', 'transferred_regular', 'moved_continuing'):
                    n, d = val(ck, race), val('total_sped', race)
                    O[('dd.idea_b.exit_share.' + ck, race, fy + 1)] = (pct(n, d), n, d)
                O[('dd.idea_b.exit_count.total_exiting_special_education', race, fy + 1)] = (val('total_sped', race), None, None)
    # ----------------------------------------------------------- Part B discipline
    for k, fn in enumerate(B_DISC):
        fy = 2006 + k
        hdr, ne = table(fn)
        cols = {}
        for i, h in enumerate(hdr):
            lh = h.lower()
            if 'suspen' not in lh or 'totaling' in lh:
                continue
            oss = ('oss' in lh.split() or 'out-of-school' in lh or 'w/out' in lh)
            iss = ('iss' in lh.split() or 'in-school' in lh or 'w/in' in lh)
            gt = ('more than 10' in lh or 'greater than 10' in lh)
            le = ('10 days or less' in lh or '10 or less' in lh)
            if oss != iss and gt != le:
                cols.setdefault(('oss' if oss else 'iss') + ('_gt10' if gt else '_le10'), i)
        rows = {}
        for r in ne:
            lab = r[2].strip()
            race = 'all' if lab.lower() in ('all disabilities', 'total') else race_tok(lab)
            if race and race != 'asianpi':
                rows[race] = r
        allzero = fy == 2006 and all(cell(r[i])[0] == 0 for r in rows.values() for i in cols.values())
        for mk, i in cols.items():
            for race, r in rows.items():
                v = cell(r[i])[0]
                if allzero:
                    v = None
                den = cnt[fy].get(('all_disabilities', race), (None,))[0]
                O[('dd.idea_b.discipline_count.' + mk, race, fy + 1)] = (v, None, None)
                O[('dd.idea_b.discipline_rate.' + mk, race, fy + 1)] = (pct(v, den), v, den)
    # ----------------------------------------------------------- Part C exiting
    for k, fn in enumerate(C_EXIT):
        fy = 2010 + k
        hdr, ne = table(fn)
        allcol = next(i for i, h in enumerate(hdr) if h.lower() in ('ages birth through 2', 'age birth through 2'))
        cols = {}
        for i, h in enumerate(hdr):
            lh = h.lower()
            if i <= allcol or any(w in lh for w in ('male', 'female', 'total', 'r/e', 'gender')):
                continue
            rt = race_tok(h)
            if rt and rt not in cols:
                cols[rt] = i
        rr = next((r for r in ne if r[2].strip().lower().replace(',', '') in ('part b eligible', 'part b eligible exiting part c')), None)
        if rr is None:
            continue
        for race in ['all'] + list(cols):
            f = cell(rr[allcol if race == 'all' else cols[race]])
            if f[1] == '-' and race != 'all':
                continue
            O[('dd.idea_c.exit_count.part_b_eligible_exiting', race, fy + 1)] = (f[0], None, None)
    return O


# ----------------------------------------------------------------------------------------------------------------------
def reconcile(table, cell, race_tok, cat_tok, cnt, b_rows, B_FILE, RACES_, CATS_):
    out = {}

    def rec(name):
        return out.setdefault(name, {'checked': 0, 'failed': 0, 'examples': []})

    def chk(name, ok, ex):
        r = rec(name)
        r['checked'] += 1
        if not ok:
            r['failed'] += 1
            if len(r['examples']) < 10:
                r['examples'].append(ex)
    # Part B: sum of 7 race values == all-race total (per category, per band), fy >= 2010, when every value is published
    for fy in range(2012, 2025):
        rows = b_rows(fy)
        for (env, cat, band), d in rows.items():
            if not env.startswith('total'):
                continue
            vals = [d[r][0] for r in RACES_]
            if all(v is not None for v in vals) and d['all'][0] is not None:
                chk('partb_sum_of_7_races_equals_total (2012+, category x band)', sum(vals) == d['all'][0], {'fy': fy, 'cat': cat, 'band': band, 'sum': sum(vals), 'total': d['all'][0]})
        # categories sum to all disabilities (all race), per band and per race
        for band in ('ec', 'sa'):
            tot_env = [e for (e, c, b) in rows if b == band and e.startswith('total')][0]
            for race in ['all'] + RACES_:
                vals = [rows[(tot_env, c, band)][race][0] for c in CATS_ if (tot_env, c, band) in rows]
                a = rows[(tot_env, 'all_disabilities', band)][race][0]
                if len(vals) == len(CATS_) and all(v is not None for v in vals) and a is not None:
                    chk('partb_sum_of_13_categories_equals_all_disabilities (2012+, race x band)', sum(vals) == a, {'fy': fy, 'band': band, 'race': race, 'sum': sum(vals), 'all': a})
        # environments sum to the band total (all disabilities; each race)
        for band in ('ec', 'sa'):
            envs = [(e, c, b) for (e, c, b) in rows if b == band and c == 'all_disabilities' and not e.startswith('total')]
            tot = [rows[(e, c, b)] for (e, c, b) in rows if b == band and c == 'all_disabilities' and e.startswith('total')][0]
            for race in ['all'] + RACES_:
                vals = [rows[k][race][0] for k in envs]
                nums = [v for v in vals if v is not None]
                if all(v is not None for v in vals) and tot[race][0] is not None:
                    chk('partb_sum_of_environments_equals_band_total (2012+, race x band)', sum(nums) == tot[race][0], {'fy': fy, 'band': band, 'race': race, 'sum': sum(nums), 'total': tot[race][0]})
    # 2005-2011 totals: category sums
    for fy in range(2005, 2012):
        c = cnt[fy]
        for race in ['all'] + [r for r in RACES_ if ('all_disabilities', r) in c]:
            vals = [c.get((k, race), (None,))[0] for k in CATS_]
            a = c.get(('all_disabilities', race), (None,))[0]
            if all(v is not None for v in vals) and a is not None:
                chk('partb_sum_of_13_categories_equals_all_disabilities (2005-2011, 3-21)', sum(vals) == a, {'fy': fy, 'race': race, 'sum': sum(vals), 'all': a})
    # Part C: sum of races == all (7-category years)
    for y in range(2010, 2025):
        hdr, ne = table('cchildcount%d.csv' % y if y <= 2011 else C_FILE[y])
        if y >= 2012:
            rr = next(r for r in ne if r[2].strip().lower() == 'total')
            low = [h.lower() for h in hdr]
            names = ['birth thru 2 - hi', 'birth thru 2 - am', 'birth thru 2 - as', 'birth thru 2 - bl', 'birth thru 2 - pi', 'birth thru 2 - wh', 'birth thru 2 - mu']
            vals = [cell(rr[low.index(n)])[0] for n in names]
            tcol = next(i for i, h in enumerate(low) if h.startswith('birth thru 2 - total') or h == 'birth thru 2 total')
            tot = cell(rr[tcol])[0]
            if all(v is not None for v in vals) and tot is not None:
                chk('partc_sum_of_7_races_equals_total (2012+)', sum(vals) == tot, {'fy': y, 'sum': sum(vals), 'total': tot})
            # settings sum == total (all-race)
            sets = {r[2].strip().lower(): r for r in ne}
            ks = [k for k in sets if k == 'home' or k.startswith('community') or k.startswith('other')]
            allv = [cell(sets[k][tcol])[0] for k in ks]
            if len(ks) == 3 and all(v is not None for v in allv) and tot is not None:
                chk('partc_settings_sum_equals_total (2012+, all race)', sum(allv) == tot, {'fy': y, 'sum': sum(allv), 'total': tot})
    return out


# ----------------------------------------------------------------------------------------------------------------------
def static_check(staged, VER):
    """Compare staged Part B counts/environments against the static-table workbooks (published second form)."""
    path = os.path.join(VER, 'static_ne.json')
    if not os.path.exists(path):
        return {'checked': 0, 'agree': 0, 'note': 'static_ne.json missing: run static_ne_cache.py', 'years': []}
    st = json.load(open(path))
    idx = {(r['indicator_id'], r['race_group'], r['year']): r for r in staged}
    RC = {'AM': 'aian', 'AS': 'asian', 'BL': 'black', 'HI': 'hispanic', 'MU': 'multiracial', 'PI': 'nhpi', 'WH': 'white'}

    def cat_of(h):
        low = re.sub(r'\d+$', '', h.lower().strip())
        for k, v in (('all disab', 'all_disabilities'), ('autism', 'autism'), ('deaf', 'deaf_blindness'), ('developmental', 'developmental_delay'),
                     ('emotional', 'emotional_disturbance'), ('hearing', 'hearing_impairment'), ('intellectual', 'intellectual_disability'),
                     ('multiple', 'multiple_disabilities'), ('orthopedic', 'orthopedic_impairment'), ('other health', 'other_health_impairment'),
                     ('specific learning', 'specific_learning_disability'), ('speech', 'speech_language_impairment'),
                     ('traumatic', 'traumatic_brain_injury'), ('visual', 'visual_impairment')):
            if k in low:
                return v
        return None

    def num(s):
        t = str(s).strip().replace(',', '')
        try:
            return int(float(t))
        except ValueError:
            return None
    res = {'checked': 0, 'agree': 0, 'disagreements': [], 'skipped_suppressed': 0, 'years': [], 'kinds': {}}
    for key, sheets in sorted(st.items()):
        if not key.endswith('_B'):
            continue
        start = int(key[:4])
        year = start + 1
        res['years'].append(year)
        for R, race in RC.items():
            ec, sa = sheets.get('EC_DISABCAT_%s_N' % R), sheets.get('SA_DISABCAT_%s_N' % R)
            if ec and sa:
                for h, ve, vs in zip(ec['header'], ec['ne'], sa['ne']):
                    pass
                for i, h in enumerate(ec['header']):
                    cat = cat_of(h) if i else None
                    if not cat:
                        continue
                    a, b = num(ec['ne'][i]), num(sa['ne'][i])
                    rr = idx.get(('dd.idea_b.child_count.' + cat, race, year))
                    if rr is None:
                        continue
                    if a is None or b is None or rr['value'] is None:
                        res['skipped_suppressed'] += 1
                        continue
                    res['checked'] += 1
                    res['kinds']['race_x_category_counts'] = res['kinds'].get('race_x_category_counts', 0) + 1
                    if a + b == rr['value']:
                        res['agree'] += 1
                    else:
                        res['disagreements'].append({'year': year, 'race': race, 'cat': cat, 'static_ec+sa': a + b, 'staged': rr['value']})
        # race totals sheets EC_RE_N / SA_RE_N: header State | total | AIAN | Asian | Black | Hispanic | NHPI | Two+ | White
        ec, sa = sheets.get('EC_RE_N'), sheets.get('SA_RE_N')
        if ec and sa:
            for i, h in enumerate(ec['header']):
                if i == 0:
                    continue
                low = h.lower()
                race = 'all' if 'total' in low else ('aian' if 'indian' in low else 'asian' if 'asian' in low else 'black' if 'black' in low else
                                                     'hispanic' if 'hispanic' in low else 'nhpi' if 'hawaiian' in low else 'multiracial' if 'two' in low else 'white' if 'white' in low else None)
                a, b = num(ec['ne'][i]), num(sa['ne'][i])
                rr = idx.get(('dd.idea_b.child_count.all_disabilities', race, year))
                if rr is None or a is None or b is None or rr['value'] is None:
                    if rr is not None:
                        res['skipped_suppressed'] += 1
                    continue
                res['checked'] += 1
                res['kinds']['race_totals'] = res['kinds'].get('race_totals', 0) + 1
                if a + b == rr['value']:
                    res['agree'] += 1
                else:
                    res['disagreements'].append({'year': year, 'race': race, 'kind': 'race_totals', 'static_ec+sa': a + b, 'staged': rr['value']})
        # race x environment (school age): numerators of the env share rows
        for R, race in RC.items():
            sa = sheets.get('SA_EDENVIRONMENT_%s_N' % R)
            if not sa:
                continue
            tot_i = next((i for i, h in enumerate(sa['header']) if 'total' in h.lower()), None)
            for i, h in enumerate(sa['header']):
                low = h.lower()
                key2 = ('regular_class_80plus' if '80%' in low else 'regular_class_40_79' if '40% through' in low else 'regular_class_lt40' if 'less than 40' in low else
                        'homebound_hospital' if 'homebound' in low else 'correctional_facilities' if 'correctional' in low else
                        'parentally_placed_private' if 'parentally' in low else 'residential_facility' if 'residential' in low else
                        'separate_school' if 'separate school' in low else None)
                if not key2 or tot_i is None:
                    continue
                rr = idx.get(('dd.idea_b.env_school_age.%s.all_disabilities' % key2, race, year))
                n, d = num(sa['ne'][i]), num(sa['ne'][tot_i])
                if rr is None or n is None or d is None or rr['value'] is None:
                    if rr is not None:
                        res['skipped_suppressed'] += 1
                    continue
                res['checked'] += 1
                res['kinds']['race_x_environment_school_age'] = res['kinds'].get('race_x_environment_school_age', 0) + 1
                if rr.get('numerator') == n and rr.get('denominator') == d:
                    res['agree'] += 1
                else:
                    res['disagreements'].append({'year': year, 'race': race, 'env': key2, 'static': [n, d], 'staged': [rr.get('numerator'), rr.get('denominator')]})
    # Part C: OSEP's own published served count and population denominator (AGE_POPULATION sheet) vs staged count and PEP denominator
    res['part_c_population'] = {'count_checked': 0, 'count_agree': 0, 'pop_checked': 0, 'pop_equal': 0, 'pop_diffs': []}
    pc = res['part_c_population']
    for key, sheets in sorted(st.items()):
        if not key.endswith('_C') or 'AGE_POPULATION' not in sheets:
            continue
        year = int(key[:4]) + 1
        h, ne = sheets['AGE_POPULATION']['header'], sheets['AGE_POPULATION']['ne']
        hl = [x.lower() for x in h]
        ci = next((i for i, x in enumerate(hl) if x.startswith('number served birth through age 2')), None)
        pi = next((i for i, x in enumerate(hl) if 'birth through age 2 in the population' in x), None)
        cr = idx.get(('dd.idea_c.child_count.birth_2', 'all', year))
        rr = idx.get(('dd.idea_c.served_rate.birth_2', 'all', year))
        if ci is not None and cr is not None and cr['value'] is not None and num(ne[ci]) is not None:
            pc['count_checked'] += 1
            pc['count_agree'] += int(num(ne[ci]) == cr['value'])
        if pi is not None and rr is not None and rr.get('denominator') and num(ne[pi]) is not None:
            pc['pop_checked'] += 1
            same = num(ne[pi]) == rr['denominator']
            pc['pop_equal'] += int(same)
            if not same:
                pc['pop_diffs'].append({'year': year, 'osep_population': num(ne[pi]), 'staged_pep_denominator': rr['denominator'],
                                        'rel_diff': round((rr['denominator'] - num(ne[pi])) / num(ne[pi]), 5)})
    res['agreement_rate'] = res['agree'] / res['checked'] if res['checked'] else None
    return res
