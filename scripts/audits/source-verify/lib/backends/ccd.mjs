// source-verify / lib / backends / ccd.mjs   (Wave 2B, nces-ccd: nea_edu_edfacts_chronic_absent_pct_by_race_derived)
// NOT reached in this release. The series is EDFacts chronic-absence counts (ED Data Express zips) divided by CCD membership of the same group and schools, pooled to state / county / place /
// ZIP through the school directory. Re-deriving it needs the two parsers and the directory join that the ed-edfacts-nde-osep school-based families also need (see edfacts.mjs); its cells stay
// UNVERIFIABLE with the manifest reason. Plan: wave2b-edfacts.md section "Not reached".
export async function run(ctx) { ctx.log('ccd: not reached in this release (school-based EDFacts/CCD pools need the directory join); cells stay UNVERIFIABLE'); }
