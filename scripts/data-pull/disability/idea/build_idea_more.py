"""Part B exiting, Part B discipline and Part C exiting measures (called from build_idea.main)."""
from idea_common import *      # noqa: F401,F403
import extract_idea as X

EXIT_LABEL = {
    'grad_regular': ('graduated with a regular high school diploma', 'Graduated with regular high school diploma'),
    'certificate': ('received a certificate of completion', 'Received a certificate'),
    'max_age': ('reached the maximum age for services', 'Reached maximum age'),
    'died': ('died', 'Died'),
    'dropped_out': ('dropped out', 'Dropped out'),
    'transferred_regular': ('transferred to regular education', 'Transferred to regular education'),
    'moved_continuing': ('moved, known to be continuing in education', 'Moved, known to be continuing'),
}
DISC_LABEL = {
    'oss_gt10': ('suspended or expelled out of school for more than 10 days', 'Children with disabilities suspended or expelled out of school for more than 10 days'),
    'oss_le10': ('suspended or expelled out of school for 10 days or less', 'Children with disabilities suspended or expelled out of school for 10 days or less'),
    'iss_gt10': ('suspended in school for more than 10 days', 'Children with disabilities suspended in school for more than 10 days'),
    'iss_le10': ('suspended in school for 10 days or less', 'Children with disabilities suspended in school for 10 days or less'),
}
ZERO_2006_REASON = ('Withheld: the 2006-07 Part B discipline file reports 0 for every Nebraska race group and every discipline measure, which is not '
                    'credible beside 2007-08 (e.g. 684 children suspended out of school more than 10 days); treated as not reported')


def build(m):
    build_exit(m)
    build_discipline(m)
    build_c_exit(m)


def _race_present(cells):
    """races whose cells are not all '-' (the source did not collect the race in that year)."""
    out = {}
    for (code, r), (v, f) in cells.items():
        out.setdefault(r, False)
        if v is not None or f not in ('-', 'blank'):
            out[r] = True
    return {r for r, ok in out.items() if ok}


def build_exit(m):
    F = 'geo_indicators_disability_idea_partb_exit.json'
    ex = {fy: X.extract_b_exit(fy) for fy in X.B_EXIT_FILES}
    SRC = m.SRC_BX
    defn = ('Students with disabilities (IDEA Part B, all disabilities) ages 14-21 who stopped receiving special education services in the school year, by '
            'reason, by race group. %s')
    # share of ALL exiters (Total exiting special education), 2008-09 on (the total row is not published before)
    for code, (phrase, srclab) in EXIT_LABEL.items():
        iid = m.meta(f'dd.idea_b.exit_share.{code}', f'Share of students exiting special education who {phrase} (IDEA Part B)', 'percent_0_100', 'share', 1,
                     m.DOMAIN_EDU, 'share',
                     defn % ('Share = students with exit reason "%s" as a percent of all students of the same race group exiting special education that year (published '
                             '"Total exiting special education" row). The exit reasons of one race group partition that total. Series starts 2008-09 (earlier files publish only '
                             '"Total exiting school").' % srclab),
                     SRC, '2008-09 to 2023-24', direction='higher_better' if code == 'grad_regular' else ('lower_better' if code == 'dropped_out' else 'neutral'))
        for fy, cells in ex.items():
            if fy < 2008:
                continue
            present = _race_present(cells)
            for race in RACES:
                if race not in present:
                    continue
                a = cells.get((code, race)); d = cells.get(('total_sped', race))
                if a is None or d is None:
                    continue
                n, fa = a; den, fd = d
                if n is not None and den not in (None, 0):
                    m.mkrow(F, iid, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=m.small_den(den))
                else:
                    fl = fa if n is None else fd
                    m.mkrow(F, iid, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                            reason=m.reason_for(fl or 'x', '(exit count or total not published)') if den != 0 else 'Denominator is zero',
                            source_flag='code:%s;total:%s' % (fa or 'num', fd or 'num'))
    # leaver basis (Total exiting school), all years 2005-06 on: graduated with regular diploma, dropped out
    for code, phrase, direction in (('grad_regular', 'graduated with a regular high school diploma', 'higher_better'),
                                    ('dropped_out', 'dropped out', 'lower_better')):
        iid = m.meta(f'dd.idea_b.exit_leaver_share.{code}',
                     f'Share of students leaving school from special education who {phrase} (IDEA Part B)', 'percent_0_100', 'share', 1, m.DOMAIN_EDU, 'share',
                     defn % ('Share = students with exit reason "%s" as a percent of students of the same race group who left school (published "Total exiting school" '
                             'row = graduates with regular or alternate diploma, certificate, maximum age, dropped out and died; students who transferred to regular '
                             'education or moved known to be continuing are not in this denominator). This is the OSEP leaver basis; it is not the federal adjusted-cohort '
                             'graduation rate.' % EXIT_LABEL[code][1]),
                     SRC, '2005-06 to 2023-24', direction=direction)
        for fy, cells in ex.items():
            present = _race_present(cells)
            for race in RACES:
                if race not in present:
                    continue
                a = cells.get((code, race)); d = cells.get(('total_school', race))
                if a is None or d is None:
                    continue
                n, fa = a; den, fd = d
                if n is not None and den not in (None, 0):
                    m.mkrow(F, iid, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=m.small_den(den))
                else:
                    fl = fa if n is None else fd
                    m.mkrow(F, iid, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                            reason=m.reason_for(fl or 'x', '(exit count or total not published)') if den != 0 else 'Denominator is zero',
                            source_flag='code:%s;total:%s' % (fa or 'num', fd or 'num'))
    # exiting counts
    iid = m.meta('dd.idea_b.exit_count.total_exiting_special_education', 'Students ages 14-21 exiting special education (IDEA Part B)', 'count', 'count', 0,
                 m.DOMAIN_EDU, 'count', defn % 'Count = published "Total exiting special education" (all exit reasons including transferred to regular education and moved known to be continuing).',
                 SRC, '2008-09 to 2023-24')
    for fy, cells in ex.items():
        if fy < 2008:
            continue
        present = _race_present(cells)
        for race in RACES:
            if race not in present:
                continue
            c = cells.get(('total_sped', race))
            if c is None:
                continue
            v, f = c
            if v is not None:
                m.mkrow(F, iid, race, fy, v, 'count', 'count')
            else:
                m.mkrow(F, iid, race, fy, None, 'count', 'count', suppressed=True, reason=m.reason_for(f), source_flag=f)


def build_discipline(m):
    F = 'geo_indicators_disability_idea_partb_discipline.json'
    SRC = m.SRC_BD + '; child counts from the Part B Child Count file; ' + 'IDEA Section 618'
    disc = {fy: X.extract_b_discipline(fy)[0] for fy in X.B_DISC_FILES}
    # race child counts (ages 3-21) from the same school year's child count (fall year = file year)
    cnt = {fy: X.extract_b_counts(fy)[0] for fy in range(2005, 2025)}

    def child_total_flag(fy, race):
        c = cnt[fy].get(('all_disabilities', race))
        if not c:
            return None, 'blank'
        return m.combine_flags([c.get('ec', (None, 'blank')), c.get('sa', (None, 'blank'))])

    def child_total(fy, race):
        return child_total_flag(fy, race)[0]

    for k, (phrase, long_label) in DISC_LABEL.items():
        icount = m.meta(f'dd.idea_b.discipline_count.{k}', f'Children with disabilities {phrase} (IDEA Part B)', 'count', 'count', 0, m.DOMAIN_EDU, 'count',
                        'Unduplicated number of children with disabilities (IDEA Part B, ages 3-21) who were %s during the school year, by race group of the child '
                        '(published discipline data, SEA level). A child suspended in more than one way can be counted in more than one measure.' % phrase,
                        m.SRC_BD, '2006-07 to 2023-24', direction='lower_better')
        irate = m.meta(f'dd.idea_b.discipline_rate.{k}', f'Percent of children with disabilities {phrase} (IDEA Part B)', 'percent_0_100', 'rate', 2, m.DOMAIN_EDU, 'rate',
                       'Children with disabilities %s during the school year (published discipline count) divided by the Part B ages 3-21 child count of the same race group '
                       'in the same school year (fall child count, same file year) x 100. The discipline collection covers children with disabilities ages 3-21 reported by the '
                       'state; the child count is the all-environments, all-disabilities ages 3-21 total. Numerator and denominator come from two collections, so the rate '
                       'is approximate.' % phrase, SRC, '2006-07 to 2023-24', direction='lower_better')
        for fy, cells in disc.items():
            races_present = {r for (kk, r) in cells}
            for race in RACES:
                if race not in races_present:
                    continue
                c = cells.get((k, race))
                if c is None:
                    continue
                v, f = c
                all_zero = all(cells[(kk, r)][0] == 0 for (kk, r) in cells) if fy == 2006 else False
                den = child_total(fy, race)
                if all_zero:
                    m.mkrow(F, icount, race, fy, None, 'count', 'count', suppressed=True, reason=ZERO_2006_REASON, source_flag='all_zero_2006_07')
                    m.mkrow(F, irate, race, fy, None, 'percent_0_100', 'percent', denominator=den, suppressed=True, reason=ZERO_2006_REASON, source_flag='all_zero_2006_07')
                    continue
                if v is not None:
                    m.mkrow(F, icount, race, fy, v, 'count', 'count')
                else:
                    m.mkrow(F, icount, race, fy, None, 'count', 'count', suppressed=True, reason=m.reason_for(f), source_flag=f)
                if v is not None and den:
                    m.mkrow(F, irate, race, fy, 100.0 * v / den, 'percent_0_100', 'percent', numerator=v, denominator=den, quality=m.small_den(den))
                else:
                    # the numerator may be published while the child-count denominator is flagged: say which of the two the source withheld (the denominator's own flag, not a default 'x')
                    dflag = child_total_flag(fy, race)[1] if v is not None else None
                    why = (('The ages 3-21 child count of this group is 0, so the rate is undefined' if dflag is None else
                            m.reason_for(dflag, '(the ages 3-21 child count of this group is not published, so the rate cannot be computed)')) if v is not None
                           else m.reason_for(f, '(discipline count not published)'))
                    m.mkrow(F, irate, race, fy, None, 'percent_0_100', 'percent', numerator=v, denominator=den, suppressed=True,
                            reason=why, source_flag='disc:%s;count:%s' % (f or 'num', dflag if v is not None else ('num' if den else 'missing')))


def build_c_exit(m):
    F = 'geo_indicators_disability_idea_partc_exit.json'
    ex = {fy: X.extract_c_exit(fy) for fy in X.C_EXIT_FILES}
    iid = m.meta('dd.idea_c.exit_count.part_b_eligible_exiting', 'Infants and toddlers who left early intervention eligible for preschool special education (IDEA Part C)',
                 'count', 'count', 0, m.DOMAIN_HEALTH, 'count',
                 'Number of infants and toddlers who exited Part C during the 12-month reporting period (July 1 to June 30) and were determined eligible for Part B '
                 '("Part B eligible, exiting Part C"; labelled "Part B eligible" in the 2010-11 file), by race group.',
                 m.SRC_CX, '2010-11 to 2023-24')
    for fy, cells in ex.items():
        present = _race_present({k: v for k, v in cells.items() if k[0] == 'part_b_exiting'})
        for race in RACES:
            if race not in present:
                continue
            c = cells.get(('part_b_exiting', race))
            if c is None:
                continue
            v, f = c
            if v is not None:
                m.mkrow(F, iid, race, fy, v, 'count', 'count')
            else:
                m.mkrow(F, iid, race, fy, None, 'count', 'count', suppressed=True, reason=m.reason_for(f), source_flag=f)
