const TOPICS = [
  { label: 'Economics', slug: 'economics' },
  { label: 'Health', slug: 'health' },
  { label: 'Education', slug: 'education' },
  { label: 'Housing', slug: 'housing' },
  { label: 'Social Justice', slug: 'social_justice' },
  { label: 'Population', slug: 'population' },
  { label: 'Civic', slug: 'civic' },
];

export default function TopicPills() {
  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {TOPICS.map((t) => (
          <a
            key={t.slug}
            href={`/search?topic=${t.slug}`}
            className={`topic-pill topic-pill--${t.slug}`}
          >
            {t.label}
          </a>
        ))}
      </div>
    </div>
  );
}
