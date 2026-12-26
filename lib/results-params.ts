/**
 * The /results query parameters as the server page reads them. Next hands a repeated parameter (?geo=a&geo=b) to a page as a string[], not a
 * string, and the page used to call geo.toUpperCase() / geos.split() on it, so the body threw (dev: the raw message; production: the generic
 * "Something went wrong" shell). Every parameter is normalised to a string here, once, for both the page and generateMetadata.
 *
 * Rule for the place: a repeated geo is ambiguous, so it is never resolved and never reduced to its first value. It becomes the text
 * "a | b": a value that no place matches (the bar is outside the characters isKnownGeo accepts, so "Omaha" + "NE" cannot join into the valid name
 * "Omaha,NE"), which gives the honest "We could not find that place" state and a generic, noindex title. Lists (geos, races, domains) are
 * comma lists already, so repeats join with commas. A repeated geoType or fundingProgram is ambiguous and ignored.
 */
export type RawParam = string | string[] | undefined;

export interface ResultsSearchParams {
  geo?: RawParam;
  geos?: RawParam;
  races?: RawParam;
  domains?: RawParam;
  geoType?: RawParam;
  fundingProgram?: RawParam;
}

export interface ResultsParams {
  geo: string;
  geos: string;
  races: string;
  domains: string;
  geoType: string;
  fundingProgram: string;
}

const single = (v: RawParam): string => (Array.isArray(v) ? (v.length === 1 ? String(v[0] ?? '') : v.length === 0 ? '' : v.map(String).join(' | ')) : typeof v === 'string' ? v : '');
const list = (v: RawParam): string => (Array.isArray(v) ? v.map(String).join(',') : typeof v === 'string' ? v : '');
const ignoredWhenRepeated = (v: RawParam): string => (Array.isArray(v) ? (v.length === 1 ? String(v[0] ?? '') : '') : typeof v === 'string' ? v : '');

export function normalizeResultsParams(sp: ResultsSearchParams | null | undefined): ResultsParams {
  const p = sp ?? {};
  return {
    geo: single(p.geo),
    geos: list(p.geos),
    races: list(p.races),
    domains: list(p.domains),
    geoType: ignoredWhenRepeated(p.geoType),
    fundingProgram: ignoredWhenRepeated(p.fundingProgram),
  };
}
