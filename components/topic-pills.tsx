import domainsMetaRaw from '@/public/data/domains_meta.json';

type DomainMeta = { domain: string; indicator_count: number };
const domainsMeta = domainsMetaRaw as DomainMeta[];

function domainToLabel(domain: string) {
  return domain
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export default function TopicPills() {
  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {domainsMeta.map((d) => (
          <a
            key={d.domain}
            href={`/search?topic=${d.domain}`}
            className={`topic-pill topic-pill--${d.domain}`}
          >
            {domainToLabel(d.domain)}
          </a>
        ))}
      </div>
    </div>
  );
}
