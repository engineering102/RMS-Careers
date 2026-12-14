import type { MetadataRoute } from 'next';
import { legalPolicies } from '@/lib/data/legal-content';

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = 'https://www.rms-careers.com';
  const currentDate = new Date();

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: baseUrl, lastModified: currentDate, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${baseUrl}/login`, lastModified: currentDate, changeFrequency: 'monthly', priority: 0.5 }
  ];

  const legalRoutes: MetadataRoute.Sitemap = legalPolicies.map((policy) => ({
    url: `${baseUrl}/legal/${policy.slug}`,
    lastModified: currentDate,
    changeFrequency: 'yearly',
    priority: 0.3
  }));

  return [...staticRoutes, ...legalRoutes];
}
