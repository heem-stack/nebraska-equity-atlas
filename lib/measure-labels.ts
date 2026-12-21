/**
 * Reader labels for source measure codes whose names are field abbreviations, not words (R1: labels are readable in full).
 * /results shows a measure's label when an indicator has several (its "Showing: ..." line and the variant list); without
 * an entry here those lines fell back to the code title-cased ("Tot Envpoll Risk", "Sr Tc").
 *
 * Today these are the Environmental Health indicators (public/data/geo_indicators_environmental_health.json). The meanings
 * come from each code's name and the indicator's own title (air pollution, urban tree canopy, lead exposure by the age of
 * housing, urban heat, toxic flood risk); the data owner should confirm the wording of the less obvious ones
 * (tree canopy "sr"/"kid" groups, the housing age groups, the flood and heat bands).
 */

const EXACT: Record<string, string> = {
  tot_envpoll_risk: 'Overall pollution risk',
  tot_cancer_risk: 'Cancer risk from air pollution',
  tot_resp_risk: 'Respiratory risk from air pollution',
  avg_tc: 'Average tree canopy cover',
  sr_tc: 'Tree canopy cover for seniors',
  kid_tc: 'Tree canopy cover for children',
};

const AREA: Record<string, string> = { a: 'all areas', r: 'rural areas', u: 'urban areas' };

/** The reader label for a measure code listed above, or null when the code is not one of them. */
export function knownMeasureLabel(measure: string | undefined): string | null {
  if (!measure) return null;
  const exact = EXACT[measure];
  if (exact) return exact;
  let m = measure.match(/^([NP])_builtyr_cat(\d+)$/i);
  if (m) return m[1].toUpperCase() === 'N' ? `Homes in built-year group ${m[2]} (count)` : `Share of homes in built-year group ${m[2]}`;
  m = measure.match(/^num_in_at_flood_risk__at_flood_risk_(\d+)__ur20_([aru])$/i);
  if (m) return `People at flood-risk level ${m[1]}, ${AREA[m[2].toLowerCase()]}`;
  m = measure.match(/^num_in_uhi_band__UHI_Band_(\d+)$/i);
  if (m) return `People in urban heat band ${m[1]}`;
  return null;
}
