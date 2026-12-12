import { MetadataRoute } from 'next';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = 'https://neequityatlas.com';
  const dataUpdate = new Date('2024-12-01');
  const weeklyUpdate = new Date('2024-12-01');

  return [
    {
      url: base,
      lastModified: weeklyUpdate,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    {
      url: `${base}/search`,
      lastModified: weeklyUpdate,
      changeFrequency: 'weekly',
      priority: 0.95,
    },
    {
      url: `${base}/results`,
      lastModified: weeklyUpdate,
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${base}/analyze`,
      lastModified: weeklyUpdate,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    {
      url: `${base}/analyze/health`,
      lastModified: dataUpdate,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    {
      url: `${base}/analyze/education`,
      lastModified: dataUpdate,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    {
      url: `${base}/analyze/employment`,
      lastModified: dataUpdate,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    {
      url: `${base}/analyze/index`,
      lastModified: dataUpdate,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${base}/analyze/compare`,
      lastModified: dataUpdate,
      changeFrequency: 'weekly',
      priority: 0.75,
    },
    {
      url: `${base}/analyze/trends`,
      lastModified: dataUpdate,
      changeFrequency: 'weekly',
      priority: 0.75,
    },
    {
      url: `${base}/downloads`,
      lastModified: dataUpdate,
      changeFrequency: 'monthly',
      priority: 0.85,
    },
    {
      url: `${base}/legislation`,
      lastModified: weeklyUpdate,
      changeFrequency: 'weekly',
      priority: 0.75,
    },
    {
      url: `${base}/grant-builder`,
      lastModified: dataUpdate,
      changeFrequency: 'monthly',
      priority: 0.65,
    },
    {
      url: `${base}/help`,
      lastModified: dataUpdate,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
  ];
}
