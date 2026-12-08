import Link from 'next/link';

interface Crumb {
  label: string;
  href?: string;
}

export default function Breadcrumb({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <div className="breadcrumb__inner">
        {crumbs.map((crumb, i) => (
          <span key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {i > 0 && <span className="breadcrumb__sep">/</span>}
            {crumb.href ? (
              <Link href={crumb.href} className="breadcrumb__link">{crumb.label}</Link>
            ) : (
              <span className="breadcrumb__current">{crumb.label}</span>
            )}
          </span>
        ))}
      </div>
    </nav>
  );
}
