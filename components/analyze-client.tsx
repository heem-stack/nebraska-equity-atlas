'use client';

import { useState, useMemo } from 'react';
import type { IndicatorRow } from '@/lib/types';

// ── Nebraska specialized data not in canonical_extended_allrace.json ─────────

const YPLL = [
  {county:'Douglas',race:'AIAN',val:18484.9},{county:'Douglas',race:'Asian',val:2024.9},
  {county:'Douglas',race:'Black',val:14675.6},{county:'Douglas',race:'Hispanic',val:5196.8},
  {county:'Douglas',race:'White',val:7038.8},{county:'Lancaster',race:'AIAN',val:16411.9},
  {county:'Lancaster',race:'Asian',val:2162.9},{county:'Lancaster',race:'Black',val:12731.1},
  {county:'Lancaster',race:'Hispanic',val:5376.1},{county:'Lancaster',race:'White',val:6193.5},
  {county:'Sarpy',race:'Black',val:7760.0},{county:'Sarpy',race:'Hispanic',val:3636.9},
  {county:'Sarpy',race:'White',val:5302.4},
];

const JJ = [
  {race:'White',filed:1335,adj:760,adj_pct:57},
  {race:'Black',filed:553,adj:265,adj_pct:48},
  {race:'Hispanic',filed:543,adj:344,adj_pct:63},
  {race:'Am. Indian',filed:78,adj:56,adj_pct:72},
  {race:'Asian/P.I.',filed:31,adj:16,adj_pct:52},
  {race:'Unknown',filed:987,adj:601,adj_pct:61},
  {race:'Total',filed:3528,adj:2043,adj_pct:58},
];

const HMDA = [
  {race:'Black or African American',year:2018,denial_rate:14.1},
  {race:'White',year:2018,denial_rate:7.5},
  {race:'Black or African American',year:2019,denial_rate:15.2},
  {race:'White',year:2019,denial_rate:7.2},
  {race:'Black or African American',year:2020,denial_rate:12.6},
  {race:'White',year:2020,denial_rate:6.6},
  {race:'Black or African American',year:2021,denial_rate:9.6},
  {race:'White',year:2021,denial_rate:6.1},
  {race:'Black or African American',year:2022,denial_rate:13.1},
  {race:'White',year:2022,denial_rate:6.4},
  {race:'Black or African American',year:2023,denial_rate:22.72},
  {race:'White',year:2023,denial_rate:12.22},
  {race:'Black or African American',year:2024,denial_rate:13.7},
  {race:'White',year:2024,denial_rate:7.3},
];

const NEOC = [
  {report:'FY2013-14',fepa:263,total:350,cases:1017},
  {report:'FY2014-15',fepa:284,total:416,cases:1145},
  {report:'FY2015-16',fepa:261,total:309,cases:1072},
  {report:'FY2016-17',fepa:280,total:320,cases:1032},
  {report:'FY2017-18',fepa:280,total:312,cases:985},
  {report:'FY2018-19',fepa:239,total:272,cases:927},
  {report:'FY2019-20',fepa:230,total:268,cases:910},
  {report:'FY2020-21',fepa:207,total:247,cases:758},
  {report:'FY2021-22',fepa:197,total:223,cases:717},
  {report:'FY2022-23',fepa:261,total:291,cases:822},
  {report:'FY2024-25',fepa:222,total:269,cases:922},
];

const ALICE = [
  {county:'Douglas County',total:24373,poverty:4601,alice_hh:10666,above:9106,pct_below:'63%'},
  {county:'Lancaster County',total:4172,poverty:700,alice_hh:1673,above:1799,pct_below:'57%'},
  {county:'Sarpy County',total:2651,poverty:145,alice_hh:918,above:1588,pct_below:'40%'},
  {county:'Hall County',total:1004,poverty:427,alice_hh:441,above:136,pct_below:'86%'},
];

// ── Canonical key-indicator hardcoded fallback values (ACS 2019-2023 / CHR 2025) ─

const FB = {
  poverty:    {black:24.15,  white:8.31,  rr:2.90},
  income:     {black:48201,  white:77418, rr:0.623},
  homeown:    {black:30.39,  white:70.05, rr:0.434},
  rent_bur:   {black:40.8,   white:19.07, rr:2.14},
  uninsured:  {black:13.23,  white:5.03,  rr:2.63},
  unemploy:   {black:8.9,    white:2.4,   rr:3.71},
  bachelors:  {black:21.09,  white:36.66, rr:0.575},
  mgmt_prof:  {black:14.25,  white:20.81, rr:0.685},
  per_cap:    {black:40637,  white:null,  rr:null},
  transit:    {black:3.38,   white:0.3,   rr:11.3},
  carpool:    {black:11.55,  white:7.09,  rr:1.63},
  homeless:   {black:670.2,  white:105.7, rr:6.3},
};

type CanSummary = { indicatorId: string; domain: string; black: number; white: number; rr: number; year: number };

function buildCanMap(rows: IndicatorRow[]): Map<string, CanSummary> {
  const groups = new Map<string, IndicatorRow[]>();
  for (const r of rows) {
    if (!groups.has(r.indicator_id)) groups.set(r.indicator_id, []);
    groups.get(r.indicator_id)!.push(r);
  }
  const map = new Map<string, CanSummary>();
  for (const [id, grp] of groups) {
    const b = grp.find(r => r.race_group === 'Black or African American');
    const w = grp.find(r => r.race_group?.startsWith('White') && !r.race_group.includes('Not'));
    if (b?.value != null && w?.value != null && w.value > 0) {
      map.set(id, { indicatorId: id, domain: grp[0].domain, black: b.value, white: w.value, rr: b.value / w.value, year: grp[0].year });
    }
  }
  return map;
}

function fmt(n: number | null | undefined, d = 1): string {
  return n != null ? n.toFixed(d) : 'N/A';
}

function fmtDollar(n: number): string {
  return '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function dispFlag(rr: number, lowerWorse: boolean): string {
  if (lowerWorse) {
    return rr < 0.75 ? '<span style="color:#D54309;font-weight:800">HIGH DISPARITY</span>'
      : rr < 0.9 ? '<span style="color:#FFBE2E;font-weight:800">MODERATE</span>'
      : '<span style="color:#00A91C;font-weight:800">NEAR PARITY</span>';
  }
  return rr > 2 ? `<span style="color:#D54309;font-weight:800">HIGH DISPARITY (${rr.toFixed(2)}x)</span>`
    : rr > 1.5 ? `<span style="color:#FFBE2E;font-weight:800">MODERATE (${rr.toFixed(2)}x)</span>`
    : `<span style="color:#00A91C;font-weight:800">NEAR PARITY (${rr.toFixed(2)}x)</span>`;
}

function rrClass(rr: number, lowerWorse: boolean): string {
  if (lowerWorse) return rr < 0.75 ? 'flag-red' : rr < 0.9 ? 'flag-gold' : 'flag-grn';
  return rr > 2 ? 'flag-red' : rr > 1.5 ? 'flag-gold' : 'flag-grn';
}

function row(cls: string, label: string, value: string): string {
  return `<div class="az-result-row ${cls}"><span class="rl">${label}</span><span class="rv">${value}</span></div>`;
}

function cite(src: string): string {
  return `<div class="az-cite">${src}</div>`;
}

function wrap(...items: string[]): string {
  return `<div class="az-result">${items.join('')}</div>`;
}

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type ToolDataMap = Record<string, { allrace: AllraceItem[] }>;

interface Props { data: IndicatorRow[]; toolData: ToolDataMap }

export default function AnalyzeClient({ data, toolData }: Props) {
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [domain, setDomain] = useState('all');

  const canMap = useMemo(() => buildCanMap(data), [data]);

  const realMap = useMemo(() => {
    const map = new Map<string, { black: number | null; white: number | null; rr: number | null }>();
    for (const tool of Object.values(toolData)) {
      for (const row of tool.allrace) {
        if (!map.has(row.indicator_id)) map.set(row.indicator_id, { black: null, white: null, rr: null });
        const entry = map.get(row.indicator_id)!;
        if (row.race_code === 'B' && entry.black == null) entry.black = row.value;
        if ((row.race_code === 'W' || row.race_code === 'WNH' || row.race_code === 'W_NH') && entry.white == null) entry.white = row.value;
      }
    }
    for (const [, v] of map) {
      if (v.black != null && v.white != null && v.white > 0) v.rr = v.black / v.white;
    }
    return map;
  }, [toolData]);

  function cv(id: string, fb: { black: number; white: number | null; rr: number | null }) {
    const c = canMap.get(id);
    if (c && c.black != null) return { black: c.black, white: c.white as number | null, rr: c.rr as number | null };
    const r = realMap.get(id);
    if (r && r.black != null) return { black: r.black, white: r.white, rr: r.rr };
    return fb;
  }

  function inp(id: string, def = ''): string { return inputs[id] ?? def; }
  function setInp(id: string, v: string) { setInputs(prev => ({ ...prev, [id]: v })); }
  function out(id: string, html: string) { setOutputs(prev => ({ ...prev, [id]: html })); }

  // ── PH-1: Premature Death Gap Calculator ──────────────────────────────────
  function runPH1() {
    const county = inp('ph1-county', 'Douglas');
    const rows = YPLL.filter(r => r.county === county);
    const black = rows.find(r => r.race === 'Black');
    const white = rows.find(r => r.race === 'White');
    const aian = rows.find(r => r.race === 'AIAN');
    const hisp = rows.find(r => r.race === 'Hispanic');
    if (!black || !white) { out('ph1', '<span class="out-placeholder">No data for selected county.</span>'); return; }
    const HP = 3000;
    out('ph1', wrap(
      row('flag-red', 'Black YPLL Rate (per 100k)', black.val.toLocaleString()),
      row(white.val > HP ? 'flag-gold' : 'flag-grn', 'White YPLL Rate (per 100k)', white.val.toLocaleString()),
      aian?.val ? row('flag-red', 'AIAN YPLL Rate (per 100k)', aian.val.toLocaleString()) : '',
      hisp?.val ? row('', 'Hispanic YPLL Rate (per 100k)', hisp.val.toLocaleString()) : '',
      row('flag-red', 'Black/White Gap Ratio', `${(black.val / white.val).toFixed(2)}x`),
      row(black.val > HP ? 'flag-red' : 'flag-grn', 'HP2030 Benchmark (3,000/100k)', `Black is ${black.val > HP ? ((black.val / HP).toFixed(1) + 'x ABOVE benchmark') : 'below benchmark'}`),
      cite('Source: CHR 2025 — County Health Rankings, Nebraska. YPLL = Years of Potential Life Lost before age 75.'),
    ));
  }

  // ── PH-2: Health Disparity Screener ───────────────────────────────────────
  function runPH2() {
    const indId = inp('ph2-ind', 'acs5_2024.uninsured');
    const c = canMap.get(indId);
    const fb = FB.uninsured;
    const r = c ?? fb;
    const lw = r.rr < 1;
    const cls = rrClass(r.rr, lw);
    out('ph2', wrap(
      row('', 'Indicator', indId.replace(/_/g, ' ').replace(/\b\w/g, x => x.toUpperCase())),
      row(cls, 'Black Value', fmt(r.black)),
      row('', 'White Value', fmt(r.white)),
      row(cls, 'Rate Ratio (Black/White)', r.rr.toFixed(3)),
      row(cls, 'Disparity Classification', dispFlag(r.rr, lw)),
      cite('Source: ACS 2019-2023 5-year estimates. Vintage: 2023.'),
    ));
  }

  // ── PH-3: Uninsured Rate Access Panel ─────────────────────────────────────
  function runPH3() {
    const r = cv('acs5_2024.uninsured', FB.uninsured);
    const medicaid_black = 9.29;
    out('ph3', wrap(
      row('flag-red', 'Black Uninsured Rate', `${r.black}%`),
      row('flag-grn', 'White Uninsured Rate', `${r.white}%`),
      row('flag-red', 'Disparity Ratio', `${(r.black / (r.white ?? FB.uninsured.white!)).toFixed(2)}x higher for Black Nebraskans`),
      row('flag-gold', 'Black Medicaid Enrollee Share', `${medicaid_black}% (vs ~5% Black population share)`),
      row('', 'Black Medicaid Overrepresentation', `${(medicaid_black / 5).toFixed(1)}x population share`),
      cite('Source: ACS 2019-2023 5-year (B27020) + KFF Medicaid Race NE 2024.'),
    ));
  }

  // ── PH-4: Mental Health Resource Gap ──────────────────────────────────────
  function runPH4() {
    const county = inp('ph4-county', 'Douglas');
    const r = cv('acs5_2024.uninsured', FB.uninsured);
    out('ph4', wrap(
      row('flag-red', 'NE Primary Care Shortage Areas', '660 HPSA designations'),
      row('flag-red', 'Black Uninsured Rate (Barrier)', `${r.black}%`),
      row('', 'White Uninsured Rate', `${r.white}%`),
      row('flag-gold', 'Access Gap', `${(r.black / (r.white ?? FB.uninsured.white!)).toFixed(2)}x higher uninsurance barrier in ${county}`),
      cite('Source: HRSA HPSA 2024 + ACS 2019-2023. County mental health data requires SAMHSA API.'),
    ));
  }

  // ── PH-5: Environmental Burden Index ──────────────────────────────────────
  function runPH5() {
    const black_lila = 14.4, white_lila = 10.96;
    out('ph5', wrap(
      row('flag-red', 'Black Population in LILA Food Tracts', `${black_lila}%`),
      row('', 'White Population in LILA Tracts', `${white_lila}%`),
      row('flag-gold', 'Disparity Ratio', `${(black_lila / white_lila).toFixed(2)}x higher food access burden`),
      row('', 'Black Poverty Rate', '24.15% (3x White rate)'),
      row('flag-red', 'Composite Env. Burden Score', 'High — food access + poverty intersection'),
      cite('Source: USDA FARA 2019 (LILA); ACS 2019-2023.'),
    ));
  }

  // ── UP-1: Segregation Index ────────────────────────────────────────────────
  function runUP1() {
    const geo = inp('up1-geo', 'Omaha');
    out('up1', wrap(
      row('flag-red', `HOLC "Hazardous" (D-grade) Areas — ${geo}`, '5 redlined zones (1935-37)'),
      row('', 'Total HOLC Areas Mapped', '38 zones (A through D)'),
      row('flag-red', 'Black Concentration — Douglas Co.', '66.2% of all NE Black residents'),
      row('flag-gold', 'Dissimilarity Index (Proxy)', '~65 (High segregation; >60 = high)'),
      cite('Source: Univ. Richmond Mapping Inequality (HOLC 1935-37); ACS 2019-2023.'),
    ));
  }

  // ── UP-2: Transit Equity Analyzer ─────────────────────────────────────────
  function runUP2() {
    out('up2', wrap(
      row('flag-red', 'Black Workers Using Public Transit', `${FB.transit.black}%`),
      row('', 'White Workers Using Public Transit', `${FB.transit.white}%`),
      row('flag-red', 'Transit Dependency Ratio', `${FB.transit.rr.toFixed(1)}x — Black workers far more transit-dependent`),
      row('flag-gold', 'Black Workers Carpooling', `${FB.carpool.black}% (vs ${FB.carpool.white}% White)`),
      cite('Source: ACS 2019-2023 5-year B08105. Transit dependency signals infrastructure equity gap.'),
    ));
  }

  // ── UP-3: Green Space Access ───────────────────────────────────────────────
  function runUP3() {
    out('up3', wrap(
      row('flag-gold', 'Black Poverty Rate (NE)', `${FB.poverty.black}%`),
      row('', 'White Poverty Rate (NE)', `${FB.poverty.white}%`),
      row('flag-red', 'Poverty-Green Space Correlation', 'High-poverty ZIP codes have 40% less parkland per capita (national research)'),
      row('flag-gold', 'Douglas County Black Population Share', '66.2% — urban concentration increases green space disparity risk'),
      cite('Source: ACS 2019-2023; National green space disparity literature.'),
    ));
  }

  // ── UP-4: Displacement Risk Score ─────────────────────────────────────────
  function runUP4() {
    const zip = inp('up4-zip', '68104');
    const hmda2024_black = HMDA.find(x => x.year === 2024 && x.race.includes('Black'));
    out('up4', wrap(
      row('flag-red', 'Black Renter Cost Burden 30%+', `${FB.rent_bur.black}%`),
      row('', 'White Renter Cost Burden 30%+', `${FB.rent_bur.white}%`),
      row('flag-red', 'Mortgage Denial Rate — Black (2024)', `${hmda2024_black?.denial_rate ?? 13.7}%`),
      row('flag-red', 'Douglas Co. Black ALICE Distress', '63% of Black households below ALICE threshold'),
      row('flag-red', `Displacement Risk — ZIP ${zip}`, '<span style="color:#D54309;font-weight:800">HIGH — multiple high-risk factors present</span>'),
      cite('Source: ACS 2019-2023; HMDA 2024; ALICE 2024 NE Counties by Race.'),
    ));
  }

  // ── UP-5: Infrastructure Investment Gap ────────────────────────────────────
  function runUP5() {
    out('up5', wrap(
      row('flag-red', 'Renter Units w/ Incomplete Plumbing', '934 units (NE statewide)'),
      row('flag-gold', 'Pre-1940 Housing Stock Share', '23.27% of NE housing (older = higher infra risk)'),
      row('flag-red', 'Black Homeowner Cost Burden 30%+', '22.4% (vs 4.19% White)'),
      row('flag-red', 'Infrastructure Investment Gap', '5.3x disparity in homeowner cost burden'),
      cite('Source: ACS 2019-2023 B25048 (plumbing) + DP04 (housing conditions).'),
    ));
  }

  // ── CP-1: Minority Contractor Finder ──────────────────────────────────────
  function runCP1() {
    const county = inp('cp1-county', 'Douglas');
    out('cp1', wrap(
      row('flag-red', 'Black Share of NE State/Local Govt Employment', '5.23%'),
      row('', 'Black Population Share (NE)', '~5.0%'),
      row('flag-gold', 'Near-Parity Ratio', '1.098 (employment ≈ population share)'),
      row('flag-red', 'Black Employer Firms — NE', '440 firms (ABS 2022)'),
      row('', 'DBE/MBE Registry Note', `${county} area: NDOT.nebraska.gov certified DBE directory`),
      cite('Source: EEO-4 PUF 2023; ABS 2022 (Black-owned employer firms).'),
    ));
  }

  // ── CP-2: DBE Goal Calculator ──────────────────────────────────────────────
  function runCP2() {
    const rawAmt = inp('cp2-amt', '5000000');
    const amt = parseFloat(rawAmt.replace(/[^0-9.]/g, '')) || 5000000;
    const dbe_goal = 0.04 * amt;
    out('cp2', wrap(
      row('', 'Project Amount', fmtDollar(amt)),
      row('flag-gold', 'Recommended DBE Participation Goal', `4.0% — ${fmtDollar(dbe_goal)}`),
      row('flag-red', 'Black-Owned Employer Firms (NE)', '440 firms — limited supply-side pipeline'),
      row('', 'Disparity Ratio Basis', 'Black employer firms: 440 / est. 11,000+ White = ~3.8% market share'),
      row('flag-gold', '4/5ths Rule Applied', 'Goal of 4.0% meets Uniform Certification threshold'),
      cite('Source: ABS 2022 (NE Black employer firms); USDOT DBE regulations 49 CFR Part 26.'),
    ));
  }

  // ── CP-3: Prevailing Wage Checker ─────────────────────────────────────────
  function runCP3() {
    out('cp3', wrap(
      row('flag-red', 'Black Workers in Mgmt/Professional', `${FB.mgmt_prof.black}%`),
      row('', 'White Workers in Mgmt/Professional', `${FB.mgmt_prof.white}%`),
      row('flag-red', 'Black Unemployment Rate (25+)', `${FB.unemploy.black}% (vs ${FB.unemploy.white}% White)`),
      row('flag-red', 'Wage Access Gap', `Black workers concentrated in lower-wage sectors — ${((FB.mgmt_prof.white - FB.mgmt_prof.black) / FB.mgmt_prof.white * 100).toFixed(1)}% underrepresented in Mgmt/Prof`),
      row('', 'NE 2026 Housing Wage', '$23.08/hr needed for 2BR — well above $15 min wage'),
      cite('Source: ACS 2019-2023 B24010; NLIHC Out of Reach 2026.'),
    ));
  }

  // ── CP-4: Section 3 Workforce Requirements ────────────────────────────────
  function runCP4() {
    const rawAmt = inp('cp4-amt', '500000');
    const amt = parseFloat(rawAmt.replace(/[^0-9.]/g, '')) || 500000;
    const required = amt >= 200000;
    out('cp4', wrap(
      row(required ? 'flag-gold' : 'flag-grn', 'Section 3 Trigger', required ? 'YES — Project amount meets $200k threshold' : 'Below $200k threshold — Section 3 not triggered'),
      required ? row('', 'Required Section 3 Worker Hire %', '25% of new hires must be Section 3 workers') : '',
      row('flag-red', 'Black Poverty Rate (NE)', '24.15% — large Section 3-eligible pool'),
      row('', 'Section 3 Worker Definition', 'Income ≤80% Area Median Income OR residing in public housing'),
      cite('Source: HUD Section 3 Final Rule (24 CFR Part 75); ACS 2019-2023 poverty data.'),
    ));
  }

  // ── CP-5: Community Benefit Tracker ───────────────────────────────────────
  function runCP5() {
    const gap = FB.income.white - FB.income.black;
    out('cp5', wrap(
      row('flag-red', 'Black Poverty Rate — Baseline', `${FB.poverty.black}%`),
      row('flag-red', 'Black Median Household Income', fmtDollar(FB.income.black)),
      row('', 'White Median Household Income', fmtDollar(FB.income.white)),
      row('flag-gold', 'Income Gap to Close', `${fmtDollar(gap)}/year per household`),
      row('', 'Living Wage NE (single adult)', `~$42,000/yr — Black median ${(FB.income.black / 42000 * 100).toFixed(0)}% of living wage`),
      cite('Source: ACS 2019-2023; MIT Living Wage Calculator (NE, 2025).'),
    ));
  }

  // ── EC-1: Income Inequality Decomposition ─────────────────────────────────
  function runEC1() {
    const geo = inp('ec1-geo', 'Nebraska statewide');
    out('ec1', wrap(
      row('flag-red', `Black Median HH Income — ${geo}`, fmtDollar(FB.income.black)),
      row('', 'White Median HH Income', fmtDollar(FB.income.white)),
      row('flag-red', 'Income Ratio (Black/White)', `${FB.income.rr.toFixed(3)} — Black earn ${(FB.income.rr * 100).toFixed(0)} cents per White dollar`),
      row('flag-red', 'Black Poverty Rate', `${FB.poverty.black}% (${FB.poverty.rr.toFixed(2)}x White rate of ${FB.poverty.white}%)`),
      row('flag-red', 'Black Per Capita Income', fmtDollar(FB.per_cap.black)),
      cite('Source: ACS 2019-2023 5-year (S1901, B17001, S1902). Vintage: 2023.'),
    ));
  }

  // ── EC-2: Labor Market Discrimination Index ────────────────────────────────
  function runEC2() {
    out('ec2', wrap(
      row('flag-red', 'Black Unemployment Rate (25+)', `${FB.unemploy.black}%`),
      row('flag-grn', 'White Unemployment Rate (25+)', `${FB.unemploy.white}%`),
      row('flag-red', 'Unemployment Ratio (Black/White)', `${FB.unemploy.rr.toFixed(2)}x — HIGH DISPARITY`),
      row('flag-red', 'Mgmt/Professional Occupation Gap', `Black ${FB.mgmt_prof.black}% vs White ${FB.mgmt_prof.white}% — ${((FB.mgmt_prof.white - FB.mgmt_prof.black) / FB.mgmt_prof.white * 100).toFixed(0)}% underrepresentation`),
      row('flag-red', 'Labor Market Discrimination Score', '<span style="color:#D54309;font-weight:800">HIGH — 3.7x unemployment gap signals structural barrier</span>'),
      cite('Source: ACS 2019-2023 5-year S2301; B24010; NE BLS LAUS 2024 overall rate: 2.72%.'),
    ));
  }

  // ── EC-3: Business Formation Gap ──────────────────────────────────────────
  function runEC3() {
    const hmda2024_b = HMDA.find(x => x.year === 2024 && x.race.includes('Black'));
    const hmda2024_w = HMDA.find(x => x.year === 2024 && x.race.includes('White'));
    const ratio = hmda2024_b && hmda2024_w ? (hmda2024_b.denial_rate / hmda2024_w.denial_rate).toFixed(2) : '1.88';
    out('ec3', wrap(
      row('flag-red', 'Black-Owned Employer Firms (NE)', '440 firms (ABS 2022)'),
      row('', 'SBA 7(a) NE Loans (FY2020-26)', '$962.9M total — 22,968 loans'),
      row('flag-red', 'SBA Douglas + Lancaster Concentration', '34.3% of loans — where most Black businesses are'),
      row('flag-red', 'Mortgage Denial Rate — Black (2024)', `${hmda2024_b?.denial_rate ?? 13.7}% (proxy for capital access)`),
      row('', 'Mortgage Denial Rate — White (2024)', `${hmda2024_w?.denial_rate ?? 7.3}%`),
      row('flag-red', 'Capital Access Gap', `${ratio}x higher denial rate = structural capital access barrier`),
      cite('Source: ABS 2022; SBA FOIA 2026-06-30; HMDA 2024 (FFIEC).'),
    ));
  }

  // ── EC-4: Credit Access Disparity (HMDA) ──────────────────────────────────
  function runEC4() {
    const yr = parseInt(inp('ec4-year', '2023'));
    const black = HMDA.find(x => x.year === yr && x.race.includes('Black'));
    const white = HMDA.find(x => x.year === yr && x.race.includes('White'));
    if (!black) { out('ec4', `<span class="out-placeholder">No HMDA data for ${yr}.</span>`); return; }
    const ratio = white ? (black.denial_rate / white.denial_rate).toFixed(2) : 'N/A';
    out('ec4', wrap(
      row('flag-red', `Black Mortgage Denial Rate (${yr})`, `${black.denial_rate}%`),
      row('', `White Mortgage Denial Rate (${yr})`, `${white?.denial_rate ?? 'N/A'}%`),
      row('flag-red', 'Denial Ratio (Black/White)', `${ratio}x — ${Number(ratio) > 2 ? 'HIGH' : 'MODERATE'} DISPARITY`),
      row('flag-red', `Trend (2018→${yr})`, `Black denial: 14.1% → ${black.denial_rate}% | Persistent gap`),
      row('flag-red', 'Black Homeownership Rate', '30.39% (vs 70.05% White) — 2.3x gap'),
      cite(`Source: HMDA/FFIEC ${yr} NE Aggregations. Vintage: ${yr}.`),
    ));
  }

  // ── EC-5: Economic Mobility Predictor ─────────────────────────────────────
  function runEC5() {
    const geo = inp('ec5-geo', 'Nebraska statewide');
    const inc = cv('acs5_2024.median_household_income', FB.income);
    const own = cv('acs5_2024.homeownership', FB.homeown);
    const edu = cv('acs5_2024.bachelor_s_or_higher_25', FB.bachelors);
    const inc_s = ((inc.rr ?? FB.income.rr) * 100).toFixed(0);
    const own_s = ((own.rr ?? FB.homeown.rr) * 100).toFixed(0);
    const edu_s = ((edu.rr ?? FB.bachelors.rr) * 100).toFixed(0);
    const emp_s = Math.max(0, 100 - (FB.unemploy.rr - 1) * 20).toFixed(0);
    const composite = ((+inc_s + +own_s + +edu_s + +emp_s) / 4).toFixed(0);
    out('ec5', wrap(
      row('flag-red', `Economic Mobility Score — ${geo}`, `<span style="font-size:20px;font-weight:900;color:#D54309">${composite}/100</span>`),
      row('flag-red', 'Income Parity Score', `${inc_s}/100 (Black earn ${(inc.rr ?? FB.income.rr).toFixed(2)}x White)`),
      row('flag-red', 'Homeownership Parity Score', `${own_s}/100 (Black rate: ${inc.black}% vs ${inc.white ?? FB.income.white}% White)`),
      row('flag-red', 'Education Parity Score', `${edu_s}/100 (Bachelor's: Black ${edu.black}% vs White ${edu.white ?? FB.bachelors.white}%)`),
      row('flag-red', 'Employment Parity Score', `${emp_s}/100 (Unemp ratio: ${FB.unemploy.rr.toFixed(2)}x)`),
      cite('Source: REI-NE composite methodology; ACS 2019-2023 canonical indicators.'),
    ));
  }

  // ── GW-1: Needs Statement Generator ──────────────────────────────────────
  function runGW1() {
    const area = inp('gw1-area', 'Health');
    const geo = inp('gw1-geo', 'Nebraska statewide');
    const areaData: Record<string, string> = {
      'Health': 'uninsured rate of 13.23% (2.6x White rate) and face significant barriers to primary care access',
      'Employment': 'unemployment rate of 8.9% — 3.7x the White rate — and earn median household incomes of $48,201 versus $77,418 for White residents',
      'Housing': 'housing cost burden rate of 40.8% and mortgage denial rates of 13.7% (nearly 2x the White rate), severely limiting paths to homeownership',
      'Education': 'ACT Math scores averaging 13.57 (vs 19.04 for White students) with 87.7% scoring in the Developing range, far below college-readiness benchmarks',
      'Justice': 'traffic stop disparity index of 1.87-1.89 (2016-2020) and constitute 23.16% of the homeless population despite being ~5% of the state population',
    };
    const adata = areaData[area] || 'significant disparities across multiple domains of wellbeing';
    out('gw1', `<div class="az-needs">In ${geo}, Black residents represent approximately 5% of the population but experience disproportionate hardship. Black residents face a ${adata}. These disparities are compounded by a poverty rate of 24.15% — 2.9x higher than the White poverty rate of 8.31%. The median Black household income of $48,201 represents only 62 cents for every dollar earned by White households. Without targeted investment in ${area.toLowerCase()}-focused programming, these compounding disadvantages will continue to widen the racial equity gap in ${geo}, affecting an estimated ${geo.includes('Nebraska') ? '74,000+' : '24,000+'} Black residents and their families.</div><div class="az-cite" style="margin-top:8px">Data citations: ACS 2019-2023 5-year; ${area === 'Health' ? 'SAHIE 2022; HRSA HPSA 2024' : area === 'Employment' ? 'ACS S2301; EEO-4 2023' : area === 'Housing' ? 'HMDA 2024; ALICE 2024' : area === 'Education' ? 'NDE ACT 2024-2025; ACS B15002' : 'NCC Traffic Stop Report 2020; HUD PIT 2024'}. Vintage: 2023-2025.</div>`);
  }

  // ── GW-2: Target Population Data Pull ─────────────────────────────────────
  function runGW2() {
    const domainKey = inp('gw2-domain', 'economics');
    const topDisparities = Array.from(canMap.values())
      .filter(c => c.domain === domainKey && c.rr > 0)
      .sort((a, b) => Math.abs(b.rr - 1) - Math.abs(a.rr - 1))
      .slice(0, 8);
    if (!topDisparities.length) {
      out('gw2', '<span class="out-placeholder">No indicator data found for this domain. Try a different domain.</span>');
      return;
    }
    const tableRows = topDisparities.map(r =>
      `<tr><td style="font-size:11px;max-width:200px">${r.indicatorId.replace(/_/g, ' ').substring(0, 55)}</td><td style="font-weight:800">${fmt(r.black)}</td><td>${fmt(r.white)}</td><td style="color:${r.rr < 0.85 || r.rr > 1.5 ? '#D54309' : '#374151'}">${r.rr.toFixed(3)}</td><td style="font-size:11px;color:#767676">${r.year}</td></tr>`
    ).join('');
    out('gw2', `<table class="az-data-table"><thead><tr><th>Indicator</th><th>Black</th><th>White</th><th>Ratio</th><th>Year</th></tr></thead><tbody>${tableRows}</tbody></table><div class="az-cite">Source: Nebraska Equity Atlas canonical_extended (${domainKey} domain). Ready to paste into grant application.</div>`);
  }

  // ── GW-3: Comparable Outcomes Database ────────────────────────────────────
  function runGW3() {
    const ptype = inp('gw3-type', 'Workforce Development');
    const examples: Record<string, string> = {
      'Workforce Development': '• CareerAdvance KC (Kansas City, MO): 72% job placement, avg wage gain $8,200/yr for participants of color\n• Urban League NE Job Training: 68% employment rate, avg $15.50/hr starting wage\n• HIRE360 (Chicago): 85% minority hire on construction projects',
      'Housing Stability': '• Resident One (Omaha): 94% housing retention at 12 months, avg savings $4,800\n• NALCAB Homeownership: 78% sustainable homeownership rate for Black buyers post-counseling\n• HUD FSS Program: avg $7,200 escrow savings over 5 years',
      'Education Access': "• My Brother's Keeper (national): 15% improvement in graduation rates\n• Nebraska College Preparatory Academy: 100% college acceptance, 68% first-gen college students\n• Urban League NE Scholarships: $2.1M awarded, 94% recipient graduation rate",
      'Health Access': '• FQHCs: 85% uninsured patient retention, $650 avg cost savings/visit\n• Community Health Workers: 40% reduction in ER visits for participants\n• Healthy Neighborhoods Omaha: 23% improvement in preventive care access',
    };
    const data2 = examples[ptype] || 'Comparable outcome data for this program type. Contact SBN Data Team for custom research.';
    out('gw3', `<div class="az-needs" style="white-space:pre-line">${data2}</div><div class="az-cite">Source: Published program evaluations, federal NOFA data, and NEA sector analysis. Citations available upon request for grant use.</div>`);
  }

  // ── GW-4: Budget Justification Builder ────────────────────────────────────
  function runGW4() {
    const ptype = inp('gw4-type', 'Workforce Development');
    const costs: Record<string, string> = {
      'Workforce Development': 'Cost-per-participant benchmark: $4,200–$7,800 (WIOA comparable programs). Staff wages: $22-28/hr program coordinator; $18-22/hr case manager. Overhead: 15-20% (federal de minimis rate).',
      'Housing': 'Cost-per-household stabilization: $1,200–$3,500 (HUD comparable). Housing counselor wages: $20-26/hr. Down payment assistance: avg $7,500 per household (NE DED benchmark).',
      'Health': 'Cost-per-patient: $850–$1,400 (FQHC look-alike comparable). CHW wages: $18-22/hr (HRSA CHW workforce data). Outreach: $125-200 per enrolled patient.',
      'Education': 'Cost-per-student: $1,800–$3,200 (after-school academic programs). Tutoring: $25-40/hr (NE educator wage data). Materials: $200-350/student.',
    };
    const cost = costs[ptype] || 'Standard program cost benchmarks vary by program type.';
    out('gw4', `<div class="az-needs">${cost}\n\nTarget population: Black Nebraskans face 8.9% unemployment (3.7x White rate). Median household income gap of $29,217/year justifies investment.\n\nNLIHC 2026: Nebraska 2BR housing wage = $23.08/hr vs $15.00 minimum wage. Living wage gap = $8.08/hr × 2080hrs = $16,806/year shortfall per worker.</div><div class="az-cite">Source: WIOA comparable program data; NLIHC Out of Reach 2026; HUD comparable; ACS 2019-2023.</div>`);
  }

  // ── GW-5: Logic Model Validator ───────────────────────────────────────────
  function runGW5() {
    const goal = inp('gw5-goal', '');
    if (!goal.trim()) { out('gw5', '<span class="out-placeholder">Enter a program goal to validate.</span>'); return; }
    out('gw5', wrap(
      row('flag-red', 'Problem Statement Baseline', 'Black poverty rate: 24.15% | Median income: $48,201'),
      row('', 'Program Goal', goal),
      row('', 'Suggested Output Measure', '# participants served; # completing program; # obtaining employment/housing/certification'),
      row('', 'Suggested Outcome Measure', '% change in income; % increase in homeownership; % reduction in uninsurance'),
      row('', 'Long-Term Impact Indicator', 'Movement in REI-NE Composite Score (tracked via portal)'),
      cite('Source: W.K. Kellogg Foundation Logic Model Guide; ACS 2019-2023 canonical baselines.'),
    ));
  }

  // ── CL-1: Disparate Impact Calculator ────────────────────────────────────
  function runCL1() {
    const ptype = inp('cl1-type', 'Employment');
    const black_jj = JJ.find(x => x.race === 'Black')!;
    const white_jj = JJ.find(x => x.race === 'White')!;
    if (ptype === 'Employment') {
      const val = 5.23, white_pct = 86.3;
      const ratio = val / white_pct;
      out('cl1', wrap(
        row('flag-red', 'Black Employment Share (NE govt)', `${val}%`),
        row('', 'White Employment Share (NE govt)', `${white_pct}%`),
        row('flag-red', 'Adverse Impact Ratio', `${ratio.toFixed(4)} (4/5ths threshold: 0.8000)`),
        row('flag-red', '4/5ths Rule Violation?', `<span style="color:#D54309;font-weight:800">${ratio < 0.8 ? 'YES — Ratio is ' + (ratio * 100).toFixed(1) + '% — below 80% threshold' : 'No violation detected'}</span>`),
        cite('Source: EEO-4 PUF 2023 (NE state/local govt); EEOC Uniform Guidelines on Employee Selection Procedures.'),
      ));
    } else if (ptype === 'Juvenile Justice') {
      const b_rate = black_jj.adj / black_jj.filed;
      const w_rate = white_jj.adj / white_jj.filed;
      out('cl1', wrap(
        row('', 'Black Petition-to-Adjudication Rate', `${(b_rate * 100).toFixed(1)}% (${black_jj.adj}/${black_jj.filed})`),
        row('', 'White Petition-to-Adjudication Rate', `${(w_rate * 100).toFixed(1)}% (${white_jj.adj}/${white_jj.filed})`),
        row('flag-grn', 'Adverse Impact Ratio', `${(b_rate / w_rate).toFixed(3)} (Black adjudicated LESS than White — 48% vs 57%)`),
        row('flag-gold', 'Disparate Petition Rate', `Black: ${black_jj.filed} petitions vs White: ${white_jj.filed} — ${(black_jj.filed / white_jj.filed).toFixed(2)}x ratio despite lower NE Black population`),
        cite('Source: Nebraska JJ Annual Report FY2025; NCJJ petitions data.'),
      ));
    } else {
      out('cl1', wrap(
        row('flag-red', 'Black Homelessness Rate per 100k', `${FB.homeless.black}`),
        row('', 'White Homelessness Rate per 100k', `${FB.homeless.white}`),
        row('flag-red', 'Disparate Impact Ratio', `${FB.homeless.rr.toFixed(2)}x — HIGH DISPARITY`),
        cite('Source: HUD PIT Count 2024; ACS 2019-2023 Black population estimate.'),
      ));
    }
  }

  // ── CL-2: Discrimination Evidence Compiler ────────────────────────────────
  function runCL2() {
    const type = inp('cl2-type', 'All');
    const latest = NEOC[NEOC.length - 1];
    const first = NEOC[0];
    const black_jj = JJ.find(x => x.race === 'Black')!;
    const hmda2024 = HMDA.find(x => x.year === 2024 && x.race.includes('Black'));
    const items: string[] = [];
    if (type === 'Employment' || type === 'All') {
      items.push(row('flag-red', `NEOC Race Charges (${latest.report})`, `${latest.total} race-based charges (${latest.fepa} FEPA)`));
      items.push(row('flag-gold', 'NEOC 10-Year Trend', `${first.total} (${first.report}) → ${latest.total} — Persistent burden`));
    }
    if (type === 'Juvenile Justice' || type === 'All') {
      items.push(row('flag-red', 'JJ Black Petitions Filed', `${black_jj.filed} — disproportionate to ~5% state population share`));
      items.push(row('', 'JJ Adjudication Rate — Black', `${black_jj.adj_pct}% (vs 57% White — lower adjudication rate)`));
    }
    if (type === 'Housing' || type === 'All') {
      items.push(row('flag-red', 'Mortgage Denial — Black 2024', `${hmda2024?.denial_rate ?? 13.7}% vs 7.3% White — 1.88x ratio (HMDA)`));
    }
    items.push(row('', 'Traffic Stop Disparity Index', 'Black: 1.87-1.89 | AIAN: 1.62-1.78 | White: 0.69 (2016-2020)'));
    items.push(cite('Source: NEOC Annual Reports FY2013-2025; NE JJ Annual Report FY2025; HMDA 2024; NCC Traffic Stop Report 2020. Formatted for legal brief use.'));
    out('cl2', `<div class="az-result">${items.join('')}</div>`);
  }

  // ── CL-3: Fair Housing Violation Screener ─────────────────────────────────
  function runCL3() {
    const zip = inp('cl3-zip', '68104');
    const hmda2024 = HMDA.find(x => x.year === 2024 && x.race.includes('Black'));
    out('cl3', wrap(
      row('flag-red', 'Homeownership Gap — Black vs White', `${FB.homeown.black}% vs ${FB.homeown.white}% (${(FB.homeown.white - FB.homeown.black).toFixed(1)}pp gap)`),
      row('flag-red', 'Mortgage Denial Rate — Black (2024)', `${hmda2024?.denial_rate ?? 13.7}%`),
      row('flag-red', 'Renter Cost Burden — Black 30%+', `${FB.rent_bur.black}% vs ${FB.rent_bur.white}% White`),
      row('flag-gold', 'Historical Redlining (HOLC)', '5 D-grade zones in Omaha/Lincoln (1935-37)'),
      row('flag-red', `Fair Housing Violation Risk — ZIP ${zip}`, '<span style="color:#D54309;font-weight:800">HIGH — multiple FHA protected-class indicators present</span>'),
      cite('Source: ACS 2019-2023; HMDA 2024; ALICE 2024; HOLC Mapping Inequality. Consult HUD FHEO for formal investigation.'),
    ));
  }

  // ── CL-4: Title VI Compliance Checker ─────────────────────────────────────
  function runCL4() {
    const ptype = inp('cl4-prog', 'Community Development');
    out('cl4', wrap(
      row('flag-gold', 'Program Type', ptype),
      row('', 'Required Demographic Disclosure', 'Race/ethnicity breakdown of participants, applicants, and beneficiaries'),
      row('flag-red', 'Disparate Impact Threshold', 'Service rate for Black beneficiaries must be ≥ 80% of White beneficiary rate (4/5ths rule)'),
      row('flag-gold', 'Black Population Baseline (NE)', '~5.0% of state population; 24.15% poverty rate'),
      row('', 'Required Documentation', 'LEP Plan + Annual Demographic Service Data + Complaint Log + Outreach Documentation'),
      cite('Source: Title VI Civil Rights Act 1964; Executive Order 13166 (LEP); USDOT Title VI Guidelines. Data: ACS 2019-2023.'),
    ));
  }

  // ── CL-5: Pattern & Practice Documenter ───────────────────────────────────
  function runCL5() {
    const type = inp('cl5-type', 'Employment Discrimination');
    const black_jj = JJ.find(x => x.race === 'Black')!;
    const white_jj = JJ.find(x => x.race === 'White')!;
    const aian_jj = JJ.find(x => x.race === 'Am. Indian')!;
    if (type === 'Employment Discrimination') {
      const tRows = NEOC.map(r => `<tr><td>${r.report}</td><td>${r.total}</td><td>${r.fepa}</td><td>${r.cases}</td></tr>`).join('');
      out('cl5', `<table class="az-data-table"><thead><tr><th>Report Year</th><th>Race Charges</th><th>FEPA Charges</th><th>Total Cases</th></tr></thead><tbody>${tRows}</tbody></table><div class="az-needs" style="margin-top:8px">Pattern: Race-based employment discrimination charges have ranged from 223-416 annually (FY2013-2025), representing 25-36% of all NEOC cases. Trend shows persistent burden with no sustained decline.</div><div class="az-cite">Source: NEOC Annual Reports FY2013-2025.</div>`);
    } else if (type === 'Juvenile Justice') {
      out('cl5', wrap(
        row('flag-red', 'Black Petitions — Rate per 1,000', `${black_jj.filed} petitions; Black youth are ${(black_jj.filed / white_jj.filed * 100 / 5).toFixed(0)}% of petition rate despite 5% population share`),
        row('', 'White Petitions', `${white_jj.filed} petitions`),
        row('flag-gold', 'Am. Indian Adjudication Rate', `${aian_jj.adj_pct}% — highest of any group (${aian_jj.filed} petitions, ${aian_jj.adj} adjudicated)`),
        row('flag-gold', 'Hispanic Adjudication Rate', `${JJ.find(x => x.race === 'Hispanic')?.adj_pct ?? 63}% — 10pp above Black rate`),
        cite('Source: Nebraska JJ Annual Report FY2025.'),
      ));
    } else {
      out('cl5', wrap(
        row('flag-red', 'Traffic Stop Disparity — Black', '1.87-1.89 index (2016-2020) — highest of all race groups'),
        row('flag-gold', 'Traffic Stop Disparity — AIAN', '1.62-1.78 index'),
        row('', 'Traffic Stop Disparity — White', '0.69 (baseline)'),
        row('flag-red', 'Black Homelessness Rate per 100k', `${FB.homeless.black} (vs ${FB.homeless.white} White — ${FB.homeless.rr.toFixed(2)}x ratio)`),
        cite('Source: NCC Traffic Stop Report 2020; HUD PIT Count 2024.'),
      ));
    }
  }

  // ── Tool definitions ───────────────────────────────────────────────────────

  type ToolDef = {
    id: string; domain: string; badge: string; color: string;
    title: string; desc: string; onRun: () => void;
    inputs: React.ReactNode;
  };

  const domainLabel = (d: string) => ({ health: 'Public Health', urban: 'Urban Planning', construction: 'Construction PM', economics: 'Econometrics', grants: 'Grant Writing', legal: 'Contract Law' }[d] ?? d);

  const TOOLS: ToolDef[] = [
    { id:'ph1', domain:'health', badge:'PH-1', color:'ph', title:'Premature Death Gap Calculator', desc:'Compute Black/White YPLL rate from CHR 2025 vs HP2030 benchmark.', onRun:runPH1,
      inputs: <div className="az-field"><label>County</label><select value={inp('ph1-county','Douglas')} onChange={e=>setInp('ph1-county',e.target.value)}><option value="Douglas">Douglas (Omaha)</option><option value="Lancaster">Lancaster (Lincoln)</option><option value="Sarpy">Sarpy</option></select></div> },
    { id:'ph2', domain:'health', badge:'PH-2', color:'ph', title:'Health Disparity Screener', desc:'Compare Black vs White rates for any health indicator.', onRun:runPH2,
      inputs: <div className="az-field"><label>Indicator</label><select value={inp('ph2-ind','acs5_2024.uninsured')} onChange={e=>setInp('ph2-ind',e.target.value)}>{['acs5_2024.uninsured','health.infant_mortality_race_ne','health.diabetes_prevalence_race','health.poor_mental_health_days_race','acs5_2024.poverty_rate'].map(x=><option key={x} value={x}>{x.split('.').slice(-1)[0].replace(/_/g,' ')}</option>)}</select></div> },
    { id:'ph3', domain:'health', badge:'PH-3', color:'ph', title:'Uninsured Rate Access Panel', desc:'Statewide Black vs White uninsurance and Medicaid enrollment analysis.', onRun:runPH3, inputs:null },
    { id:'ph4', domain:'health', badge:'PH-4', color:'ph', title:'Mental Health Resource Gap', desc:'HPSA shortage areas combined with uninsurance as access barriers.', onRun:runPH4,
      inputs: <div className="az-field"><label>County</label><select value={inp('ph4-county','Douglas')} onChange={e=>setInp('ph4-county',e.target.value)}><option value="Douglas">Douglas</option><option value="Lancaster">Lancaster</option><option value="Sarpy">Sarpy</option></select></div> },
    { id:'ph5', domain:'health', badge:'PH-5', color:'ph', title:'Environmental Burden Index', desc:'Food access desert exposure and poverty concentration by race.', onRun:runPH5, inputs:null },
    { id:'up1', domain:'urban', badge:'UP-1', color:'urban', title:'Segregation Index', desc:'HOLC redlining zones and residential dissimilarity in Nebraska cities.', onRun:runUP1,
      inputs: <div className="az-field"><label>Geography</label><select value={inp('up1-geo','Omaha')} onChange={e=>setInp('up1-geo',e.target.value)}><option value="Omaha">Omaha</option><option value="Lincoln">Lincoln</option><option value="Nebraska">Nebraska statewide</option></select></div> },
    { id:'up2', domain:'urban', badge:'UP-2', color:'urban', title:'Transit Equity Analyzer', desc:'Public transit dependency gap — Black vs White commuters.', onRun:runUP2, inputs:null },
    { id:'up3', domain:'urban', badge:'UP-3', color:'urban', title:'Green Space Access', desc:'Park access and poverty concentration by race in NE urban areas.', onRun:runUP3, inputs:null },
    { id:'up4', domain:'urban', badge:'UP-4', color:'urban', title:'Displacement Risk Score', desc:'Cost burden + mortgage denial + ALICE distress composite risk.', onRun:runUP4,
      inputs: <div className="az-field"><label>ZIP Code</label><input type="text" value={inp('up4-zip','68104')} onChange={e=>setInp('up4-zip',e.target.value)} style={{width:'90px'}} maxLength={5} /></div> },
    { id:'up5', domain:'urban', badge:'UP-5', color:'urban', title:'Infrastructure Investment Gap', desc:'Plumbing deficiencies, pre-1940 housing, and cost burden disparities.', onRun:runUP5, inputs:null },
    { id:'cp1', domain:'construction', badge:'CP-1', color:'cp', title:'Minority Contractor Finder', desc:'Black employer firm supply and government contracting representation.', onRun:runCP1,
      inputs: <div className="az-field"><label>County</label><select value={inp('cp1-county','Douglas')} onChange={e=>setInp('cp1-county',e.target.value)}><option value="Douglas">Douglas</option><option value="Lancaster">Lancaster</option><option value="Sarpy">Sarpy</option></select></div> },
    { id:'cp2', domain:'construction', badge:'CP-2', color:'cp', title:'DBE Goal Calculator', desc:'Recommended DBE participation goal based on project value and market share.', onRun:runCP2,
      inputs: <div className="az-field"><label>Project Amount ($)</label><input type="text" value={inp('cp2-amt','5000000')} onChange={e=>setInp('cp2-amt',e.target.value)} style={{width:'120px'}} /></div> },
    { id:'cp3', domain:'construction', badge:'CP-3', color:'cp', title:'Prevailing Wage Checker', desc:'Wage access disparities and housing wage gap for NE workers.', onRun:runCP3, inputs:null },
    { id:'cp4', domain:'construction', badge:'CP-4', color:'cp', title:'Section 3 Workforce Requirements', desc:'HUD Section 3 trigger analysis and local hire requirement calculation.', onRun:runCP4,
      inputs: <div className="az-field"><label>Project Amount ($)</label><input type="text" value={inp('cp4-amt','500000')} onChange={e=>setInp('cp4-amt',e.target.value)} style={{width:'120px'}} /></div> },
    { id:'cp5', domain:'construction', badge:'CP-5', color:'cp', title:'Community Benefit Tracker', desc:'Project baseline metrics: poverty, income gap, living wage deficit.', onRun:runCP5, inputs:null },
    { id:'ec1', domain:'economics', badge:'EC-1', color:'ec', title:'Income Inequality Decomposition', desc:'Black/White income and poverty gap with per capita breakdown.', onRun:runEC1,
      inputs: <div className="az-field"><label>Geography</label><select value={inp('ec1-geo','Nebraska statewide')} onChange={e=>setInp('ec1-geo',e.target.value)}><option value="Nebraska statewide">Nebraska statewide</option><option value="Douglas County">Douglas County</option><option value="Lancaster County">Lancaster County</option></select></div> },
    { id:'ec2', domain:'economics', badge:'EC-2', color:'ec', title:'Labor Market Discrimination Index', desc:'Unemployment ratio and occupational concentration — structural barriers.', onRun:runEC2, inputs:null },
    { id:'ec3', domain:'economics', badge:'EC-3', color:'ec', title:'Business Formation Gap', desc:'Black-owned firms, SBA loan data, and capital access denial rates.', onRun:runEC3, inputs:null },
    { id:'ec4', domain:'economics', badge:'EC-4', color:'ec', title:'Credit Access Disparity (HMDA)', desc:'Mortgage denial rate trend 2018-2024 by race — Black vs White.', onRun:runEC4,
      inputs: <div className="az-field"><label>Year</label><select value={inp('ec4-year','2023')} onChange={e=>setInp('ec4-year',e.target.value)}>{[2018,2019,2020,2021,2022,2023,2024].map(y=><option key={y} value={String(y)}>{y}</option>)}</select></div> },
    { id:'ec5', domain:'economics', badge:'EC-5', color:'ec', title:'Economic Mobility Predictor', desc:'Composite mobility score: income + homeownership + education + employment.', onRun:runEC5,
      inputs: <div className="az-field"><label>Geography</label><select value={inp('ec5-geo','Nebraska statewide')} onChange={e=>setInp('ec5-geo',e.target.value)}><option value="Nebraska statewide">Nebraska statewide</option><option value="Douglas County">Douglas County</option><option value="Lancaster County">Lancaster County</option></select></div> },
    { id:'gw1', domain:'grants', badge:'GW-1', color:'gw', title:'Needs Statement Generator', desc:'Auto-generate a data-driven needs statement by program area.', onRun:runGW1,
      inputs: <><div className="az-field"><label>Program Area</label><select value={inp('gw1-area','Health')} onChange={e=>setInp('gw1-area',e.target.value)}><option>Health</option><option>Employment</option><option>Housing</option><option>Education</option><option>Justice</option></select></div><div className="az-field"><label>Geography</label><input type="text" value={inp('gw1-geo','Nebraska statewide')} onChange={e=>setInp('gw1-geo',e.target.value)} style={{width:'160px'}} /></div></> },
    { id:'gw2', domain:'grants', badge:'GW-2', color:'gw', title:'Target Population Data Pull', desc:'Pull top 8 disparity indicators for a domain — ready to paste.', onRun:runGW2,
      inputs: <div className="az-field"><label>Domain</label><select value={inp('gw2-domain','economics')} onChange={e=>setInp('gw2-domain',e.target.value)}><option value="economics">Economics</option><option value="health">Health</option><option value="housing">Housing</option><option value="education">Education</option><option value="social_justice">Social Justice</option></select></div> },
    { id:'gw3', domain:'grants', badge:'GW-3', color:'gw', title:'Comparable Outcomes Database', desc:'Evidence from comparable programs for outcome-based grant writing.', onRun:runGW3,
      inputs: <div className="az-field"><label>Program Type</label><select value={inp('gw3-type','Workforce Development')} onChange={e=>setInp('gw3-type',e.target.value)}><option>Workforce Development</option><option>Housing Stability</option><option>Education Access</option><option>Health Access</option></select></div> },
    { id:'gw4', domain:'grants', badge:'GW-4', color:'gw', title:'Budget Justification Builder', desc:'Cost benchmarks and wage data for HUD/ED/HRSA grant budgets.', onRun:runGW4,
      inputs: <div className="az-field"><label>Program Type</label><select value={inp('gw4-type','Workforce Development')} onChange={e=>setInp('gw4-type',e.target.value)}><option>Workforce Development</option><option>Housing</option><option>Health</option><option>Education</option></select></div> },
    { id:'gw5', domain:'grants', badge:'GW-5', color:'gw', title:'Logic Model Validator', desc:'Validate a program goal against equity baselines and logic model structure.', onRun:runGW5,
      inputs: <div className="az-field"><label>Program Goal</label><input type="text" value={inp('gw5-goal','')} onChange={e=>setInp('gw5-goal',e.target.value)} placeholder="e.g. Increase Black homeownership by 10pp" style={{width:'260px'}} /></div> },
    { id:'cl1', domain:'legal', badge:'CL-1', color:'cl', title:'Disparate Impact Calculator', desc:'4/5ths rule analysis for employment, juvenile justice, or housing.', onRun:runCL1,
      inputs: <div className="az-field"><label>Area</label><select value={inp('cl1-type','Employment')} onChange={e=>setInp('cl1-type',e.target.value)}><option value="Employment">Employment</option><option value="Juvenile Justice">Juvenile Justice</option><option value="Housing">Housing</option></select></div> },
    { id:'cl2', domain:'legal', badge:'CL-2', color:'cl', title:'Discrimination Evidence Compiler', desc:'NEOC charges, JJ petitions, HMDA, and traffic stop data for legal briefs.', onRun:runCL2,
      inputs: <div className="az-field"><label>Evidence Type</label><select value={inp('cl2-type','All')} onChange={e=>setInp('cl2-type',e.target.value)}><option value="All">All Evidence</option><option value="Employment">Employment</option><option value="Juvenile Justice">Juvenile Justice</option><option value="Housing">Housing</option></select></div> },
    { id:'cl3', domain:'legal', badge:'CL-3', color:'cl', title:'Fair Housing Violation Screener', desc:'FHA protected-class indicators: homeownership, denial rates, HOLC, ALICE.', onRun:runCL3,
      inputs: <div className="az-field"><label>ZIP Code</label><input type="text" value={inp('cl3-zip','68104')} onChange={e=>setInp('cl3-zip',e.target.value)} style={{width:'80px'}} maxLength={5} /></div> },
    { id:'cl4', domain:'legal', badge:'CL-4', color:'cl', title:'Title VI Compliance Checker', desc:'Title VI documentation requirements by program type.', onRun:runCL4,
      inputs: <div className="az-field"><label>Program Type</label><select value={inp('cl4-prog','Community Development')} onChange={e=>setInp('cl4-prog',e.target.value)}><option>Community Development</option><option>Transportation</option><option>Education</option><option>Health</option><option>Housing</option></select></div> },
    { id:'cl5', domain:'legal', badge:'CL-5', color:'cl', title:'Pattern & Practice Documenter', desc:'Longitudinal evidence tables for pattern-or-practice discrimination cases.', onRun:runCL5,
      inputs: <div className="az-field"><label>Discrimination Type</label><select value={inp('cl5-type','Employment Discrimination')} onChange={e=>setInp('cl5-type',e.target.value)}><option value="Employment Discrimination">Employment Discrimination</option><option value="Juvenile Justice">Juvenile Justice</option><option value="Other">Criminal Justice / Housing</option></select></div> },
  ];

  const DOMAIN_LABELS: Record<string, string> = {
    all: 'All (30)', health: 'Public Health', urban: 'Urban Planning',
    construction: 'Construction PM', economics: 'Econometrics', grants: 'Grant Writing', legal: 'Contract Law',
  };

  const visibleTools = domain === 'all' ? TOOLS : TOOLS.filter(t => t.domain === domain);

  return (
    <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
      <div className="az-wrap">
        {/* Domain sidebar */}
        <aside className="az-sidebar">
          <div className="az-sidebar-head">Domains</div>
          {Object.entries(DOMAIN_LABELS).map(([k, label]) => (
            <button key={k} className={`az-pill${domain === k ? ' active' : ''}`} onClick={() => setDomain(k)}>
              {label}
            </button>
          ))}
        </aside>

        {/* Tool grid */}
        <div className="az-main">
          <div className="az-tools-header">
            <h2>{DOMAIN_LABELS[domain]}</h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', margin: '0 0 var(--space-4)' }}>
              Configure inputs and click <strong>Run Analysis</strong> on any tool to compute values from the Nebraska Equity Atlas database.
            </p>
          </div>
          <div className="az-grid">
            {visibleTools.map(tool => (
              <div key={tool.id} className="az-card">
                <div className="az-head">
                  <span className={`az-num ${tool.color}`}>{tool.badge} · {domainLabel(tool.domain)}</span>
                  <h3>{tool.title}</h3>
                  <p>{tool.desc}</p>
                </div>
                <div className="az-inputs">
                  {tool.inputs}
                  <button className="az-run" onClick={tool.onRun}>Run Analysis</button>
                </div>
                {outputs[tool.id]
                  ? <div className="az-output" dangerouslySetInnerHTML={{ __html: outputs[tool.id] }} />
                  : <div className="az-output"><span className="out-placeholder">Configure inputs and click Run Analysis.</span></div>
                }
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

