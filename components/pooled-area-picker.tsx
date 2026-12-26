import { POOLED_AREAS, POOLED_AREA_GROUP_LABEL, POOLED_AREA_NOT_RANKED, pooledAreaHref } from '@/lib/pooled-areas';

/**
 * Offers the pooled rural / urban areas (shard level 'region') as a geography on /results, and nowhere else: not on Compare, not in rankings.
 * A closed disclosure so the page still reads as a place page and the data stays above the fold (the current area, when one is shown, is already in the heading and is
 * marked in the list). Plain links, so it works without script.
 */
export default function PooledAreaPicker({ current }: { current: string | null }) {
  const counties = POOLED_AREAS.filter((a) => a.basis === 'county');
  const tracts = POOLED_AREAS.filter((a) => a.basis === 'tract');
  const group = (title: string, items: typeof POOLED_AREAS) => (
    <div style={{ marginTop: '0.75rem' }}>
      <p style={{ margin: '0 0 0.25rem', fontSize: '0.8125rem', fontWeight: 700, color: '#162E51' }}>{title}</p>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', columnGap: '1.5rem' }}>
        {items.map((a) => (
          <li key={a.key} style={{ margin: 0 }}>
            <a
              className="pooled-area-link"
              href={pooledAreaHref(a.key)}
              aria-current={a.key === current ? 'page' : undefined}
              style={{ display: 'inline-block', padding: '0.375rem 0', minHeight: '1.75rem', color: '#005EA2', fontWeight: a.key === current ? 700 : 400, textDecoration: 'underline' }}
            >
              {a.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <details
      data-testid="pooled-area-picker"
      style={{ margin: '0 0 1rem', border: '1px solid #DFE1E2', borderRadius: '4px', padding: '0.625rem 0.875rem', backgroundColor: '#FFFFFF' }}
    >
      <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#162E51' }}>{POOLED_AREA_GROUP_LABEL}</summary>
      <p style={{ margin: '0.5rem 0 0', fontSize: '0.875rem', color: '#565C65' }}>
        Several counties (or census tracts) combined into one area, for the rural and urban pictures that single counties are too small to give. {POOLED_AREA_NOT_RANKED}
      </p>
      {group('Pooled from whole counties', counties)}
      {group('Pooled from census tracts', tracts)}
    </details>
  );
}
