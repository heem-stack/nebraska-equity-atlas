import type { ReactNode } from 'react';
import Link from 'next/link';

export interface SeoIntroLink {
  href: string;
  label: string;
}

interface SeoIntroProps {
  heading: string;
  children: ReactNode;
  links?: SeoIntroLink[];
  linksLabel?: string;
  /** Stable DOM id for sections other code (tests, UX refactors) must not remove. */
  id?: string;
}

// Plain server-rendered, visible text so crawlers and AI tools see what a page is about without
// running client JS. Intentionally not hidden or collapsed.
export default function SeoIntro({ heading, children, links, linksLabel, id }: SeoIntroProps) {
  return (
    <section id={id} className="container" aria-label={heading} style={{ paddingTop: '2rem', paddingBottom: '2rem' }}>
      <h2 style={{ marginBottom: '0.75rem' }}>{heading}</h2>
      <div className="seo-intro__body" style={{ color: '#3d4551', fontSize: '0.95rem', lineHeight: 1.6, maxWidth: '60rem' }}>{children}</div>
      {links && links.length > 0 && (
        <nav className="seo-intro__links" aria-label={linksLabel ?? `${heading} links`} style={{ marginTop: '1rem' }}>
          <ul style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', listStyle: 'none', padding: 0, margin: 0 }}>
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href}>{l.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </section>
  );
}
