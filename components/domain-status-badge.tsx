import { getDomainCatalog } from '@/lib/canonical/domains';

/**
 * Shows a "Partial coverage" marker next to a domain's name when domains_meta.json (surfaced
 * through lib/canonical/domains.ts's getDomainCatalog()) reports status !== 'active'. Until
 * now this field existed in the data but was never rendered anywhere, so a user filtering by
 * e.g. "Economics" had no way to know that domain's data collection is still in progress.
 */
export default function DomainStatusBadge({ domain }: { domain: string }) {
  const entry = getDomainCatalog().find((d) => d.slug === domain);
  if (!entry || entry.status === 'active') return null;

  const label = entry.status === 'partial' ? 'Partial coverage' : 'Inactive';
  const color = entry.status === 'partial' ? '#C05600' : '#71767A';

  return (
    <span
      title={
        entry.status === 'partial'
          ? 'This domain’s data collection is still in progress — some indicators, geographies, or years may be missing.'
          : 'This domain is not currently collecting new data.'
      }
      style={{
        display: 'inline-block',
        marginLeft: '0.375rem',
        padding: '0.0625rem 0.375rem',
        fontSize: '0.625rem',
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '0.03em',
        borderRadius: '2px',
        border: `1px solid ${color}`,
        color,
        backgroundColor: '#FFFFFF',
        verticalAlign: 'middle',
      }}
    >
      {label}
    </span>
  );
}
