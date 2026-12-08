'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { label: 'Home', href: '/' },
  { label: 'Search', href: '/search' },
  { label: 'Results', href: '/results' },
  { label: 'Downloads', href: '/downloads' },
  { label: 'Analyze', href: '/analyze' },
  { label: 'Legislation', href: '/legislation' },
  { label: 'Grant Builder', href: '/grant-builder' },
  { label: 'Help', href: '/help' },
];

export default function GovNav() {
  const pathname = usePathname();
  return (
    <nav className="gov-nav">
      <div className="gov-nav__inner">
        <Link href="/" className="gov-nav__brand">Nebraska Equity Atlas</Link>
        <div className="gov-nav__links">
          {TABS.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              className={
                'gov-nav__link' +
                (pathname === tab.href ? ' gov-nav__link--active' : '')
              }
            >
              {tab.label}
            </Link>
          ))}
        </div>
      </div>
    </nav>
  );
}
