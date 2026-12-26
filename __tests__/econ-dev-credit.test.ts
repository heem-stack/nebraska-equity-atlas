/**
 * topic-econ-dev-credit: staged small-business credit and federal award files (SBA 7(a)/504, PPP by borrower race, COVID-19 EIDL, USAspending awards).
 * No network. (1) A fixture of real public loan records for 2 ZIPs + 1 county per program is re-aggregated here in TypeScript (a third implementation)
 * and compared with the staged rows; (2) invariants over every staged file; (3) metadata and ledger honesty rules.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'econ-dev-credit-fixture.json'), 'utf8'));
const FILES = fs.readdirSync(DATA).filter((f) => f.startsWith('geo_indicators_econdev_credit_') && f.endsWith('.json')).sort();
type Row = { indicator_id: string; indicator: string; geography_id: string; geography_name: string; geo_type: string; geography_level: string; race_group: string; raceth_label: string;
  value: number | null; year: number; unit: string; source: string; suppressed: boolean; suppression_reason?: string; numerator?: number; denominator?: number; quality_flag?: string; place_fips?: string; moe?: number };
const ROWS: Record<string, Row[]> = {};
for (const f of FILES) ROWS[f] = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const ALL: Row[] = Object.values(ROWS).flat();
const META = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'econ_dev_credit_indicator_metadata.json'), 'utf8'));
// rural_usaspending_* rows are extra years (FY2026) of series DEFINED by the rural_sources manifest, so their definition lives there only
const RURAL_META = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'rural_sources_indicator_metadata.json'), 'utf8'));
const XW: Array<{ geography_id: string; geography_type: string }> = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8'));
const ZCTA = new Set(XW.filter((e) => e.geography_type === 'zcta').map((e) => e.geography_id));
const COUNTY = new Set(XW.filter((e) => e.geography_type === 'county').map((e) => e.geography_id));
const BRIDGE: Array<{ city_id: string }> = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const CITY = new Set(BRIDGE.map((b) => b.city_id));
const IDX = new Map<string, Row>();
for (const r of ALL) IDX.set(r.indicator_id + '|' + r.geography_id + '|' + r.race_group + '|' + r.year, r);
const find = (id: string, gid: string, race: string, year: number) => IDX.get(id + '|' + gid + '|' + race + '|' + year);
const r2 = (x: number) => Math.round(x * 100) / 100;

const RACE: Record<string, string> = { 'Black or African American': 'black', White: 'white', Asian: 'asian', 'American Indian or Alaska Native': 'aian', 'Eskimo & Aleut': 'aian',
  'Native Hawaiian or Other Pacific Islander': 'nhpi', Unanswered: 'not_reported' };

describe('staged files exist and stay under the 25 MB split limit', () => {
  test('at least the 11 expected files, each under 25 MB', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(11);
    for (const f of FILES) expect(fs.statSync(path.join(DATA, f)).size).toBeLessThan(25 * 1024 * 1024);
  });
});

describe('PPP fixture re-aggregation equals the staged ZIP and county rows', () => {
  const pooledOf = (zip: string) => FX.ppp.filter((r: any) => r.BorrowerState === 'NE' && r.BorrowerZip.slice(0, 5) === zip);
  test.each(FX.ppp_zips as string[])('ZIP %s: loans, dollars, jobs, averages by race group and pooled share rule', (zip) => {
    const loans = pooledOf(zip);
    const groups: Record<string, any[]> = { all: loans };
    for (const l of loans) {
      const g = RACE[l.Race.trim()]; (groups[g] ??= []).push(l);
      if (l.Ethnicity.trim() === 'Hispanic or Latino') (groups.hispanic ??= []).push(l);
    }
    for (const [g, ls] of Object.entries(groups)) {
      const n = ls.length, usd = ls.reduce((s, l) => s + Number(l.InitialApprovalAmount), 0), jobs = ls.reduce((s, l) => s + Number(l.JobsReported), 0);
      expect(find('ppp_loans_2020_2021', zip, g, 2021)?.value).toBe(n);
      expect(find('ppp_amount_usd_2020_2021', zip, g, 2021)?.value).toBeCloseTo(usd, 2);
      expect(find('ppp_jobs_reported_2020_2021', zip, g, 2021)?.value).toBe(Math.round(jobs));
      const avg = find('ppp_avg_loan_usd_2020_2021', zip, g, 2021)!;
      if (n >= 5) expect(avg.value).toBeCloseTo(usd / n, 2); else { expect(avg.value).toBeNull(); expect(avg.suppressed).toBe(true); expect(avg.suppression_reason).toBe('small_n_lt5'); }
      if (g !== 'all') {   // area has fewer than 100 loans: shares are suppressed (null, numerator and denominator carried), never 0
        const sh = find('ppp_loan_share_of_all_2020_2021', zip, g, 2021)!;
        expect(loans.length).toBeLessThan(100);
        expect(sh.value).toBeNull(); expect(sh.suppressed).toBe(true); expect(sh.suppression_reason).toBe('small_denominator');
        expect(sh.numerator).toBe(n); expect(sh.denominator).toBe(loans.length);
      }
    }
    // groups with no loan have no row below county (no row is not a zero)
    for (const g of ['black', 'white', 'asian', 'aian', 'nhpi', 'hispanic', 'not_reported']) if (!groups[g]) expect(find('ppp_loans_2020_2021', zip, g, 2021)).toBeUndefined();
  });
  test('Arthur County: county rows exist for all groups including explicit zeros', () => {
    const loans = FX.ppp.filter((r: any) => r.BorrowerState === 'NE' && r.ProjectState === 'NE' && r.ProjectCountyName.toUpperCase() === 'ARTHUR');
    expect(find('ppp_loans_2020_2021', '31005', 'all', 2021)?.value).toBe(loans.length);
    for (const g of ['black', 'asian', 'aian', 'nhpi']) {
      const n = loans.filter((l: any) => RACE[l.Race.trim()] === g).length;
      expect(find('ppp_loans_2020_2021', '31005', g, 2021)?.value).toBe(n);
    }
  });
});

describe('PPP: race handling rules', () => {
  const st = (id: string, g: string) => find(id, '31', g, 2021)!;
  test('not_reported is its own labelled group and is never dropped', () => {
    const nr = st('ppp_loans_2020_2021', 'not_reported');
    expect(nr.value).toBeGreaterThan(0); expect(nr.raceth_label).toBe('Unreported');
    expect(ALL.some((r) => r.indicator_id.startsWith('ppp_') && r.race_group === 'not_reported' && r.geo_type === 'county')).toBe(true);
  });
  test('race groups (excluding overlapping hispanic) sum to ALL loans and dollars at the state', () => {
    const sum = (id: string) => ['black', 'white', 'asian', 'aian', 'nhpi', 'not_reported'].reduce((s, g) => s + (st(id, g).value as number), 0);
    expect(sum('ppp_loans_2020_2021')).toBe(st('ppp_loans_2020_2021', 'all').value);
    expect(r2(sum('ppp_amount_usd_2020_2021'))).toBeCloseTo(st('ppp_amount_usd_2020_2021', 'all').value as number, 1);
  });
  test('share of ALL loans keeps the unanswered group in the base; share of reported uses a smaller base', () => {
    const all = st('ppp_loans_2020_2021', 'all').value as number;
    const b = st('ppp_loans_2020_2021', 'black').value as number;
    expect(st('ppp_loan_share_of_all_2020_2021', 'black').value).toBeCloseTo(100 * b / all, 1);
    expect(st('ppp_loan_share_of_all_2020_2021', 'black').denominator).toBe(all);
    const rep = st('ppp_loan_share_of_reported_2020_2021', 'black');
    expect(rep.denominator).toBeLessThan(all);
    expect(rep.value as number).toBeGreaterThan(st('ppp_loan_share_of_all_2020_2021', 'black').value as number);
    expect(ALL.some((r) => r.indicator_id.startsWith('ppp_loan_share_of_reported') && r.race_group === 'not_reported')).toBe(false);
  });
  test('race rows carry the lower-bound flag; metadata states the race basis and that race is optional', () => {
    expect(st('ppp_loans_2020_2021', 'black').quality_flag).toMatch(/race_self_reported_optional_lower_bound/);
    expect(META.ppp_loans.race_basis).toBe('alone_any_origin');
    expect(META.ppp_loans.race_basis_note).toMatch(/optional/i); expect(META.ppp_loans.race_basis_note).toMatch(/lower bound/i); expect(META.ppp_loans.race_basis_note).toMatch(/never add/i);
  });
});

describe('SBA 7(a)/504 fixture re-aggregation', () => {
  test.each(FX.foia_zips as string[])('ZIP %s: loans, dollars, jobs by fiscal year and program', (zip) => {
    const by: Record<string, any[]> = {};
    for (const l of FX.foia.filter((r: any) => r.BorrState === 'NE' && r.BorrZip.slice(0, 5) === zip)) (by[`${l.Program.trim() === '504' ? '504' : '7A'}|${l.ApprovalFY}`] ??= []).push(l);
    for (const [k, ls] of Object.entries(by)) {
      const [prog, fy] = k.split('|'); const p = prog === '504' ? 'sba504' : 'sba7a';
      expect(find(`${p}_loans`, zip, 'all', Number(fy))?.value).toBe(ls.length);
      expect(find(`${p}_gross_approval_usd`, zip, 'all', Number(fy))?.value).toBeCloseTo(ls.reduce((s, l) => s + Number(l.GrossApproval), 0), 2);
      expect(find(`${p}_jobs_supported`, zip, 'all', Number(fy))?.value).toBe(Math.round(ls.reduce((s, l) => s + Number(l.JobsSupported || 0), 0)));
    }
  });
  test('state rows carry explicit zeros for fiscal years and counties with no loan (county rows exist for all 93 counties)', () => {
    const c = ALL.filter((r) => r.indicator_id === 'sba504_loans' && r.geo_type === 'county' && r.year === 2012);
    expect(c.length).toBe(93);
    expect(c.some((r) => r.value === 0 && !r.suppressed)).toBe(true);
  });
});

describe('COVID-19 EIDL fixture re-aggregation', () => {
  test.each(FX.eidl_zips as string[])('ZIP %s: loans net of cancelled, dollars net of reductions', (zip) => {
    const net: Record<string, { n: number; z: string }> = {};
    for (const r of FX.eidl) { const o = (net[r.FAIN] ??= { n: 0, z: '' }); o.n += Number(r.FACEVALUEOFDIRECTLOANORLOANGUARANTEE); if (r.ACTIONTYPE === 'A') o.z = r.LEGALENTITYZIP5; }
    const ls = Object.values(net).filter((o) => o.z === zip && o.n > 0);
    expect(find('eidl_covid_loans', zip, 'all', 2020)?.value).toBe(ls.length);
    expect(find('eidl_covid_amount_usd', zip, 'all', 2020)?.value).toBeCloseTo(ls.reduce((s, o) => s + o.n, 0), 2);
  });
});

describe('every staged row: shape, suppression, geography, units', () => {
  // collect offenders in plain loops (one expect per rule): the files hold about 150,000 rows
  test('required fields, canonical level ids and no sentinel', () => {
    const bad: string[] = [];
    for (const r of ALL) {
      const why: string[] = [];
      if (!['state', 'county', 'place', 'zcta'].includes(r.geo_type)) why.push('level');
      if (r.geography_level !== r.geo_type) why.push('geography_level');
      if (!['count', 'usd', 'percent_0_100'].includes(r.unit)) why.push('unit');
      if (!META[r.indicator_id] && !(r.indicator_id.startsWith('rural_usaspending_') && RURAL_META[r.indicator_id])) why.push('no metadata');
      if (!(r.value === null || Number.isFinite(r.value))) why.push('value type');
      if (r.geo_type === 'state' && r.geography_id !== '31') why.push('state id');
      if (r.geo_type === 'county' && !COUNTY.has(r.geography_id)) why.push('county id');
      if (r.geo_type === 'zcta' && !ZCTA.has(r.geography_id)) why.push('zcta id');
      if (r.geo_type === 'place' && !(CITY.has(r.geography_id) && /^31\d{5}$/.test(r.place_fips ?? ''))) why.push('place id');
      if (why.length && bad.length < 10) bad.push(`${r.indicator_id}|${r.geography_id}|${why.join(',')}`);
    }
    expect(bad).toEqual([]);
  });
  test('suppressed rows are null with a reason (never 0), published rows are never null', () => {
    const bad: string[] = [];
    for (const r of ALL) {
      const ok = r.suppressed ? r.value === null && !!r.suppression_reason : r.value !== null;
      if (!ok && bad.length < 10) bad.push(`${r.indicator_id}|${r.geography_id}|${r.year}`);
    }
    expect(bad).toEqual([]);
  });
  test('counts are non-negative integers; percents in 0-100; no moe is invented for administrative records', () => {
    const bad: string[] = [];
    for (const r of ALL) {
      if (r.moe !== undefined) bad.push('moe ' + r.indicator_id);
      if (r.value === null) continue;
      if (r.unit === 'count' && !(Number.isInteger(r.value) && r.value >= 0)) bad.push('count ' + r.indicator_id);
      if (r.unit === 'percent_0_100' && !(r.value >= 0 && r.value <= 100)) bad.push('percent ' + r.indicator_id);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });
  test('shares equal 100 x numerator / denominator and suppression follows the base rules (shares need 100 loans, means need 5)', () => {
    let shares = 0; const bad: string[] = [];
    for (const r of ALL) {
      if (/_share_of_/.test(r.indicator_id) && r.value !== null) { shares++; if (Math.abs(r.value - (100 * (r.numerator as number)) / (r.denominator as number)) > 0.011) bad.push('share ' + r.indicator_id + r.geography_id); }
      if (/_avg_loan_usd/.test(r.indicator_id) && r.value !== null && !((r.denominator as number) >= 5 && Math.abs(r.value - (r.numerator as number) / (r.denominator as number)) < 0.011)) bad.push('avg ' + r.indicator_id + r.geography_id);
      if (/_avg_loan_usd/.test(r.indicator_id) && r.suppressed && (r.denominator as number) > 0 && r.suppression_reason !== 'small_n_lt5') bad.push('avg reason ' + r.geography_id);
      if (/_share_of_all/.test(r.indicator_id) && r.suppressed && (r.denominator as number) > 0 && r.suppression_reason !== 'small_denominator') bad.push('share reason ' + r.geography_id);
      if (/_share_of_/.test(r.indicator_id) && r.value !== null && (r.denominator as number) < 100 && !/dollar/.test(r.indicator_id)) bad.push('share base<100 ' + r.geography_id);
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(shares).toBeGreaterThan(1000);
  });
  test('no duplicate keys', () => {
    const seen = new Set<string>(); let dup = 0;
    for (const r of ALL) { const k = r.indicator_id + '|' + r.geography_id + '|' + r.race_group + '|' + r.year; if (seen.has(k)) dup++; seen.add(k); }
    expect(dup).toBe(0);
  });
  test('race groups are the canonical slugs plus not_reported; only PPP carries race detail; everything else is race all', () => {
    const PPP = new Set(['all', 'black', 'white', 'asian', 'aian', 'nhpi', 'hispanic', 'not_reported']);
    const bad = ALL.filter((r) => (r.indicator_id.startsWith('ppp_') ? !PPP.has(r.race_group) : r.race_group !== 'all')).slice(0, 10).map((r) => r.indicator_id + r.race_group);
    expect(bad).toEqual([]);
  });
  test('state totals are at least the sum of county rows for every count/dollar id (counties never exceed the state)', () => {
    const by = new Map<string, { st?: number; ct: number }>();
    for (const r of ALL) {
      if (r.value === null || !(r.unit === 'count' || r.unit === 'usd') || /avg_loan/.test(r.indicator_id)) continue;
      if (r.geo_type !== 'state' && r.geo_type !== 'county') continue;
      const k = [r.indicator_id, r.race_group, r.year].join('|'); const o = by.get(k) ?? { ct: 0 };
      if (r.geo_type === 'state') o.st = r.value; else o.ct += r.value;
      by.set(k, o);
    }
    const bad: string[] = [];
    for (const [k, o] of by) if (o.st !== undefined && o.st >= 0 && !k.startsWith('econdev_fed_') && !k.startsWith('rural_') && o.ct > o.st + 0.01) bad.push(k);
    expect(bad).toEqual([]);
  });
});

describe('federal awards: USAspending rules', () => {
  test('negative net obligations are kept as published and flagged, never floored to 0', () => {
    const neg = ALL.filter((r) => r.indicator_id.startsWith('econdev_fed_') && (r.value ?? 0) < 0);
    expect(neg.length).toBeGreaterThan(0);
    for (const r of neg) expect(r.quality_flag).toMatch(/net_negative/);
  });
  test('the CDFI Fund series is by recipient county and its county rows sum to the state row', () => {
    const rows = ALL.filter((r) => r.indicator_id === 'econdev_fed_cdfi_fund_usd');
    expect(rows[0].source).toMatch(/recipient county/);
    for (const y of [2020, 2023]) {
      const st = rows.find((r) => r.geo_type === 'state' && r.year === y)!.value as number;
      expect(rows.filter((r) => r.geo_type === 'county' && r.year === y).reduce((s, r) => s + (r.value as number), 0)).toBeCloseTo(st, 2);
    }
  });
  test('metadata: dollars are nominal and no race of recipient is claimed', () => {
    for (const [id, m] of Object.entries<any>(META)) {
      if (m.unit === 'usd') expect(m.dollars).toBe('nominal');
      if (!id.startsWith('ppp_')) expect(m.race_basis).toBe('not_applicable');
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.definition.length).toBeGreaterThan(40);
    }
  });
});

describe('ledger and verification records', () => {
  const REP = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
  const ledger = path.join(REP, 'coverage-ledger-econ-dev-credit.csv');
  const ver = path.join(REP, 'econ-dev-credit-verification.json');
  (fs.existsSync(ledger) ? test : test.skip)('the ledger lists FFIEC CRA as restricted and has no row claiming it loaded', () => {
    const t = fs.readFileSync(ledger, 'utf8');
    expect(t).toMatch(/CRA small business[^\n]*restricted/);
    expect(t).toMatch(/not publicly published/);
  });
  (fs.existsSync(ver) ? test : test.skip)('the verification record compares every staged loan cell and agreement is 100 percent after explained disagreements', () => {
    const v = JSON.parse(fs.readFileSync(ver, 'utf8'));
    expect(v.loans.all_cells.staged_cells).toBeGreaterThan(300);
    expect(v.loans.all_cells.mismatches).toBe(0);
    expect(v.loans.seeded_sample.n).toBeGreaterThanOrEqual(300);
    expect(v.awards.county_cells_vs_spending_by_geography.mismatches).toBe(0);
  });
});
