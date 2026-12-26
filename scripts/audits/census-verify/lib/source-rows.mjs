/**
 * census-verify / lib / source-rows.mjs (pure): level, race and year of a SOURCE row of public/data/geo_indicators_*.json across the generators' schemas.
 */
export const levelOf = (r) => {
  const id = String(r.geography_id ?? r.geo_id ?? r.geo_code_long ?? '');
  if (id === 'NE') return 'state';
  const lv = String(r.geography_level ?? r.geo_type ?? r.level ?? '').toLowerCase();
  if (/^city:/i.test(id) || /place|city/.test(lv)) return 'place';
  if (/zcta|zip/.test(lv)) return 'zcta';
  if (/tract/.test(lv) || /^31\d{9}$/.test(id)) return 'tract';
  if (/county/.test(lv) || /^31\d{3}$/.test(id)) return 'county';
  if (/state/.test(lv) || id === '31' || /nebraska/i.test(id)) return 'state';
  if (/^(68|69)\d{3}$/.test(id)) return 'zcta';
  return null;
};
export const RACE_LABELS = [[/^(total|all|all races|overall|nebraska state average|state average)$/i, 'all'], [/people of colou?r|persons of colou?r|non-?white/i, 'people_of_color'], [/white.*(not|non)[- ]?hispanic|non-?hispanic white|white nh|white \(nh\)/i, 'white'], [/black.*(not|non)[- ]?hispanic|non-?hispanic black/i, 'black'], [/hispanic|latino/i, 'hispanic'], [/two or more|multi/i, 'multiracial'], [/native hawaiian|pacific|^nhpi$/i, 'nhpi'], [/american indian|native american|alaska native|^aian$|^native$/i, 'aian'], [/^asian/i, 'asian'], [/black|african/i, 'black'], [/^white/i, 'white'], [/some other|^other/i, 'other']];
/** legacy two-digit raceth codes (geo_city_data.json / geo_indicators_*_allrace*.json): 00 total, 01 White, 02 Black, 03 Hispanic/Latino, 04 Asian, 05 AIAN, 06 NHPI, 07 multiracial (geo_city_data) or people of color (economics r1) - the label is read first, the code only for rows with no label. */
export const RACE_CODES = { '00': 'all' };
/** race_group of a source row, or null when it cannot be derived (the row is then skipped and counted, never defaulted to 'all'). */
export const raceOf = (r) => {
  const rg = r.race_group ?? r.race ?? null;
  if (rg !== null && rg !== undefined && rg !== '') { if (rg === 'total') return 'all'; if (/^[a-z_]+$/.test(String(rg))) return rg; for (const [rx, v] of RACE_LABELS) if (rx.test(String(rg))) return v; return null; }
  const lab = r.raceth_label ?? r.race_label ?? r.race_name ?? r.race_ethnicity ?? null;
  if (lab) { for (const [rx, v] of RACE_LABELS) if (rx.test(String(lab))) return v; return null; }
  if (r.raceth !== undefined && r.raceth !== null && RACE_CODES[String(r.raceth)]) return RACE_CODES[String(r.raceth)];
  // a row with no race field at all is an all-race row only when the file carries no race columns whatsoever
  return Object.keys(r).some((k) => /^race|raceth/i.test(k)) ? null : 'all';
};
export const yearOf = (y) => { const m = String(y ?? '').match(/(\d{4})\D*$/); return m ? m[1] : null; };

