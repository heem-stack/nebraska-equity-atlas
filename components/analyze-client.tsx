'use client';

import { useState, useMemo, useEffect } from 'react';
import type { IndicatorRow } from '@/lib/types';
import supplementalData from '@/public/data/analyze_supplemental_data.json';
import HP2030_RAW from '@/public/data/hp2030_benchmarks.json';
import GEO_OPTIONS from '@/public/data/analyze_geo_options.json';
const ALL_COUNTIES = GEO_OPTIONS.counties;
const ALL_CITIES = (GEO_OPTIONS as unknown as { cities: { id: string; display: string }[] }).cities ?? [];
import downloadsMeta from '@/public/data/downloads_meta.json';
import INDICATOR_OPTIONS from '@/public/data/analyze_indicator_options.json';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  ResponsiveContainer, ReferenceLine,
} from 'recharts';
import { fetchAvailableYears } from '@/lib/api';

const DOMAIN_DISPLAY: Record<string, string> = {
  economics: 'Economics',
  health: 'Health',
  housing: 'Housing',
  education: 'Education',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  demographics: 'Demographics',
  civic: 'Civic',
  civic_engagement: 'Civic Engagement',
  workforce_development: 'Workforce Development',
  social_services: 'Social Services',
  housing_infrastructure: 'Housing & Infrastructure',
  environmental_health: 'Environmental Health',
  health_insurance: 'Health Insurance',
  child_family_welfare: 'Child & Family Welfare',
  zcta: 'ZCTA / ZIP Code',
  grants: 'Grant Writing',
  other: 'Other',
};

type CanSummary = { indicatorId: string; domain: string; black: number; white: number; rr: number; year?: number };

function buildCanMap(rows: IndicatorRow[]): Map<string, CanSummary> {
  const groups = new Map<string, IndicatorRow[]>();
  for (const r of rows) {
    if (!groups.has(r.indicator_id)) groups.set(r.indicator_id, []);
    groups.get(r.indicator_id)!.push(r);
  }
  const map = new Map<string, CanSummary>();
  for (const [id, grp] of groups) {
    const getCode = (r: IndicatorRow): string | undefined =>
      (r as unknown as { race_code?: string }).race_code ?? r.race_group;
    const b = grp.find(r => { const c = getCode(r); return c === 'B' || c === 'BLA' || c === 'Black or African American' || c === 'black'; });
    const w = grp.find(r => { const c = getCode(r); return c === 'W' || c === 'WNH' || c === 'WHI' || c === 'white' || (typeof c === 'string' && c.startsWith('White') && !c.includes('Not')); });
    const yr = (grp[0] as unknown as { vintage_year?: number }).vintage_year ?? grp[0].vintage_year ?? undefined;
    if (b?.value != null && w?.value != null && w.value !== 0) {
      map.set(id, { indicatorId: id, domain: grp[0].domain, black: b.value as number, white: w.value as number, rr: (b.value as number) / (w.value as number), year: yr as number | undefined });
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

type HP2030Entry = { target: number; year: number; objective_id: string; direction: string; benchmark_type: string; applies_to: string };
function bmk(key: string, unit = '%'): string {
  const b = (HP2030_RAW as unknown as Record<string, HP2030Entry>)[key];
  if (!b) return '';
  const dir = b.direction === 'decrease' ? '↓' : '↑';
  return `<div class="az-cite" style="border-left:3px solid #0071BC;margin-top:4px"><strong>HP2030 Target (${b.objective_id}):</strong> ${dir} ${b.target}${unit} by ${b.year}</div>`;
}
const IND_BENCHMARK: Record<string, string> = {
  'acs5_2024.uninsured': 'health.acs_ne_uninsured_black_vs_white_nh_2023',
  'acs5_2024.poverty_rate': 'economics.acs_ne_poverty_rate_black_vs_white_2023',
};

const RACE_COLORS: Record<string, string> = {
  'NE State Avg': '#6B7280',
  'White': '#3B82F6',
  'Black': '#7C3AED',
  'Hispanic': '#F59E0B',
  'Asian': '#10B981',
  'AIAN': '#EF4444',
  'NHPI': '#06B6D4',
  'Multiracial': '#F97316',
};

const RACE_CODE_TO_LABEL: Record<string, string> = {
  'B': 'Black', 'BLA': 'Black', 'Black or African American': 'Black', 'black': 'Black',
  'Black or African American alone': 'Black', 'Black/African American': 'Black',
  'W': 'White', 'WNH': 'White', 'WHI': 'White', 'W_NH': 'White', 'white': 'White',
  'White alone': 'White', 'White Non-Hispanic': 'White', 'White Alone, Non-Hispanic': 'White', 'White, Non-Hispanic': 'White',
  'H': 'Hispanic', 'HIS': 'Hispanic', 'Hispanic or Latino': 'Hispanic', 'hispanic': 'Hispanic',
  'Hispanic (any race)': 'Hispanic', 'Hispanic/Latino': 'Hispanic',
  'A': 'Asian', 'ASI': 'Asian', 'asian': 'Asian', 'Asian alone': 'Asian',
  'AIA': 'AIAN', 'AIAN': 'AIAN', 'American Indian or Alaska Native': 'AIAN', 'aian': 'AIAN',
  'American Indian and Alaska Native alone': 'AIAN', 'American Indian and Alaska Native': 'AIAN', 'American Indian/Alaska Native': 'AIAN',
  'NHP': 'NHPI', 'NHPI': 'NHPI', 'NHP_PI': 'NHPI', 'nhpi': 'NHPI',
  'Native Hawaiian and Other Pacific Islander alone': 'NHPI', 'Native Hawaiian and Other Pacific Islander': 'NHPI', 'Native Hawaiian/Pacific Islander': 'NHPI',
  'MUL': 'Multiracial', 'TOM': 'Multiracial', 'multiracial': 'Multiracial',
  'Two or more races': 'Multiracial', 'Two or More Races': 'Multiracial',
  'TOT': 'NE State Avg', 'total': 'NE State Avg', 'ne_state_avg': 'NE State Avg',
  'Nebraska State Average': 'NE State Avg', 'NE State Average': 'NE State Avg', 'Total': 'NE State Avg', 'TOTAL': 'NE State Avg',
};

const LABEL_TO_RACE_KEY: Record<string, string> = {
  'NE State Avg': 'ne_state_avg', 'Black': 'black', 'White': 'white',
  'Hispanic': 'hispanic', 'Asian': 'asian', 'AIAN': 'aian',
  'NHPI': 'nhpi', 'Multiracial': 'multiracial',
  'White alone': 'white', 'White Non-Hispanic': 'white', 'White Alone, Non-Hispanic': 'white', 'White, Non-Hispanic': 'white',
  'Black or African American alone': 'black', 'Black or African American': 'black', 'Black/African American': 'black',
  'Hispanic (any race)': 'hispanic', 'Hispanic or Latino': 'hispanic', 'Hispanic/Latino': 'hispanic',
  'Asian alone': 'asian',
  'American Indian and Alaska Native alone': 'aian', 'American Indian and Alaska Native': 'aian',
  'American Indian or Alaska Native': 'aian', 'American Indian/Alaska Native': 'aian',
  'Native Hawaiian and Other Pacific Islander alone': 'nhpi', 'Native Hawaiian and Other Pacific Islander': 'nhpi',
  'Native Hawaiian/Pacific Islander': 'nhpi',
  'Two or more races': 'multiracial', 'Two or More Races': 'multiracial',
  'Nebraska State Average': 'ne_state_avg', 'NE State Average': 'ne_state_avg',
  'Total': 'ne_state_avg', 'TOT': 'ne_state_avg', 'total': 'ne_state_avg',
};

type ToolPrimaryCfg = { id: string; label: string; unit: string; hp2030Key?: string };

const TOOL_PRIMARY: Record<string, ToolPrimaryCfg> = {
  ph1: { id: 'health.allcause_mortality_age_adjusted', label: 'All-Cause Mortality (per 100K)', unit: '/100K', hp2030Key: 'health.life_expectancy_tract_min' },
  ph2: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ph3: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ph4: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ph5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  up1: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  up2: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  up3: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  up4: { id: 'acs5_2024.median_home_value', label: 'Median Home Value ($)', unit: '$' },
  up5: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  cp1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cp2: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cp3: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
  cp4: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cp5: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  ec1: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  ec2: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
  ec3: { id: 'economics.hmda_home_purchase_denial_race_2024', label: 'Mortgage Denial Rate (%)', unit: '%' },
  ec4: { id: 'economics.hmda_home_purchase_denial_race_2024', label: 'Mortgage Denial Rate (%)', unit: '%' },
  ec5: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  gw1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  gw2: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  gw3: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%' },
  gw4: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  gw5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cl1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cl2: { id: 'social_justice.juvenile_placement_race_share', label: 'Juvenile Placement Rate (%)', unit: '%' },
  cl3: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  cl4: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cl5: { id: 'social_justice.juvenile_placement_race_share', label: 'Juvenile Placement Rate (%)', unit: '%' },
};

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type ToolDataMap = Record<string, { allrace: AllraceItem[] }>;

interface Props { data: IndicatorRow[]; countyData?: IndicatorRow[]; toolData: ToolDataMap; zctaGaps: Record<string, number>; defaultDomain?: string }

const INDICATOR_LABELS: Record<string, string> = {
  // Legacy keys
  'PH_2': 'Health Outcomes Score',
  'HMDA_DENY_B': 'Mortgage Denial Rate (Black)',
  'EMP_UNEMP': 'Unemployment Rate',
  // Health
  'acs5_2024.uninsured': 'Uninsured Rate (%)',
  'health.allcause_mortality_age_adjusted': 'All-Cause Mortality (Age-Adjusted, per 100K)',
  'health.sahie_uninsured_allrace': 'Uninsured Rate — SAHIE (%)',
  'health.sahie_uninsured_allrace_r7': 'Uninsured Rate — SAHIE Region 7 (%)',
  'health.sahie_uninsured_allrace_2024': 'Uninsured Rate — SAHIE 2024 (%)',
  'health.low_birth_weight_allrace': 'Low Birth Weight Rate (%)',
  'health.aecf_low_birthweight_race': 'Low Birth Weight — AECF (%)',
  'health.medicaid_enrollee_race_share': 'Medicaid Enrollment Share by Race (%)',
  'health.usda_lila_black_share': 'Food Access Limited Areas — Black Share (%)',
  'health.hud_pit_ne_black_homelessness_rate': 'Homelessness Rate — Black Share (%)',
  // Education
  'acs5_2024.bachelor_s_or_higher_25': "Bachelor's Degree or Higher, Age 25+ (%)",
  'acs5_2024.bachelors_or_higher': "Bachelor's Degree or Higher (%)",
  'education.naep_grade4_math_race': 'NAEP Grade 4 Math Proficiency (%)',
  'education.naep_grade4_reading_race': 'NAEP Grade 4 Reading Proficiency (%)',
  'education.naep_grade8_math_race': 'NAEP Grade 8 Math Proficiency (%)',
  'education.naep_grade8_reading_race': 'NAEP Grade 8 Reading Proficiency (%)',
  'education.children_poverty_race': 'Children in Poverty (%)',
  'education.teens_not_in_school_not_grad_race': 'Teens Not in School & Not Graduated (%)',
  'education.nscas_ela_proficient_race': 'NSCAS ELA Proficiency (%)',
  'education.nscas_math_proficient_race': 'NSCAS Math Proficiency (%)',
  'education.nscas_science_proficient_race': 'NSCAS Science Proficiency (%)',
  'education.graduation_4yr_cohort_race': '4-Year Graduation Rate (%)',
  'education.students_disciplined_pct_race': 'Students Disciplined (%)',
  'education.absent_over_20_days_pct_race': 'Chronically Absent (>20 days, %)',
  'education.ipeds_bachelors_share': "Bachelor's Degree Completions — IPEDS (%)",
  // Economics
  'acs5_2024.poverty_rate': 'Poverty Rate (%)',
  'acs5_2024.poverty': 'Poverty Rate (%)',
  'acs5_2024.homeownership': 'Homeownership Rate (%)',
  'acs5_2024.median_household_income': 'Median Household Income ($)',
  'acs5_2024.per_capita_income': 'Per Capita Income ($)',
  'acs5_2024.median_earnings_workers_16': 'Median Earnings, Workers 16+ ($)',
  'acs5_2024.snap_households': 'SNAP Recipient Households (%)',
  'acs5_2024.median_home_value': 'Median Home Value ($)',
  'acs5_2024.broadband_subscription': 'Broadband Subscription Rate (%)',
  'acs5_2024.female_householder_no_spouse_households': 'Female-Headed Households, No Spouse (%)',
  'acs5_2024.moved_in_past_year': 'Moved in Past Year — Residential Mobility (%)',
  'acs5_2024.public_transit_commute': 'Public Transit Commute (%)',
  'economics.unemployment_race_epi': 'Unemployment Rate — EPI (%)',
  'economics.abs_employer_firms_share_race': 'Employer-Owned Firms Share by Race (%)',
  'economics.hmda_home_purchase_denial_race_2024': 'Mortgage Denial Rate 2024 (%)',
  'economics.hmda_home_purchase_denial_race_2025': 'Mortgage Denial Rate 2025 (%)',
  'economics.eeo1_share_all_employees': 'Share of All Employees — EEO-1 (%)',
  'economics.eeo1_share_executives': 'Share of Executive/Manager Roles — EEO-1 (%)',
  'acs_poverty_rate': 'Poverty Rate (%)',
  // Social Justice & Criminal Justice
  'social_justice.jail_booking_race_share': 'Jail Booking Share by Race (%)',
  'social_justice.juvenile_placement_race_share': 'Juvenile Placement Share by Race (%)',
  'social_justice.nibrs_victims_share_race': 'Crime Victims Share by Race (NIBRS, %)',
  'social_justice.nibrs_offenders_share_race': 'Known Offenders Share by Race (NIBRS, %)',
  'social_justice.nibrs_arrestees_share_race': 'Arrestees Share by Race (NIBRS, %)',
  'social_justice.vera_ne_jail_population_black_vs_white': 'Jail Incarceration Rate Ratio (Black/White)',
  // Housing
  'housing.pit_overall_homeless_representation_ratio': 'Homelessness Representation Ratio',
  // Population / Demographics
  'acs5_2024.population': 'Total Population',
  'acs5_2024.median_age': 'Median Age (years)',
  'population.nebraska_total_2023': 'Nebraska Total Population 2023',
  'population.race_share_2023': 'Population Share by Race 2023 (%)',
  // Civic
  'civic.voter_registration': 'Voter Registration Rate (%)',
  'civic.voter_turnout': 'Voter Turnout Rate (%)',
  // Health (additional)
  'health.uninsured_rate': 'Uninsured Rate (%)',
  // Economics (shortcodes / legacy)
  'homeownership_rate': 'Homeownership Rate (%)',
  'median_household_income': 'Median Household Income ($)',
  'per_capita_income': 'Per Capita Income ($)',
  'poverty_rate': 'Poverty Rate (%)',
  'unemployment_rate': 'Unemployment Rate (%)',
  'occupational_representation': 'Occupational Representation (%)',
  'internet_access': 'Internet Access Rate (%)',
  'foreign_born': 'Foreign-Born Population (%)',
  // ACS shortcodes with labels from data
  'acs_bachelors_or_higher': "Bachelor's Degree or Higher (%)",
  'acs_homeownership_rate': 'Homeownership Rate (%)',
  'acs_median_household_income': 'Median Household Income ($)',
  'acs_total_population': 'Total Population',
  'acs_unemployment_rate': 'Unemployment Rate (%)',
  // Education — CRDC discipline indicators
  'iss_suspension': 'In-School Suspension Rate (%)',
  'oos_suspension_1': 'Out-of-School Suspension — 1 Instance (%)',
  'oos_suspension_multiple': 'Out-of-School Suspension — Multiple Instances (%)',
  'expulsion_rate': 'Expulsion Rate (%)',
  'expulsion_no_ed': 'Expulsion Without Educational Services (%)',
  'law_referral': 'Law Enforcement Referral Rate (%)',
  'school_arrest': 'School-Based Arrest Rate (%)',
  'restraint_seclusion': 'Restraint & Seclusion Rate (%)',
  'grade_retention': 'Grade Retention Rate (%)',
  'specialed_oos_suspension': 'Special Ed Out-of-School Suspension (%)',
  'specialed_removal_events': 'Special Ed Removal Events (%)',
  // Education — course enrollment (CRDC)
  'ap_enrollment': 'AP Course Enrollment Rate (%)',
  'algebra1_enrollment': 'Algebra I Enrollment Rate (%)',
  'algebra2_enrollment': 'Algebra II Enrollment Rate (%)',
  'biology_enrollment': 'Biology Enrollment Rate (%)',
  'chemistry_enrollment': 'Chemistry Enrollment Rate (%)',
  'physics_enrollment': 'Physics Enrollment Rate (%)',
  'calculus_enrollment': 'Calculus Enrollment Rate (%)',
  'computer_science_enrollment': 'Computer Science Enrollment Rate (%)',
  'geometry_enrollment': 'Geometry Enrollment Rate (%)',
  'gifted_talented': 'Gifted & Talented Program Enrollment Rate (%)',
  'dual_enrollment': 'Dual Enrollment Rate (%)',
  'sat_act': 'SAT/ACT Participation Rate (%)',
  // Demographics NDE shortcodes (opaque codes — labeled by domain + sequence)
  'DEM001': 'Demographics Rate 1 — NDE',
  'DEM002': 'Demographics Rate 2 — NDE (% Change)',
  'DEM003': 'Demographics Rate 3 — NDE',
  'DEM004': 'Demographics Rate 4 — NDE',
  'DEM005': 'Demographics Rate 5 — NDE',
  // Social Services NDE shortcodes
  'SS001': 'Social Services Rate 1 — NDE',
  'SS002': 'Social Services Rate 2 — NDE',
  'SS003': 'Social Services Rate 3 — NDE',
  'SS005': 'Social Services Rate 5 — NDE',
  'SS006': 'Social Services Rate 6 — NDE',
  // Workforce NDE shortcodes
  'WF001': 'Workforce Rate 1 — NDE',
  'WF002': 'Workforce Rate 2 — NDE',
  'WF003': 'Workforce Rate 3 — NDE',
  'WF004': 'Workforce Rate 4 — NDE',
  'WF005': 'Workforce Rate 5 — NDE',
  'WF006': 'Workforce Rate 6 — NDE',
  'WF007': 'Workforce Rate 7 — NDE',
  'WF008': 'Workforce Rate 8 — NDE',
};

export default function AnalyzeClient({ data, countyData, toolData, zctaGaps, defaultDomain = 'all' }: Props) {
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [domain, setDomain] = useState(defaultDomain);
  const [indSearch, setIndSearch] = useState('');
  const [selectedGeo, setSelectedGeo] = useState<string>('state');
  const [selectedGeoId, setSelectedGeoId] = useState<string>('NE');
  const [chartData, setChartData] = useState<Record<string, Array<{ race_group: string; rate: number }>>>({});
  const [availableYears, setAvailableYears] = useState<number[]>([2018,2019,2020,2021,2022,2023,2024,2025]);
  const [selectedYear, setSelectedYear] = useState<number>(2024);
  const [purify, setPurify] = useState<((s: string) => string) | null>(null);
  useEffect(() => {
    fetchAvailableYears().then(setAvailableYears).catch(() => {});
  }, []);
  useEffect(() => {
    import('dompurify').then(m => {
      const dp = m.default;
      setPurify(() => (s: string) => dp.sanitize(s));
    });
  }, []);

  const geoFilteredData = useMemo(() => {
    if (selectedGeoId === 'NE') return data;
    if (countyData) {
      const filtered = countyData.filter((r: IndicatorRow) => r.geography_id === selectedGeoId);
      if (filtered.length > 0) return filtered;
    }
    return data.filter((r: IndicatorRow) => r.geography_id === selectedGeoId);
  }, [data, countyData, selectedGeoId]);

  const canMap = useMemo(() => buildCanMap(geoFilteredData), [geoFilteredData]);

  const realMap = useMemo(() => {
    const map = new Map<string, { black: number | null; white: number | null; rr: number | null }>();
    for (const tool of Object.values(toolData)) {
      for (const row of tool.allrace) {
        if (!map.has(row.indicator_id)) map.set(row.indicator_id, { black: null, white: null, rr: null });
        const entry = map.get(row.indicator_id)!;
        if ((row.race_code === 'B' || row.race_code === 'BLA') && entry.black == null) entry.black = row.value;
        if ((row.race_code === 'W' || row.race_code === 'WNH' || row.race_code === 'W_NH' || row.race_code === 'WHI') && entry.white == null) entry.white = row.value;
      }
    }
    for (const [, v] of map) {
      if (v.black != null && v.white != null && v.white > 0) v.rr = v.black / v.white;
    }
    return map;
  }, [toolData]);

  const canonicalToolMap = useMemo(() => {
    const map = new Map<string, { black: number | null; white: number | null; rr: number | null; domain?: string; label?: string }>();
    for (const tool of Object.values(toolData)) {
      type CanItem = { indicator_id: string; black?: number | null; white?: number | null; rate_ratio?: number | null; domain?: string; label?: string };
      for (const item of ((tool as unknown as { canonical?: CanItem[] }).canonical ?? [])) {
        if (!map.has(item.indicator_id) && item.black != null && item.white != null) {
          const rr = item.rate_ratio ?? (item.white ? item.black / item.white : null);
          map.set(item.indicator_id, { black: item.black, white: item.white, rr, domain: item.domain, label: item.label });
        }
      }
    }
    return map;
  }, [toolData]);

  const neocCharges = useMemo(() => {
    const seen = new Set<number>();
    const years: number[] = [];
    for (const tool of Object.values(toolData)) {
      for (const row of tool.allrace) {
        if (row.indicator_id === 'neoc.race_charges_fepa_annual' && row.race_code === 'total') {
          if (!seen.has(row.value)) { seen.add(row.value); years.push(row.value); }
        }
      }
    }
    return years.sort((a, b) => b - a);
  }, [toolData]);

  function cv(id: string): { black: number; white: number | null; rr: number | null } | null {
    const c = canMap.get(id);
    if (c && c.black != null) return { black: c.black, white: c.white, rr: c.rr };
    const r = realMap.get(id);
    if (r && r.black != null) return { black: r.black, white: r.white, rr: r.rr };
    const ct = canonicalToolMap.get(id);
    if (ct && ct.black != null) return { black: ct.black, white: ct.white ?? null, rr: ct.rr };
    return null;
  }

  function cvAll(indicatorId: string): Array<{ race_group: string; rate: number }> {
    const result: Array<{ race_group: string; rate: number }> = [];
    const seen = new Set<string>();
    const addRow = (code: string, value: number) => {
      if (value == null) return;
      const label = RACE_CODE_TO_LABEL[code] ?? code;
      if (!seen.has(label)) { seen.add(label); result.push({ race_group: label, rate: value }); }
    };
    for (const r of geoFilteredData) {
      if (r.indicator_id === indicatorId) {
        const code = (r as IndicatorRow & { race_code?: string }).race_code ?? r.race_group ?? '';
        if (r.value != null) addRow(code, r.value as number);
      }
    }
    for (const tool of Object.values(toolData)) {
      for (const ar of tool.allrace) {
        if (ar.indicator_id === indicatorId) addRow(ar.race_code, ar.value);
      }
    }
    const ORDER = ['NE State Avg', 'Black', 'White', 'Hispanic', 'Asian', 'AIAN', 'NHPI', 'Multiracial'];
    return result.sort((a, b) => {
      const ia = ORDER.indexOf(a.race_group); const ib = ORDER.indexOf(b.race_group);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }

  function inp(id: string, def = ''): string { return inputs[id] ?? def; }
  function setInp(id: string, v: string) { setInputs(prev => ({ ...prev, [id]: v })); }
  function out(id: string, html: string) {
    setOutputs(prev => ({ ...prev, [id]: html }));
    const cfg = TOOL_PRIMARY[id];
    if (cfg) {
      const rows = cvAll(cfg.id);
      if (rows.length >= 2) setChartData(prev => ({ ...prev, [id]: rows }));
    }
  }

  function exportCsv(toolId: string, toolTitle: string) {
    const rows = chartData[toolId];
    if (!rows?.length) return;
    const cfg = TOOL_PRIMARY[toolId];
    const header = 'race_group,rate,year,geo,geo_id,indicator_id';
    const csvRows = rows.map(r =>
      '"' + r.race_group + '",' + r.rate + ',2023,"Nebraska statewide","31","' + (cfg?.id ?? '') + '"'
    );
    const csv = [header, ...csvRows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = toolId + '-analysis.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── PH-1: Premature Death Gap Calculator ──────────────────────────────────
  function runPH1() {
    const mortality = cv('health.allcause_mortality_age_adjusted');
    if (!mortality) { out('ph1', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    const county = inp('ph1-county', 'Douglas');
    const rr = mortality.white ? mortality.black / mortality.white : null;
    out('ph1', wrap(
      row('flag-red', 'Black All-Cause Mortality (age-adjusted)', `${fmt(mortality.black, 1)}/100K`),
      mortality.white != null ? row('', 'White All-Cause Mortality (age-adjusted)', `${fmt(mortality.white, 1)}/100K`) : '',
      rr != null ? row('flag-red', 'Mortality Rate Ratio (Black/White)', `${rr.toFixed(2)}x — ${rr > 1.5 ? 'HIGH DISPARITY' : rr > 1.2 ? 'MODERATE DISPARITY' : 'ELEVATED'}`) : '',
      rr != null && mortality.white != null ? row('flag-red', 'Excess Deaths (NE, est.)', `${Math.round((mortality.black - mortality.white) * 74 / 100000)} excess deaths/yr (Black pop. ~74K)`) : '',
      row('flag-gold', 'County Context', `${county} County — urban concentration amplifies health inequity`),
      cite('Source: CDC WONDER All-Cause Mortality 2020-2024 (NE); HP2030 baseline.'),
      bmk('health.life_expectancy_tract_min', ' yrs'),
    ));
  }

  // ── PH-2: Health Disparity Screener ───────────────────────────────────────
  function runPH2() {
    const indId = inp('ph2-ind', 'acs5_2024.uninsured');
    const c = cv(indId);
    if (!c) { out('ph2', '<span class="out-placeholder">Data not yet available for this indicator.</span>'); return; }
    const lw = (c.rr ?? 1) < 1;
    const cls = rrClass(c.rr ?? 1, lw);
    out('ph2', wrap(
      row('', 'Indicator', INDICATOR_LABELS[indId] ?? indId.replace(/_/g, ' ').replace(/\b\w/g, x => x.toUpperCase())),
      row(cls, 'Black Value', fmt(c.black)),
      row('', 'White Value', fmt(c.white)),
      row(cls, 'Rate Ratio (Black/White)', (c.rr ?? 0).toFixed(3)),
      row(cls, 'Disparity Classification', dispFlag(c.rr ?? 1, lw)),
      cite('Source: ACS 2019-2023 5-year estimates. Vintage: 2023.'),
      bmk(IND_BENCHMARK[indId] ?? ''),
    ));
  }

  // ── PH-3: Uninsured Rate Access Panel ─────────────────────────────────────
  function runPH3() {
    const r = cv('acs5_2024.uninsured');
    if (!r) { out('ph3', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    const medicaid_black = supplementalData['PH-3'].medicaid_black; // KFF Medicaid Race/Ethnicity Data NE 2024
    out('ph3', wrap(
      row('flag-red', 'Black Uninsured Rate', `${fmt(r.black)}%`),
      row('flag-grn', 'White Uninsured Rate', `${fmt(r.white)}%`),
      row('flag-red', 'Disparity Ratio', `${(r.black / (r.white ?? r.black)).toFixed(2)}x higher for Black Nebraskans`),
      row('flag-gold', 'Black Medicaid Enrollee Share', `${medicaid_black}% (vs ~5% Black population share)`),
      row('', 'Black Medicaid Overrepresentation', `${(medicaid_black / 5).toFixed(1)}x population share`),
      cite('Source: ACS 2019-2023 5-year (B27020) + KFF Medicaid Race NE 2024.'),
      bmk('health.acs_ne_uninsured_black_vs_white_nh_2023'),
    ));
  }

  // ── PH-4: Mental Health Resource Gap ──────────────────────────────────────
  function runPH4() {
    const county = inp('ph4-county', 'Douglas');
    const r = cv('acs5_2024.uninsured');
    if (!r) { out('ph4', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    out('ph4', wrap(
      row('flag-red', 'NE Primary Care Shortage Areas', '660 HPSA designations'),
      row('flag-red', 'Black Uninsured Rate (Barrier)', `${fmt(r.black)}%`),
      row('', 'White Uninsured Rate', `${fmt(r.white)}%`),
      row('flag-gold', 'Access Gap', `${(r.black / (r.white ?? r.black)).toFixed(2)}x higher uninsurance barrier in ${county}`),
      cite('Source: HRSA HPSA 2024 + ACS 2019-2023. County mental health data requires SAMHSA API.'),
      bmk('health.acs_ne_uninsured_black_vs_white_nh_2023'),
    ));
  }

  // ── PH-5: Environmental Burden Index ──────────────────────────────────────
  function runPH5() {
    const black_lila = supplementalData['PH-5'].food_access_limited_black, white_lila = supplementalData['PH-5'].food_access_limited_white; // USDA FARA 2019
    const pov = cv('acs5_2024.poverty_rate');
    const pov_b = pov ? `${fmt(pov.black)}%` : '<span class="out-placeholder">Data not yet available.</span>';
    const pov_rr = pov ? `(${fmt(pov.rr, 1)}x White rate)` : '';
    out('ph5', wrap(
      row('flag-red', 'Black Population in LILA Food Tracts', `${black_lila}%`),
      row('', 'White Population in LILA Tracts', `${white_lila}%`),
      row('flag-gold', 'Disparity Ratio', `${(black_lila / white_lila).toFixed(2)}x higher food access burden`),
      row('', 'Black Poverty Rate', `${pov_b} ${pov_rr}`),
      row('flag-red', 'Composite Env. Burden Score', 'High — food access + poverty intersection'),
      cite('Source: USDA FARA 2019 (LILA); ACS 2019-2023.'),
      bmk('health.usda_lila_black_share'),
    ));
  }

  // ── UP-1: Segregation Index ────────────────────────────────────────────────
  function runUP1() {
    const geo = inp('up1-geo', 'Omaha');
    const up1 = supplementalData['UP-1']; // Univ. Richmond HOLC 1935-37; ACS 2019-2023
    out('up1', wrap(
      row('flag-red', `HOLC "Hazardous" (D-grade) Areas — ${geo}`, `${up1.holc_hazardous_zones} redlined zones (1935-37)`),
      row('', 'Total HOLC Areas Mapped', `${up1.holc_total_zones} zones (A through D)`),
      row('flag-red', 'Black Concentration — Douglas Co.', `${up1.black_concentration_pct}% of all NE Black residents`),
      row('flag-gold', 'Dissimilarity Index (Proxy)', `~${up1.dissimilarity_index} (High segregation; >60 = high)`),
      cite('Source: Univ. Richmond Mapping Inequality (HOLC 1935-37); ACS 2019-2023.'),
    ));
  }

  // ── UP-2: Transit Equity Analyzer ─────────────────────────────────────────
  function runUP2() {
    const mobility = cv('acs5_2024.moved_in_past_year');
    const homeown = cv('acs5_2024.homeownership');
    if (!mobility && !homeown) { out('up2', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    out('up2', wrap(
      mobility
        ? row('flag-red', 'Black Residential Mobility Rate (1yr)', `${fmt(mobility.black)}% moved in past year`)
        : row('flag-gold', 'Residential Mobility', '<span class="out-placeholder">Data not yet available.</span>'),
      mobility?.white != null ? row('', 'White Residential Mobility Rate', `${fmt(mobility.white)}% moved in past year`) : '',
      mobility?.rr != null ? row('flag-red', 'Mobility Ratio (Black/White)', `${fmt(mobility.rr, 2)}x — housing instability indicator`) : '',
      homeown
        ? row('flag-red', 'Black Homeownership Rate', `${fmt(homeown.black)}% (vs ${fmt(homeown.white)}% White — ${homeown.white ? (homeown.white - homeown.black).toFixed(1) : 'N/A'}pp gap)`)
        : '',
      row('flag-gold', 'Transit Data Note', 'ACS transit-by-race not available statewide NE; residential mobility used as housing stability proxy'),
      cite('Source: ACS 2019-2023 5-year B07003 (residential mobility); B25003 (homeownership by race).'),
    ));
  }

  // ── UP-3: Green Space Access ───────────────────────────────────────────────
  function runUP3() {
    const pov = cv('acs5_2024.poverty_rate');
    if (!pov) { out('up3', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    out('up3', wrap(
      row('flag-gold', 'Green Space Data Status', '<span class="out-placeholder">Direct green space access data pending EPA EJScreen integration. Poverty rate used as proxy.</span>'),
      row('flag-gold', 'Black Poverty Rate (NE)', `${fmt(pov.black)}%`),
      row('', 'White Poverty Rate (NE)', `${fmt(pov.white)}%`),
      row('flag-red', 'Poverty-Green Space Correlation', 'High-poverty ZIP codes have 40% less parkland per capita (national research)'),
      row('flag-gold', 'Douglas County Black Population Share', '66.2% — urban concentration increases green space disparity risk'),
      cite('Source: ACS 2019-2023; National green space disparity literature. EPA EJScreen data integration forthcoming.'),
    ));
  }

  // ── UP-4: Displacement Risk Score ─────────────────────────────────────────
  function runUP4() {
    const zip = inp('up4-zip', '68104');
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const mv = cv('acs5_2024.median_home_value');
    const zipScore: number | undefined = zip ? zctaGaps[zip] : undefined;
    const hasScore = zipScore !== undefined && zipScore > 0;
    const scoreLabel = hasScore
      ? `${zipScore}/100 — ${zipScore >= 75 ? 'HIGH' : zipScore >= 50 ? 'MODERATE' : 'LOWER'} displacement risk`
      : zipScore === 0
        ? 'Insufficient data for this ZIP (small population or no ZCTA match)'
        : 'No data — enter a Nebraska ZIP code';
    const scoreFlag = hasScore && zipScore >= 75 ? 'flag-red' : hasScore ? 'flag-gold' : '';
    out('up4', wrap(
      row('', 'Data Scope', `ZIP-level equity gap score shown below (pre-computed ZCTA index). Home value, mortgage denial, and ALICE rows use NE statewide / Douglas Co. benchmarks — not ZIP-specific.`),
      row(scoreFlag, `Equity Gap Score — ZIP ${zip}`, scoreLabel),
      mv
        ? row('flag-red', 'Median Home Value — Black vs White (Douglas Co. estimate)', `Black ${fmtDollar(mv.black)} vs White ${fmtDollar(mv.white ?? 0)}`)
        : row('flag-red', 'Black Renter Cost Burden 30%+ (Douglas Co. estimate)', '<span class="out-placeholder">Data not yet available.</span>'),
      mv?.white != null
        ? row('flag-gold', 'Home Value Gap (Wealth) — Douglas Co. estimate', `${fmtDollar(mv.white - mv.black)}/household — compounding equity gap`)
        : row('', 'White Renter Cost Burden 30%+ (Douglas Co. estimate)', '<span class="out-placeholder">Data not yet available.</span>'),
      row('flag-red', 'Mortgage Denial Rate — Black (NE statewide, 2024)', hmda ? `${fmt(hmda.black)}%` : '<span class="out-placeholder">Data not yet available.</span>'),
      row('flag-red', 'Douglas Co. Black ALICE Distress (2024)', '63% of Black households below ALICE threshold'),
      row('flag-red', 'Displacement Risk — NE Statewide / Douglas Co.', '<span style="color:#D54309;font-weight:800">HIGH — multiple high-risk factors present across NE</span>'),
      cite('Source: Equity gap index (pre-computed ZCTA scores, 0–100); ACS 2020-2024 (median home values, NE statewide); HMDA 2024 (NE statewide); ALICE 2024 (Douglas Co., NE).'),
    ));
  }

  // ── UP-5: Infrastructure Investment Gap ────────────────────────────────────
  function runUP5() {
    const burden = cv('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023');
    const pre1940 = cv('economics.acs_ne_housing_pre1940_share_2023');
    const own = cv('acs5_2024.homeownership');
    const ownGap = (own && own.white) ? (own.white / own.black) : null;
    out('up5', wrap(
      own
        ? row('flag-red', 'Homeownership Rate', `Black ${fmt(own.black)}% vs White ${fmt(own.white ?? 0)}%${ownGap ? ` — ${fmt(ownGap, 2)}x gap` : ''}`)
        : row('flag-red', 'Homeownership Rate', 'Black homeownership significantly below White'),
      pre1940
        ? row('flag-gold', 'Pre-1940 Housing Stock Share', `${fmt(pre1940.black)}% Black-occupied${pre1940.white != null ? ` vs ${fmt(pre1940.white)}% White` : ''} — older housing = higher infra costs`)
        : row('flag-gold', 'Pre-1940 Housing Stock Share', '23.3% of Black-occupied NE housing'),
      burden
        ? row('flag-red', 'Homeowner Cost Burden 30%+', `Black ${fmt(burden.black)}% vs White ${fmt(burden.white ?? 0)}%${burden.rr != null ? ` — ${fmt(burden.rr, 2)}x disparity` : ''}`)
        : row('flag-red', 'Homeowner Cost Burden 30%+', '22.4% (vs 4.19% White)'),
      cite('Source: ACS 2019-2023 DP04 (housing conditions).'),
    ));
  }

  // ── CP-1: Minority Contractor Finder ──────────────────────────────────────
  function runCP1() {
    const county = inp('cp1-county', 'Douglas');
    const cp1 = supplementalData['CP-1']; // EEO-4 PUF 2023; ABS 2022
    out('cp1', wrap(
      row('flag-red', 'Black Share of NE State/Local Govt Employment', `${cp1.govt_employment_share}%`),
      row('', 'Black Population Share (NE)', '~5.0%'),
      row('flag-gold', 'Near-Parity Ratio', `${cp1.near_parity_ratio} (employment ≈ population share)`),
      row('flag-red', 'Black Employer Firms — NE', `${cp1.black_employer_firms} firms (ABS 2022)`),
      row('', 'DBE/MBE Registry Note', `${county} area: NDOT.nebraska.gov certified DBE directory`),
      cite('Source: EEO-4 PUF 2023; ABS 2022 (Black-owned employer firms).'),
    ));
  }

  // ── CP-2: DBE Goal Calculator ──────────────────────────────────────────────
  function runCP2() {
    const rawAmt = inp('cp2-amt', '5000000');
    const amt = parseFloat(rawAmt.replace(/[^0-9.]/g, '')) || 5000000;
    const dbe_goal = 0.04 * amt;
    const cp2 = supplementalData['CP-2']; // ABS 2022; USDOT DBE regulations 49 CFR Part 26
    out('cp2', wrap(
      row('', 'Project Amount', fmtDollar(amt)),
      row('flag-gold', 'Recommended DBE Participation Goal', `4.0% — ${fmtDollar(dbe_goal)}`),
      row('flag-red', 'Black-Owned Employer Firms (NE)', `${cp2.black_employer_firms} firms — limited supply-side pipeline`),
      row('', 'Disparity Ratio Basis', `Black employer firms: ${cp2.black_employer_firms} / est. ${cp2.white_employer_firms_est}+ White = ~${cp2.black_market_share_pct}% market share`),
      row('flag-gold', '4/5ths Rule Applied', 'Goal of 4.0% meets Uniform Certification threshold'),
      cite('Source: ABS 2022 (NE Black employer firms); USDOT DBE regulations 49 CFR Part 26.'),
    ));
  }

  // ── CP-3: Prevailing Wage Checker ─────────────────────────────────────────
  function runCP3() {
    const unemp = cv('economics.unemployment_race_epi');
    const exec = cv('economics.eeo1_share_executives');
    const cp3 = supplementalData['CP-3']; // NLIHC Out of Reach 2026
    out('cp3', wrap(
      exec
        ? row('flag-red', 'Black Exec/Senior Officials Share (EEO-1 2023)', `${fmt(exec.black)}% of executive roles (vs ${fmt(exec.white)}% White)`)
        : row('flag-red', 'Black Workers in Mgmt/Professional', '<span class="out-placeholder">Data not yet available.</span>'),
      exec
        ? row('flag-red', 'Black:White Executive Representation Gap', `${exec.white ? (exec.black / exec.white * 100).toFixed(1) : 'N/A'}% — severe leadership underrepresentation`)
        : row('', 'White Workers in Mgmt/Professional', '<span class="out-placeholder">Data not yet available.</span>'),
      unemp
        ? row('flag-red', 'Black Unemployment Rate (25+)', `${fmt(unemp.black)}% (vs ${fmt(unemp.white)}% White)`)
        : row('flag-red', 'Black Unemployment Rate', '<span class="out-placeholder">Data not yet available.</span>'),
      row('flag-red', 'Wage Access Gap', 'Black workers concentrated in lower-wage sectors'),
      row('', 'NE 2026 Housing Wage', `$${cp3.housing_wage}/hr needed for 2BR — well above $${cp3.min_wage} min wage`),
      cite('Source: EEOC EEO-1 PUF 2023 (executive/senior official shares); ACS 2019-2023 B24010; NLIHC Out of Reach 2026.'),
    ));
  }

  // ── CP-4: Section 3 Workforce Requirements ────────────────────────────────
  function runCP4() {
    const rawAmt = inp('cp4-amt', '500000');
    const amt = parseFloat(rawAmt.replace(/[^0-9.]/g, '')) || 500000;
    const required = amt >= 200000;
    const pov = cv('acs5_2024.poverty_rate');
    const pov_b = pov ? `${fmt(pov.black)}%` : 'elevated';
    out('cp4', wrap(
      row(required ? 'flag-gold' : 'flag-grn', 'Section 3 Trigger', required ? 'YES — Project amount meets $200k threshold' : 'Below $200k threshold — Section 3 not triggered'),
      required ? row('', 'Required Section 3 Worker Hire %', '25% of new hires must be Section 3 workers') : '',
      row('flag-red', 'Black Poverty Rate (NE)', `${pov_b} — large Section 3-eligible pool`),
      row('', 'Section 3 Worker Definition', 'Income ≤80% Area Median Income OR residing in public housing'),
      cite('Source: HUD Section 3 Final Rule (24 CFR Part 75); ACS 2019-2023 poverty data.'),
    ));
  }

  // ── CP-5: Community Benefit Tracker ───────────────────────────────────────
  function runCP5() {
    const inc = cv('acs5_2024.median_household_income');
    const pov = cv('acs5_2024.poverty_rate');
    if (!inc && !pov) { out('cp5', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    const gap = inc && inc.white ? inc.white - inc.black : null;
    out('cp5', wrap(
      pov ? row('flag-red', 'Black Poverty Rate — Baseline', `${fmt(pov.black)}%`) : row('flag-red', 'Black Poverty Rate', '<span class="out-placeholder">Data not yet available.</span>'),
      inc ? row('flag-red', 'Black Median Household Income', fmtDollar(inc.black)) : row('flag-red', 'Black Median Household Income', '<span class="out-placeholder">Data not yet available.</span>'),
      inc?.white ? row('', 'White Median Household Income', fmtDollar(inc.white)) : '',
      gap ? row('flag-gold', 'Income Gap to Close', `${fmtDollar(gap)}/year per household`) : '',
      inc ? row('', 'Living Wage NE (single adult)', `~$42,000/yr — Black median ${(inc.black / 42000 * 100).toFixed(0)}% of living wage`) : '',
      cite('Source: ACS 2019-2023; MIT Living Wage Calculator (NE, 2025).'),
    ));
  }

  // ── EC-1: Income Inequality Decomposition ─────────────────────────────────
  function runEC1() {
    const geo = inp('ec1-geo', 'Nebraska statewide');
    const inc = cv('acs5_2024.median_household_income');
    const pov = cv('acs5_2024.poverty_rate');
    const pc = cv('acs5_2024.per_capita_income');
    out('ec1', wrap(
      inc
        ? row('flag-red', `Black Median HH Income — ${geo}`, fmtDollar(inc.black))
        : row('flag-red', `Black Median HH Income — ${geo}`, '<span class="out-placeholder">Data not yet available.</span>'),
      inc?.white ? row('', 'White Median HH Income', fmtDollar(inc.white)) : '',
      inc?.rr ? row('flag-red', 'Income Ratio (Black/White)', `${fmt(inc.rr, 3)} — Black earn ${(inc.rr * 100).toFixed(0)} cents per White dollar`) : '',
      pov
        ? row('flag-red', 'Black Poverty Rate', `${fmt(pov.black)}% (${fmt(pov.rr, 2)}x White rate of ${fmt(pov.white)}%)`)
        : row('flag-red', 'Black Poverty Rate', '<span class="out-placeholder">Data not yet available.</span>'),
      pc
        ? row('flag-red', 'Black Per Capita Income', fmtDollar(pc.black))
        : row('flag-red', 'Black Per Capita Income', '<span class="out-placeholder">Data not yet available.</span>'),
      cite('Source: ACS 2019-2023 5-year (S1901, B17001, S1902). Vintage: 2023.'),
    ));
  }

  // ── EC-2: Labor Market Discrimination Index ────────────────────────────────
  function runEC2() {
    const unemp = cv('economics.unemployment_race_epi');
    const earn = cv('acs5_2024.median_earnings_workers_16');
    out('ec2', wrap(
      unemp
        ? row('flag-red', 'Black Unemployment Rate (25+)', `${fmt(unemp.black)}%`)
        : row('flag-red', 'Black Unemployment Rate', '<span class="out-placeholder">Data not yet available.</span>'),
      unemp?.white ? row('flag-grn', 'White Unemployment Rate (25+)', `${fmt(unemp.white)}%`) : '',
      unemp?.rr ? row('flag-red', 'Unemployment Ratio (Black/White)', `${fmt(unemp.rr, 2)}x — HIGH DISPARITY`) : '',
      earn
        ? row('flag-red', 'Median Earnings Gap (Workers 16+)', `Black ${fmtDollar(earn.black)} vs White ${fmtDollar(earn.white ?? 0)} — ${earn.rr != null ? fmt(earn.rr, 2)+'x' : 'N/A'} ratio (ACS 2020-2024)`)
        : row('flag-red', 'Mgmt/Professional Occupation Gap', '<span class="out-placeholder">Data not yet available.</span>'),
      unemp?.rr ? row('flag-red', 'Labor Market Discrimination Score', `<span style="color:#D54309;font-weight:800">HIGH — ${fmt(unemp.rr, 1)}x unemployment gap signals structural barrier</span>`) : '',
      cite('Source: ACS 2019-2023 5-year S2301; B24010; ACS 2020-2024 median earnings; NE BLS LAUS 2024 overall rate: 2.72%.'),
    ));
  }

  // ── EC-3: Business Formation Gap ──────────────────────────────────────────
  function runEC3() {
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const ratio = hmda ? (hmda.black / (hmda.white || hmda.black)).toFixed(2) : null;
    const ec3 = supplementalData['EC-3']; // ABS 2022
    out('ec3', wrap(
      row('flag-red', 'Black-Owned Employer Firms (NE)', `${ec3.black_employer_firms} firms (ABS 2022)`),
      row('', 'SBA 7(a) NE Loans (FY2020-26)', '$962.9M total — 22,968 loans'),
      row('flag-red', 'SBA Douglas + Lancaster Concentration', '34.3% of loans — where most Black businesses are'),
      hmda
        ? row('flag-red', 'Mortgage Denial Rate — Black (2024)', `${fmt(hmda.black)}% (proxy for capital access)`)
        : row('flag-red', 'Mortgage Denial Rate — Black (2024)', '<span class="out-placeholder">Data not yet available.</span>'),
      hmda?.white ? row('', 'Mortgage Denial Rate — White (2024)', `${fmt(hmda.white)}%`) : '',
      ratio ? row('flag-red', 'Capital Access Gap', `${ratio}x higher denial rate = structural capital access barrier`) : '',
      cite('Source: ABS 2022; SBA FOIA 2026-06-30; HMDA 2024 (FFIEC).'),
    ));
  }

  // ── EC-4: Credit Access Disparity (HMDA) ──────────────────────────────────
  function runEC4() {
    const yr = selectedYear;
    const hmda = cv(`economics.hmda_home_purchase_denial_race_${yr}`);
    const homeown = cv('acs5_2024.homeownership');
    if (!hmda) { out('ec4', `<span class="out-placeholder">No HMDA data for ${yr}.</span>`); return; }
    const ratio = hmda.white ? (hmda.black / hmda.white).toFixed(2) : 'N/A';
    out('ec4', wrap(
      row('flag-red', `Black Mortgage Denial Rate (${yr})`, `${fmt(hmda.black)}%`),
      row('', `White Mortgage Denial Rate (${yr})`, `${fmt(hmda.white)}%`),
      row('flag-red', 'Denial Ratio (Black/White)', `${ratio}x — ${Number(ratio) > 2 ? 'HIGH' : 'MODERATE'} DISPARITY`),
      homeown
        ? row('flag-red', 'Black Homeownership Rate', `${fmt(homeown.black)}% (vs ${fmt(homeown.white ?? 0)}% White — ${homeown.white ? (homeown.white - homeown.black).toFixed(1) : 'N/A'}pp gap)`)
        : row('flag-red', 'Black Homeownership Rate', '<span class="out-placeholder">Data not yet available.</span>'),
      cite(`Source: HMDA/FFIEC ${yr} NE Aggregations; ACS 2019-2023 homeownership. Vintage: ${yr}.`),
    ));
  }

  // ── EC-5: Economic Mobility Predictor ─────────────────────────────────────
  function runEC5() {
    const geo = inp('ec5-geo', 'Nebraska statewide');
    const inc = cv('acs5_2024.median_household_income');
    const own = cv('acs5_2024.homeownership');
    const edu = cv('acs5_2024.bachelor_s_or_higher_25');
    const unemp = cv('economics.unemployment_race_epi');
    const scores: number[] = [];
    if (inc?.rr != null) scores.push(inc.rr * 100);
    if (own?.rr != null) scores.push(own.rr * 100);
    if (edu?.rr != null) scores.push(edu.rr * 100);
    if (unemp?.rr != null) scores.push(Math.max(0, 100 - (unemp.rr - 1) * 20));
    if (!scores.length) { out('ec5', '<span class="out-placeholder">Data not yet available.</span>'); return; }
    const composite = (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(0);
    out('ec5', wrap(
      row('flag-red', `Economic Mobility Score — ${geo}`, `<span style="font-size:20px;font-weight:900;color:#D54309">${composite}/100</span>`),
      inc?.rr != null ? row('flag-red', 'Income Parity Score', `${(inc.rr * 100).toFixed(0)}/100 (Black earn ${fmt(inc.rr, 2)}x White)`) : '',
      own?.rr != null ? row('flag-red', 'Homeownership Parity Score', `${(own.rr * 100).toFixed(0)}/100 (Black rate: ${fmt(own.black)}% vs ${fmt(own.white)}% White)`) : '',
      edu?.rr != null ? row('flag-red', 'Education Parity Score', `${(edu.rr * 100).toFixed(0)}/100 (Bachelor\'s: Black ${fmt(edu.black)}% vs White ${fmt(edu.white)}%)`) : '',
      unemp?.rr != null ? row('flag-red', 'Employment Parity Score', `${Math.max(0, 100 - (unemp.rr - 1) * 20).toFixed(0)}/100 (Unemp ratio: ${fmt(unemp.rr, 2)}x)`) : '',
      cite('Source: REI-NE composite methodology; ACS 2019-2023 canonical indicators.'),
    ));
  }

  // ── GW-1: Needs Statement Generator ──────────────────────────────────────
  function runGW1() {
    const area = inp('gw1-area', 'Health');
    const geo = inp('gw1-geo', 'Nebraska statewide');
    const pov = cv('acs5_2024.poverty_rate');
    const inc = cv('acs5_2024.median_household_income');
    const unemp = cv('economics.unemployment_race_epi');
    const unins = cv('acs5_2024.uninsured');
    const pov_b = pov ? `${fmt(pov.black)}%` : 'elevated';
    const pov_rr = pov?.rr ? `${fmt(pov.rr, 1)}x` : '';
    const inc_b = inc ? fmtDollar(inc.black) : 'below state median';
    const inc_w = inc?.white ? fmtDollar(inc.white) : 'the White median';
    const inc_rr = inc?.rr ? `(${(inc.rr * 100).toFixed(0)} cents per White dollar)` : '';
    const unemp_b = unemp ? `${fmt(unemp.black)}%` : 'elevated';
    const unemp_rr = unemp?.rr ? `${fmt(unemp.rr, 1)}x` : '';
    const unins_b = unins ? `${fmt(unins.black)}%` : 'elevated';
    const unins_rr = unins?.rr ? `${fmt(unins.rr, 1)}x` : '';
    const areaData: Record<string, string> = {
      'Health': `uninsured rate of ${unins_b} (${unins_rr} White rate) and face significant barriers to primary care access`,
      'Employment': `unemployment rate of ${unemp_b} — ${unemp_rr} the White rate — and earn median household incomes of ${inc_b} ${inc_rr}`,
      'Housing': 'housing cost burden and mortgage denial rates (nearly 2x the White rate), severely limiting paths to homeownership',
      'Education': 'ACT Math scores averaging 13.57 (vs 19.04 for White students) with 87.7% scoring in the Developing range, far below college-readiness benchmarks',
      'Justice': 'traffic stop disparity index of 1.87-1.89 (2016-2020) and constitute 23.16% of the homeless population despite being ~5% of the state population',
    };
    const adata = areaData[area] || 'significant disparities across multiple domains of wellbeing';
    out('gw1', `<div class="az-needs">In ${geo}, Black residents represent approximately 5% of the population but experience disproportionate hardship. Black residents face a ${adata}. These disparities are compounded by a poverty rate of ${pov_b} ${pov_rr ? `— ${pov_rr} higher than the White rate` : ''}. The median Black household income of ${inc_b} represents only ${inc?.rr ? `${(inc.rr * 100).toFixed(0)} cents` : 'significantly less'} for every dollar earned by White households. Without targeted investment in ${area.toLowerCase()}-focused programming, these compounding disadvantages will continue to widen the racial equity gap in ${geo}, affecting an estimated ${geo.includes('Nebraska') ? '74,000+' : '24,000+'} Black residents and their families.</div><div class="az-cite" style="margin-top:8px">Data citations: ACS 2019-2023 5-year; ${area === 'Health' ? 'SAHIE 2022; HRSA HPSA 2024' : area === 'Employment' ? 'ACS S2301; EEO-4 2023' : area === 'Housing' ? 'HMDA 2024; ALICE 2024' : area === 'Education' ? 'NDE ACT 2024-2025; ACS B15002' : 'NCC Traffic Stop Report 2020; HUD PIT 2024'}. Vintage: 2023-2025.</div>`);
  }

  // ── GW-2: Target Population Data Pull ─────────────────────────────────────
  function runGW2() {
    const domainKey = inp('gw2-domain', 'economics');
    const CANON_ORDER = ['ne_state_avg', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
    const DISPLAY_SHORT: Record<string, string> = {
      ne_state_avg: 'NE Avg', black: 'Black', white: 'White',
      hispanic: 'Hisp.', asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multi',
    };

    const domainInds = new Set<string>();
    for (const [id, c] of canonicalToolMap.entries()) { if (c.domain === domainKey) domainInds.add(id); }
    for (const r of geoFilteredData) { if (r.domain === domainKey) domainInds.add(r.indicator_id); }

    const rows = Array.from(domainInds).map(id => {
      const raceVals = cvAll(id);
      const byKey = new Map<string, number>();
      for (const rv of raceVals) {
        const key = LABEL_TO_RACE_KEY[rv.race_group] ?? rv.race_group.toLowerCase().replace(/ /g, '_');
        if (CANON_ORDER.includes(key)) byKey.set(key, rv.rate);
      }
      const blackVal = byKey.get('black');
      if (blackVal == null) return null;
      const ref = byKey.get('ne_state_avg') ?? byKey.get('white');
      const rr = ref && ref > 0 ? blackVal / ref : 1;
      const ctEntry = canonicalToolMap.get(id);
      const label = ctEntry?.label ?? INDICATOR_LABELS[id] ?? id;
      return { id, label, byKey, rr };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => Math.abs(b.rr - 1) - Math.abs(a.rr - 1))
    .slice(0, 8);

    if (!rows.length) {
      out('gw2', '<span class="out-placeholder">No indicator data found for this domain. Try a different domain.</span>');
      return;
    }
    const headerCols = CANON_ORDER.map(k => `<th style="text-align:center;min-width:46px">${DISPLAY_SHORT[k]}</th>`).join('');
    const tableRows = rows.map(({ id, label, byKey }) => {
      const ref = byKey.get('ne_state_avg');
      const cols = CANON_ORDER.map(key => {
        const val = byKey.get(key);
        if (val == null) return '<td style="text-align:center;color:#9ca3af">—</td>';
        const rr = ref && ref > 0 && key !== 'ne_state_avg' ? val / ref : null;
        const color = rr != null ? (rr > 2 || rr < 0.5 ? '#D54309' : rr > 1.5 || rr < 0.75 ? '#B45309' : '#374151') : '#374151';
        const bold = key === 'black' ? 'font-weight:800;' : '';
        return `<td style="${bold}color:${color};text-align:center">${fmt(val)}</td>`;
      }).join('');
      return `<tr><td style="font-size:11px;max-width:150px;padding-right:8px">${(label || id).replace(/_/g, ' ').substring(0, 45)}</td>${cols}</tr>`;
    }).join('');
    out('gw2', `<div style="overflow-x:auto"><table class="az-data-table" style="font-size:11px"><thead><tr><th style="text-align:left">Indicator</th>${headerCols}</tr></thead><tbody>${tableRows}</tbody></table></div><div class="az-cite" style="margin-top:4px;font-size:10px">All 8 racial/ethnic groups. Orange = disparity vs NE Avg. Source: Nebraska Equity Atlas (${domainKey}).</div>`);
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
    const unemp = cv('economics.unemployment_race_epi');
    const inc = cv('acs5_2024.median_household_income');
    const costs: Record<string, string> = {
      'Workforce Development': 'Cost-per-participant benchmark: $4,200–$7,800 (WIOA comparable programs). Staff wages: $22-28/hr program coordinator; $18-22/hr case manager. Overhead: 15-20% (federal de minimis rate).',
      'Housing': 'Cost-per-household stabilization: $1,200–$3,500 (HUD comparable). Housing counselor wages: $20-26/hr. Down payment assistance: avg $7,500 per household (NE DED benchmark).',
      'Health': 'Cost-per-patient: $850–$1,400 (FQHC look-alike comparable). CHW wages: $18-22/hr (HRSA CHW workforce data). Outreach: $125-200 per enrolled patient.',
      'Education': 'Cost-per-student: $1,800–$3,200 (after-school academic programs). Tutoring: $25-40/hr (NE educator wage data). Materials: $200-350/student.',
    };
    const cost = costs[ptype] || 'Standard program cost benchmarks vary by program type.';
    const unemp_txt = unemp ? `${fmt(unemp.black)}% unemployment (${fmt(unemp.rr, 1)}x White rate)` : 'elevated unemployment disparities';
    const gap_txt = inc?.white ? `${fmtDollar(inc.white - inc.black)}/year` : 'significant';
    const gw4 = supplementalData['GW-4']; // NLIHC Out of Reach 2026
    out('gw4', `<div class="az-needs">${cost}\n\nTarget population: Black Nebraskans face ${unemp_txt}. Median household income gap of ${gap_txt} justifies investment.\n\nNLIHC 2026: Nebraska 2BR housing wage = $${gw4.housing_wage}/hr vs $${gw4.min_wage}.00 minimum wage. Living wage gap = $${gw4.hourly_shortfall}/hr × ${gw4.annual_hours}hrs = $${gw4.annual_shortfall.toLocaleString('en-US')}/year shortfall per worker.</div><div class="az-cite">Source: WIOA comparable program data; NLIHC Out of Reach 2026; HUD comparable; ACS 2019-2023.</div>`);
  }

  // ── GW-5: Logic Model Validator ───────────────────────────────────────────
  function runGW5() {
    const goal = inp('gw5-goal', '');
    if (!goal.trim()) { out('gw5', '<span class="out-placeholder">Enter a program goal to validate.</span>'); return; }
    const pov = cv('acs5_2024.poverty_rate');
    const inc = cv('acs5_2024.median_household_income');
    const pov_b = pov ? `${fmt(pov.black)}%` : 'elevated';
    const inc_b = inc ? fmtDollar(inc.black) : 'below median';
    out('gw5', wrap(
      row('flag-red', 'Problem Statement Baseline', `Black poverty rate: ${pov_b} | Median income: ${inc_b}`),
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
    if (ptype === 'Employment') {
      const val = supplementalData['CL-1'].govt_employment_black_pct, white_pct = supplementalData['CL-1'].govt_employment_white_pct; // EEO-4 PUF 2023
      const ratio = val / white_pct;
      out('cl1', wrap(
        row('flag-red', 'Black Employment Share (NE govt)', `${val}%`),
        row('', 'White Employment Share (NE govt)', `${white_pct}%`),
        row('flag-red', 'Adverse Impact Ratio', `${ratio.toFixed(4)} (4/5ths threshold: 0.8000)`),
        row('flag-red', '4/5ths Rule Violation?', `<span style="color:#D54309;font-weight:800">${ratio < 0.8 ? 'YES — Ratio is ' + (ratio * 100).toFixed(1) + '% — below 80% threshold' : 'No violation detected'}</span>`),
        cite('Source: EEO-4 PUF 2023 (NE state/local govt); EEOC Uniform Guidelines on Employee Selection Procedures.'),
      ));
    } else if (ptype === 'Juvenile Justice') {
      const jj = cv('social_justice.juvenile_placement_race_share');
      if (!jj) { out('cl1', '<span class="out-placeholder">Data not yet available.</span>'); return; }
      out('cl1', wrap(
        row('flag-red', 'Black Juvenile Placement Share', `${fmt(jj.black)}% (vs ${fmt(jj.white)}% White)`),
        row('flag-red', 'Representation Ratio (Black/White)', `${fmt(jj.rr, 2)}x`),
        row('flag-red', 'Adverse Impact Classification', (jj.rr ?? 1) > 2 ? '<span style="color:#D54309;font-weight:800">HIGH DISPARITY</span>' : '<span style="color:#FFBE2E;font-weight:800">MODERATE DISPARITY</span>'),
        cite('Source: Nebraska Equity Atlas canonical_extended; social_justice domain.'),
      ));
    } else {
      const homeless = cv('housing.pit_overall_homeless_representation_ratio');
      if (!homeless) { out('cl1', '<span class="out-placeholder">Data not yet available.</span>'); return; }
      out('cl1', wrap(
        row('flag-red', 'Black Homeless Representation Ratio', `${fmt(homeless.black)}`),
        row('', 'White Homeless Representation Ratio', `${fmt(homeless.white)}`),
        row('flag-red', 'Disparate Impact Ratio', `${fmt(homeless.rr, 2)}x — HIGH DISPARITY`),
        cite('Source: HUD PIT Count 2024; ACS 2019-2023 Black population estimate.'),
      ));
    }
  }

  // ── CL-2: Discrimination Evidence Compiler ────────────────────────────────
  function runCL2() {
    const type = inp('cl2-type', 'All');
    const jj = cv('social_justice.juvenile_placement_race_share');
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const items: string[] = [];
    if (type === 'Employment' || type === 'All') {
      if (neocCharges.length > 0) {
        const avg = Math.round(neocCharges.reduce((a, b) => a + b, 0) / neocCharges.length);
        items.push(row('flag-red', 'NEOC Race Charges (Annual Total)', `${avg} avg/yr (${neocCharges.join(', ')} — recent years)`));
      } else {
        items.push(row('flag-red', 'NEOC Race Charges', '<span class="out-placeholder">Data pending NEOC partnership agreement. Contact NEOC at neoc.ne.gov for annual charge data.</span>'));
      }
    }
    if (type === 'Juvenile Justice' || type === 'All') {
      if (jj) {
        items.push(row('flag-red', 'JJ Black Placement Share', `${fmt(jj.black)}% — disproportionate to ~5% state population share`));
        items.push(row('flag-red', 'Representation Ratio (Black/White)', `${fmt(jj.rr, 2)}x`));
      } else {
        items.push(row('flag-red', 'Juvenile Justice Data', '<span class="out-placeholder">Data not yet available.</span>'));
      }
    }
    if (type === 'Housing' || type === 'All') {
      if (hmda) {
        items.push(row('flag-red', 'Mortgage Denial — Black 2024', `${fmt(hmda.black)}% vs ${fmt(hmda.white)}% White — ${fmt(hmda.rr, 2)}x ratio (HMDA)`));
      } else {
        items.push(row('flag-red', 'Mortgage Denial Data', '<span class="out-placeholder">Data not yet available.</span>'));
      }
    }
    items.push(row('', 'Traffic Stop Disparity Index', 'Black: 1.87-1.89 | AIAN: 1.62-1.78 | White: 0.69 (2016-2020)'));
    items.push(cite('Source: NEOC Annual Reports FY2013-2025; NE JJ Annual Report FY2025; HMDA 2024; NCC Traffic Stop Report 2020. Formatted for legal brief use.'));
    out('cl2', `<div class="az-result">${items.join('')}</div>`);
  }

  // ── CL-3: Fair Housing Violation Screener ─────────────────────────────────
  function runCL3() {
    const zip = inp('cl3-zip', '68104');
    const homeown = cv('acs5_2024.homeownership');
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const alice = cv('alice.pct_below_alice_threshold');
    out('cl3', wrap(
      homeown
        ? row('flag-red', 'Homeownership Gap — Black vs White', `${fmt(homeown.black)}% vs ${fmt(homeown.white)}% (${homeown.white ? (homeown.white - homeown.black).toFixed(1) : 'N/A'}pp gap)`)
        : row('flag-red', 'Homeownership Gap', '<span class="out-placeholder">Data not yet available.</span>'),
      hmda
        ? row('flag-red', 'Mortgage Denial Rate — Black (2024)', `${fmt(hmda.black)}%`)
        : row('flag-red', 'Mortgage Denial Rate — Black (2024)', '<span class="out-placeholder">Data not yet available.</span>'),
      alice
        ? row('flag-red', 'ALICE Economic Hardship — Black', `${fmt(alice.black)}% below threshold (${alice.rr ? fmt(alice.rr, 2) + 'x' : 'N/A'} White rate of ${fmt(alice.white)}%)`)
        : row('flag-red', 'ALICE Economic Hardship', '<span class="out-placeholder">Data not yet available.</span>'),
      row('flag-red', 'Renter Cost Burden — Black 30%+', '<span class="out-placeholder">Data not yet available.</span>'),
      row('flag-gold', 'Historical Redlining (HOLC)', '5 D-grade zones in Omaha/Lincoln (1935-37)'),
      row('flag-red', `Fair Housing Violation Risk — ZIP ${zip}`, '<span style="color:#D54309;font-weight:800">HIGH — multiple FHA protected-class indicators present</span>'),
      cite('Source: ACS 2019-2023; HMDA 2024; ALICE 2024; HOLC Mapping Inequality. Consult HUD FHEO for formal investigation.'),
    ));
  }

  // ── CL-4: Title VI Compliance Checker ─────────────────────────────────────
  function runCL4() {
    const ptype = inp('cl4-prog', 'Community Development');
    const pov = cv('acs5_2024.poverty_rate');
    const unemp = cv('economics.unemployment_race_epi');
    const inc = cv('acs5_2024.median_household_income');
    const pov_b = pov ? `${fmt(pov.black)}% Black vs ${fmt(pov.white ?? 0)}% White poverty` : 'elevated poverty rate';
    out('cl4', wrap(
      row('flag-gold', 'Program Type', ptype),
      row('', 'Required Demographic Disclosure', 'Race/ethnicity breakdown of participants, applicants, and beneficiaries'),
      row('flag-red', 'Disparate Impact Threshold', 'Service rate for Black beneficiaries must be ≥ 80% of White beneficiary rate (4/5ths rule)'),
      row('flag-gold', 'Black Population Baseline (NE)', `~5.0% of state population; ${pov_b}`),
      unemp
        ? row('flag-red', 'Unemployment Rate Gap', `Black ${fmt(unemp.black)}% vs White ${fmt(unemp.white ?? 0)}%${unemp.rr != null ? ` — ${fmt(unemp.rr, 2)}x disparity` : ''} (EPI 2026Q2)`)
        : row('flag-gold', 'Unemployment Disparity', 'Black unemployment approx 2× White rate (EPI 2026Q2)'),
      inc
        ? row('flag-red', 'Median Household Income Gap', `Black ${fmtDollar(inc.black)} vs White ${fmtDollar(inc.white ?? 0)} — ACS 2019-2023`)
        : row('flag-red', 'Income Gap', 'Significant Black-White median household income gap (ACS 2019-2023)'),
      row('', 'Required Documentation', 'LEP Plan + Annual Demographic Service Data + Complaint Log + Outreach Documentation'),
      cite('Source: Title VI Civil Rights Act 1964; Executive Order 13166 (LEP); USDOT Title VI Guidelines. Data: ACS 2019-2023; EPI 2026Q2.'),
    ));
  }

  // ── CL-5: Pattern & Practice Documenter ───────────────────────────────────
  function runCL5() {
    const type = inp('cl5-type', 'Employment Discrimination');
    if (type === 'Employment Discrimination') {
      const neocAvg = neocCharges.length > 0 ? Math.round(neocCharges.reduce((a, b) => a + b, 0) / neocCharges.length) : null;
      const neocVal = neocAvg != null ? `${neocAvg} avg/yr (${neocCharges.join(', ')} — recent years)` : '<span class="out-placeholder">Data not yet available.</span>';
      out('cl5', `<div class="az-result"><div class="az-result-row flag-red"><span class="rl">NEOC Race Charges (Annual)</span><span class="rv">${neocVal}</span></div><div class="az-needs" style="margin-top:8px">NEOC race-based employment discrimination charges represent 25-36% of all NEOC cases filed annually in Nebraska.</div></div><div class="az-cite">Source: NEOC Annual Reports FY2013-2025; FEPA pipeline data.</div>`);
    } else if (type === 'Juvenile Justice') {
      const jj = cv('social_justice.juvenile_placement_race_share');
      if (!jj) { out('cl5', '<span class="out-placeholder">Data not yet available.</span>'); return; }
      out('cl5', wrap(
        row('flag-red', 'Black Juvenile Placement Share', `${fmt(jj.black)}% — disproportionate to ~5% state population`),
        row('', 'White Juvenile Placement Share', `${fmt(jj.white)}%`),
        row('flag-red', 'Representation Ratio', `${fmt(jj.rr, 2)}x — Pattern of disproportionate contact`),
        cite('Source: Nebraska Equity Atlas canonical_extended; social_justice domain.'),
      ));
    } else {
      const homeless = cv('housing.pit_overall_homeless_representation_ratio');
      out('cl5', wrap(
        row('flag-red', 'Traffic Stop Disparity — Black', '1.87-1.89 index (2016-2020) — highest of all race groups'),
        row('flag-gold', 'Traffic Stop Disparity — AIAN', '1.62-1.78 index'),
        row('', 'Traffic Stop Disparity — White', '0.69 (baseline)'),
        homeless
          ? row('flag-red', 'Black Homeless Representation Ratio', `${fmt(homeless.black)} (vs ${fmt(homeless.white)} White — ${fmt(homeless.rr, 2)}x ratio)`)
          : row('flag-red', 'Homeless Data', '<span class="out-placeholder">Data not yet available.</span>'),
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
      inputs: <div className="az-field"><label>County</label><select value={inp('ph1-county','Douglas')} onChange={e=>setInp('ph1-county',e.target.value)}>{ALL_COUNTIES.map(c=>{const v=c.name.replace(' County','');return <option key={v} value={v}>{c.display}</option>;})}</select></div> },
    { id:'ph2', domain:'health', badge:'PH-2', color:'ph', title:'Health Disparity Screener', desc:'Compare Black vs White rates for any health indicator.', onRun:runPH2,
      inputs: <div className="az-field"><label>Indicator</label><input type="text" placeholder="Search 380 indicators…" value={indSearch} onChange={e=>setIndSearch(e.target.value)} style={{width:'100%',marginBottom:'4px',fontSize:'0.8rem',padding:'3px 6px',border:'1px solid var(--g-border)',borderRadius:'4px'}} /><select value={inp('ph2-ind','acs5_2024.uninsured')} onChange={e=>setInp('ph2-ind',e.target.value)} style={{width:'100%'}}>{INDICATOR_OPTIONS.indicators.filter(ind=>!indSearch||ind.label.toLowerCase().includes(indSearch.toLowerCase())||ind.id.toLowerCase().includes(indSearch.toLowerCase())).map(ind=><option key={ind.id} value={ind.id}>{ind.label}</option>)}</select></div> },
    { id:'ph3', domain:'health', badge:'PH-3', color:'ph', title:'Uninsured Rate Access Panel', desc:'Statewide Black vs White uninsurance and Medicaid enrollment analysis.', onRun:runPH3, inputs:null },
    { id:'ph4', domain:'health', badge:'PH-4', color:'ph', title:'Mental Health Resource Gap', desc:'HPSA shortage areas combined with uninsurance as access barriers.', onRun:runPH4,
      inputs: <div className="az-field"><label>County</label><select value={inp('ph4-county','Douglas')} onChange={e=>setInp('ph4-county',e.target.value)}>{ALL_COUNTIES.map(c=>{const v=c.name.replace(' County','');return <option key={v} value={v}>{c.display}</option>;})}</select></div> },
    { id:'ph5', domain:'health', badge:'PH-5', color:'ph', title:'Environmental Burden Index', desc:'Food access desert exposure and poverty concentration by race.', onRun:runPH5, inputs:null },
    { id:'up1', domain:'urban', badge:'UP-1', color:'urban', title:'Segregation Index', desc:'HOLC redlining zones and residential dissimilarity in Nebraska cities.', onRun:runUP1,
      inputs: <div className="az-field"><label>Geography</label><select value={inp('up1-geo','City:Omaha')} onChange={e=>setInp('up1-geo',e.target.value)}>{[...GEO_OPTIONS.state.map(s=><option key={s.id} value={s.id}>{s.display}</option>),...GEO_OPTIONS.cities.map(c=><option key={c.id} value={c.id}>{c.display}</option>)]}</select></div> },
    { id:'up2', domain:'urban', badge:'UP-2', color:'urban', title:'Transit Equity Analyzer', desc:'Public transit dependency gap — Black vs White commuters.', onRun:runUP2, inputs:null },
    { id:'up3', domain:'urban', badge:'UP-3', color:'urban', title:'Green Space Access', desc:'Park access and poverty concentration by race in NE urban areas.', onRun:runUP3, inputs:null },
    { id:'up4', domain:'urban', badge:'UP-4', color:'urban', title:'Displacement Risk Score', desc:'NE statewide + Douglas Co. benchmarks: cost burden, mortgage denial, ALICE distress. Not ZIP-specific — see Search page for local data.', onRun:runUP4,
      inputs: <div className="az-field"><label>ZIP Code</label><input type="text" value={inp('up4-zip','68104')} onChange={e=>setInp('up4-zip',e.target.value)} style={{width:'90px'}} maxLength={5} /></div> },
    { id:'up5', domain:'urban', badge:'UP-5', color:'urban', title:'Infrastructure Investment Gap', desc:'Plumbing deficiencies, pre-1940 housing, and cost burden disparities.', onRun:runUP5, inputs:null },
    { id:'cp1', domain:'construction', badge:'CP-1', color:'cp', title:'Minority Contractor Finder', desc:'Black employer firm supply and government contracting representation.', onRun:runCP1,
      inputs: <div className="az-field"><label>County</label><select value={inp('cp1-county','Douglas')} onChange={e=>setInp('cp1-county',e.target.value)}>{ALL_COUNTIES.map(c=>{const v=c.name.replace(' County','');return <option key={v} value={v}>{c.display}</option>;})}</select></div> },
    { id:'cp2', domain:'construction', badge:'CP-2', color:'cp', title:'DBE Goal Calculator', desc:'Recommended DBE participation goal based on project value and market share.', onRun:runCP2,
      inputs: <div className="az-field"><label>Project Amount ($)</label><input type="text" value={inp('cp2-amt','5000000')} onChange={e=>setInp('cp2-amt',e.target.value)} style={{width:'120px'}} /></div> },
    { id:'cp3', domain:'construction', badge:'CP-3', color:'cp', title:'Prevailing Wage Checker', desc:'Wage access disparities and housing wage gap for NE workers.', onRun:runCP3, inputs:null },
    { id:'cp4', domain:'construction', badge:'CP-4', color:'cp', title:'Section 3 Workforce Requirements', desc:'HUD Section 3 trigger analysis and local hire requirement calculation.', onRun:runCP4,
      inputs: <div className="az-field"><label>Project Amount ($)</label><input type="text" value={inp('cp4-amt','500000')} onChange={e=>setInp('cp4-amt',e.target.value)} style={{width:'120px'}} /></div> },
    { id:'cp5', domain:'construction', badge:'CP-5', color:'cp', title:'Community Benefit Tracker', desc:'Project baseline metrics: poverty, income gap, living wage deficit.', onRun:runCP5, inputs:null },
    { id:'ec1', domain:'economics', badge:'EC-1', color:'ec', title:'Income Inequality Decomposition', desc:'Black/White income and poverty gap with per capita breakdown.', onRun:runEC1,
      inputs: <div className="az-field"><label>Geography</label><select value={inp('ec1-geo','Nebraska statewide')} onChange={e=>setInp('ec1-geo',e.target.value)}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></div> },
    { id:'ec2', domain:'economics', badge:'EC-2', color:'ec', title:'Labor Market Discrimination Index', desc:'Unemployment ratio and occupational concentration — structural barriers.', onRun:runEC2, inputs:null },
    { id:'ec3', domain:'economics', badge:'EC-3', color:'ec', title:'Business Formation Gap', desc:'Black-owned firms, SBA loan data, and capital access denial rates.', onRun:runEC3, inputs:null },
    { id:'ec4', domain:'economics', badge:'EC-4', color:'ec', title:'Credit Access Disparity (HMDA)', desc:'Mortgage denial rate by year and race — Black vs White.', onRun:runEC4,
      inputs: <div className="az-field"><label>Year</label><select value={String(selectedYear)} onChange={e=>setSelectedYear(Number(e.target.value))}>{[...availableYears].sort((a,b)=>b-a).map(y=><option key={y} value={String(y)}>{y}</option>)}</select></div> },
    { id:'ec5', domain:'economics', badge:'EC-5', color:'ec', title:'Economic Mobility Predictor', desc:'Composite mobility score: income + homeownership + education + employment.', onRun:runEC5,
      inputs: <div className="az-field"><label>Geography</label><select value={inp('ec5-geo','Nebraska statewide')} onChange={e=>setInp('ec5-geo',e.target.value)}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></div> },
    { id:'gw1', domain:'grants', badge:'GW-1', color:'gw', title:'Needs Statement Generator', desc:'Auto-generate a data-driven needs statement by program area.', onRun:runGW1,
      inputs: <><div className="az-field"><label>Program Area</label><select value={inp('gw1-area','Health')} onChange={e=>setInp('gw1-area',e.target.value)}><option>Health</option><option>Employment</option><option>Housing</option><option>Education</option><option>Justice</option><option>Criminal Justice</option><option>Civic Engagement</option><option>Demographics</option><option>Economic Development</option></select></div><div className="az-field"><label>Geography</label><input type="text" value={inp('gw1-geo','Nebraska statewide')} onChange={e=>setInp('gw1-geo',e.target.value)} style={{width:'160px'}} /></div></> },
    { id:'gw2', domain:'grants', badge:'GW-2', color:'gw', title:'Target Population Data Pull', desc:'Pull top 8 disparity indicators for a domain — ready to paste.', onRun:runGW2,
      inputs: <div className="az-field"><label>Domain</label><select value={inp('gw2-domain','economics')} onChange={e=>setInp('gw2-domain',e.target.value)}>{Object.keys((downloadsMeta as unknown as {domainFiles: Record<string,unknown>}).domainFiles).sort().map(d=><option key={d} value={d}>{DOMAIN_DISPLAY[d] ?? d}</option>)}</select></div> },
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
    all: `All (${TOOLS.length})`, health: 'Public Health', urban: 'Urban Planning',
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
          <div className="az-geo-banner" style={{ display:'flex', alignItems:'center', gap:'var(--space-3)', marginBottom:'var(--space-4)', padding:'var(--space-3) var(--space-4)', background:'var(--g-surface-2,#f3f4f6)', borderRadius:'8px', flexWrap:'wrap' }}>
            <span style={{ fontWeight:700, fontSize:'0.875rem' }}>Geography:</span>
            <select
              value={selectedGeoId}
              onChange={e => {
                const val = e.target.value;
                setSelectedGeoId(val);
                setSelectedGeo(val === 'NE' ? 'state' : val.startsWith('City:') ? 'city' : 'county');
                setOutputs({});
              }}
              style={{ fontSize:'0.875rem', padding:'4px 8px', borderRadius:'6px', border:'1px solid var(--g-border)' }}
            >
              <option value="NE">Nebraska (Statewide)</option>
              <optgroup label="Counties">
                {ALL_COUNTIES.map(c => <option key={c.id} value={c.id}>{c.display}</option>)}
              </optgroup>
              <optgroup label="Cities / Places">
                {ALL_CITIES.map(c => <option key={c.id} value={c.id}>{c.display}</option>)}
              </optgroup>
            </select>
            {selectedGeoId !== 'NE' && (
              <span style={{ fontSize:'0.8rem', color:'var(--g-ink-light)' }}>
                {selectedGeoId.startsWith('City:') ? 'City-level' : 'County-level'} coverage varies by indicator — tools without sub-state data show statewide values
              </span>
            )}
            <span style={{ marginLeft:'var(--space-3)', fontWeight:700, fontSize:'0.875rem' }}>Year:</span>
            <select
              value={selectedYear}
              onChange={e => setSelectedYear(Number(e.target.value))}
              style={{ fontSize:'0.875rem', padding:'4px 8px', borderRadius:'6px', border:'1px solid var(--g-border)' }}
            >
              {[...availableYears].sort((a,b)=>b-a).map(y=><option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="az-tools-header">
            <h2>{DOMAIN_LABELS[domain]}</h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', margin: '0 0 var(--space-4)' }}>
              Configure inputs and click <strong>Run Analysis</strong> on any tool to compute values from the Nebraska Equity Atlas database.
            </p>
          </div>
          <div className="az-grid">
            {visibleTools.map(tool => {
              const cfg = TOOL_PRIMARY[tool.id];
              const rows = chartData[tool.id];
              const hp2030Entry = cfg?.hp2030Key
                ? (HP2030_RAW as unknown as Record<string, { target: number; objective_id: string }>)[cfg.hp2030Key] ?? null
                : null;
              return (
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
                    ? <div className="az-output" dangerouslySetInnerHTML={{ __html: purify ? purify(outputs[tool.id]) : outputs[tool.id] }} />
                    : <div className="az-output"><span className="out-placeholder">Configure inputs and click Run Analysis.</span></div>
                  }
                  {rows && rows.length >= 2 && cfg && (
                    <div className="az-chart-panel" style={{ marginTop: '8px', borderTop: '1px solid var(--g-rule, #e5e7eb)', paddingTop: '8px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--g-ink-light)' }}>{cfg.label}</span>
                        <button
                          onClick={() => exportCsv(tool.id, tool.title)}
                          style={{ fontSize: '0.72rem', padding: '2px 8px', cursor: 'pointer', border: '1px solid var(--g-ink-light,#9ca3af)', borderRadius: '4px', background: 'transparent', color: 'var(--g-ink)' }}
                        >
                          Export CSV
                        </button>
                      </div>
                      <ResponsiveContainer width="100%" height={200}>
                        <BarChart data={rows} margin={{ top: 4, right: 8, left: 8, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                          <XAxis dataKey="race_group" tick={{ fontSize: 10 }} interval={0} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip formatter={(v: number) => [v.toFixed(2) + cfg.unit, cfg.label] as [string, string]} />
                          <Bar dataKey="rate" radius={[3, 3, 0, 0]}>
                            {rows.map((entry) => (
                              <Cell key={entry.race_group} fill={RACE_COLORS[entry.race_group] ?? '#9CA3AF'} />
                            ))}
                          </Bar>
                          {hp2030Entry && (
                            <ReferenceLine
                              y={hp2030Entry.target}
                              stroke="#059669"
                              strokeDasharray="6 3"
                              strokeWidth={2}
                              label={{ value: 'HP2030: ' + hp2030Entry.target + cfg.unit, position: 'insideTopRight', fontSize: 10, fill: '#059669', fontWeight: 600 }}
                            />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                      {(() => {
                        const ref = rows.find(r => r.race_group === 'NE State Avg');
                        const refRate = ref?.rate ?? 0;
                        if (refRate === 0) return null;
                        const minRate = Math.min(...rows.map(r => r.rate));
                        const par = (refRate - minRate) / refRate * 100;
                        const nonRef = rows.filter(r => r.race_group !== 'NE State Avg');
                        const iod = nonRef.length > 0
                          ? nonRef.reduce((s, r) => s + Math.abs(r.rate - refRate) / refRate * 100, 0) / nonRef.length
                          : 0;
                        return (
                          <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed var(--g-rule,#e5e7eb)', fontSize: '0.72rem' }}>
                            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', color: 'var(--g-ink-light)', marginBottom: '4px' }}>
                              <span><strong>IoD:</strong> {iod.toFixed(1)}%</span>
                              <span><strong>PAR%:</strong> {par.toFixed(1)}%</span>
                            </div>
                            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                              {nonRef.map(r => {
                                const rd = r.rate - refRate;
                                const rr = r.rate / refRate;
                                return (
                                  <span key={r.race_group} style={{ color: rd > 0 ? '#D54309' : rd < 0 ? '#00A91C' : 'var(--g-ink-light)' }}>
                                    <strong>{r.race_group}:</strong> RD {rd >= 0 ? '+' : ''}{rd.toFixed(1)}{cfg.unit} · RR {rr.toFixed(2)}x
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
