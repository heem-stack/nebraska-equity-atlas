import fs from 'node:fs';
import path from 'node:path';
import { MetadataRoute } from 'next';
import {
  CITY_DATA_FILES,
  COUNTY_DATA_FILES,
  SITE_URL,
  ZIP_DATA_FILES,
  getCities,
  getCounties,
  getZips,
  lastModified,
} from '@/lib/seo-geo';

// Built once at deploy time. lastModified comes from git history of the files behind each page,
// not a hand-typed date, and a route is only listed if its page file exists.
export const dynamic = 'force-static';

type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly';

interface StaticRoute {
  route: string; // '' for home
  priority: number;
  changeFrequency: Freq;
  extraFiles?: string[];
}

const STATIC_ROUTES: StaticRoute[] = [
  { route: '', priority: 1.0, changeFrequency: 'weekly' },
  { route: 'search', priority: 0.95, changeFrequency: 'weekly' },
  { route: 'results', priority: 0.9, changeFrequency: 'weekly' },
  { route: 'nebraska', priority: 0.9, changeFrequency: 'monthly', extraFiles: [...COUNTY_DATA_FILES, ...CITY_DATA_FILES, ...ZIP_DATA_FILES] },
  { route: 'analyze', priority: 0.85, changeFrequency: 'weekly' },
  { route: 'analyze/health', priority: 0.85, changeFrequency: 'weekly' },
  { route: 'analyze/education', priority: 0.85, changeFrequency: 'weekly' },
  { route: 'analyze/employment', priority: 0.85, changeFrequency: 'weekly' },
  { route: 'analyze/economics', priority: 0.85, changeFrequency: 'weekly' },
  { route: 'analyze/housing', priority: 0.85, changeFrequency: 'weekly' },
  { route: 'analyze/demographics', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/health-insurance', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/justice', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/social-services', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/child-family-welfare', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/workforce-development', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/civic', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/civic-expansion', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/environmental-health', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/infrastructure', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/geographic-spatial', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/policy-legislation', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/forecasting', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/index', priority: 0.8, changeFrequency: 'weekly' },
  { route: 'analyze/compare', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'analyze/trends', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'downloads', priority: 0.85, changeFrequency: 'monthly' },
  { route: 'legislation', priority: 0.75, changeFrequency: 'weekly' },
  { route: 'budget', priority: 0.7, changeFrequency: 'monthly' },
  { route: 'cna', priority: 0.65, changeFrequency: 'monthly' },
  { route: 'grant-builder', priority: 0.65, changeFrequency: 'monthly' },
  { route: 'methodology', priority: 0.7, changeFrequency: 'monthly' },
  { route: 'help', priority: 0.5, changeFrequency: 'monthly' },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = [];

  for (const r of STATIC_ROUTES) {
    const pageFile = path.posix.join('app', r.route, 'page.tsx');
    if (!fs.existsSync(path.join(process.cwd(), pageFile))) continue;
    entries.push({
      url: r.route ? `${SITE_URL}/${r.route}` : SITE_URL,
      lastModified: lastModified([pageFile, ...(r.extraFiles ?? [])]),
      changeFrequency: r.changeFrequency,
      priority: r.priority,
    });
  }

  const geoCode = ['app/nebraska/[slug]/page.tsx', 'lib/seo-geo.ts'];
  const countyDate = lastModified([...COUNTY_DATA_FILES, ...geoCode]);
  for (const c of getCounties()) {
    entries.push({ url: `${SITE_URL}${c.path}`, lastModified: countyDate, changeFrequency: 'yearly', priority: 0.7 });
  }
  const cityDate = lastModified([...CITY_DATA_FILES, ...geoCode]);
  for (const c of getCities()) {
    entries.push({ url: `${SITE_URL}${c.path}`, lastModified: cityDate, changeFrequency: 'yearly', priority: 0.6 });
  }

  const zipDate = lastModified([...ZIP_DATA_FILES, ...geoCode]);
  for (const z of getZips()) {
    entries.push({ url: `${SITE_URL}${z.path}`, lastModified: zipDate, changeFrequency: 'yearly', priority: 0.5 });
  }

  return entries;
}
