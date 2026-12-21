import { MetadataRoute } from 'next';

const SITE = 'https://neequityatlas.com';

// A specific user-agent group replaces the "*" group, so each one repeats the full rule set.
// /_next/static/ and /_next/image must stay crawlable: Googlebot needs the JS/CSS bundles
// there to render this client-heavy app, and blocking all of /_next/ hides the rendered content.
const ALLOW = ['/', '/_next/static/', '/_next/image'];
const DISALLOW = ['/api/', '/_next/'];

const NAMED_CRAWLERS = [
  'Googlebot',
  'Google-Extended',
  'bingbot',
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Applebot',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: ALLOW, disallow: DISALLOW },
      ...NAMED_CRAWLERS.map((userAgent) => ({ userAgent, allow: ALLOW, disallow: DISALLOW })),
    ],
    sitemap: `${SITE}/sitemap.xml`,
  };
}
