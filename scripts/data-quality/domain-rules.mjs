/**
 * Canonical subject domain per indicator id -- ONE list for the registry (docs/data-standard.md section 3).
 *
 * Canonical domains: economics, workforce, education, health, health_insurance, housing, infrastructure, demographics, civic,
 * criminal_justice, social_justice, social_services, child_family_welfare, environmental_health. (`justice` is NOT a domain: it is
 * `criminal_justice`. `other`, `zcta`, `geographic` are not subject domains and are resolved by the rules below; 'other'/'zcta' remain only
 * for ids no rule recognises, which the validator reports.)
 *
 * Resolution order: (1) registry-overrides.json `domain` for the id, (2) raw domain alias (justice -> criminal_justice), (3) for raw domains
 * other/zcta/geographic: the first matching rule below, on the id and label. A raw domain that is already a subject domain is kept.
 */
export const NON_SUBJECT = new Set(['other', 'zcta', 'geographic', 'all', '']);

// FORCE rules decide the domain for these ids whatever file tag they carry (the same measure must not sit under two domains: results-ux-review
// found 18 labels in 2+ domains). Matched on the id only. First match wins; a registry-overrides `domain` still beats them.
const FORCE = [
  [/(^|_)(algebra[12]|biology|calculus|chemistry|computer_science|geometry|physics|advanced_math|ap|dual)_enrollment$|^gifted_talented$/, 'education'],
  [/school_poverty|(^|_|\.)(oos|oss)_suspension|specialed_oss|expulsion_rate|expulsion_no_ed|iss_suspension|grade_retention/, 'education'],
  [/bachelor|graduate_degree/, 'education'],
  [/unemploy|labor_force|employment_population|employment_to_population|quarterly_employment|qwi_avg_employment|qwi_employment|qwi_hires|qwi_separations|qwi_turnover|^WF00[1-4]$/, 'workforce'],
  [/homeownership|mortgage_denial|housing_burden|hmda|owner_occupancy|median_gross_rent|median_home_value/, 'housing'],
  [/poverty|^(SS00[12]|WF005)$/, 'economics'],
  [/total_population|racial_composition|foreign_born|nativity|nebraska_total/, 'demographics'],
  [/incarceration|prison|juvenile_placement|(^|_)jail/, 'criminal_justice'],
  [/sahie|uninsured/, 'health_insurance'],
];

const RULES = [
  [/^social_justice\./, 'social_justice'],
  [/^population\./, 'demographics'],
  [/^education\./, 'education'],
  [/^housing\./, 'housing'],
  [/^health\.(sahie|medicaid)/, 'health_insurance'],
  [/^health\./, 'health'],
  [/^economics\.(hmda|abs|unemployment)/, 'economics'],
  [/^economics\.acs_ne_(housing|owner|renter)/, 'housing'],
  [/^economics\./, 'economics'],
  [/broadband|internet/, 'infrastructure'],
  [/^coi30_|childcare/, 'child_family_welfare'],
  [/^acs_(edu|bachelor)|bachelor|hs_graduation|graduation/, 'education'],
  [/homeownership|renter|owner_occupancy|median_gross_rent|code_violation|housing|moved_in/, 'housing'],
  [/car_access|vehicle/, 'infrastructure'],
  [/snap|food/, 'social_services'],
  [/unemploy|automation|future_ready|job_and_wage|workforce|disconnected_youth/, 'workforce'],
  [/income|poverty|wealth|business_ownership|fdic|bank_office|inequality/, 'economics'],
  [/prevalence|obesity|no_leisure|poor_sleep|smoking|copd|asthma|cancer|stroke|blood_pressure|diabetes|heart/, 'health'],
  [/population|race_ethnicity|racial_composition|diversity|median_age|people_of_color|generation_gap|nativity/, 'demographics'],
];

export function canonDomain(id, entry, overrideDomain) {
  if (overrideDomain) return overrideDomain;
  for (const [re, dom] of FORCE) if (re.test(id)) return dom;
  let d = entry?.domain ?? 'other';
  if (d === 'justice') return 'criminal_justice';
  if (!NON_SUBJECT.has(d)) return d;
  const hay = `${id} ${String(entry?.label ?? '').toLowerCase()}`;
  for (const [re, dom] of RULES) if (re.test(id) || re.test(hay)) return dom;
  return d;
}
