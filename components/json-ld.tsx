interface JsonLdProps {
  data: Record<string, unknown>;
}

export default function JsonLd({ data }: JsonLdProps) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

interface BreadcrumbItem {
  name: string;
  url: string;
}

export function breadcrumbJsonLd(items: BreadcrumbItem[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

interface DatasetJsonLdOptions {
  name: string;
  description: string;
  url: string;
  keywords: string[];
  domain?: string;
}

export function datasetJsonLd(opts: DatasetJsonLdOptions): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: opts.name,
    description: opts.description,
    url: opts.url,
    keywords: opts.keywords,
    ...(opts.domain ? { about: opts.domain } : {}),
    creator: {
      '@id': 'https://neequityatlas.com/#organization',
    },
    includedInDataCatalog: {
      '@id': 'https://neequityatlas.com/#datacatalog',
    },
    spatialCoverage: 'Nebraska, United States',
    temporalCoverage: '2015/2024',
    isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/',
  };
}
