'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';

const TABS = [
  { label: 'Home', href: '/' },
  { label: 'Search', href: '/search' },
  { label: 'Results', href: '/results' },
  { label: 'Downloads', href: '/downloads' },
  { label: 'Budget', href: '/budget' },
  { label: 'Analyze', href: '/analyze' },
  { label: 'Legislation', href: '/legislation' },
  { label: 'Grant Builder', href: '/grant-builder' },
  { label: 'CNA', href: '/cna' },
  { label: 'Help', href: '/help' },
];

export default function GovNav() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Use null pre-mount so server and client initial renders match (no active class during SSR)
  const activePath = mounted ? pathname : null;

  return (
    <>
      <style>{`
        @media (max-width: 768px) {
          .gov-nav__links { display: none !important; }
          .gov-nav__hamburger { display: flex !important; }
        }
      `}</style>
      <nav className="gov-nav" style={{ position: 'relative' }}>
        <div className="gov-nav__inner">
          <Link href="/" className="gov-nav__brand">Nebraska Equity Atlas</Link>
          <div className="gov-nav__links">
            {TABS.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                className={
                  'gov-nav__link' +
                  (tab.href === '/analyze'
                    ? activePath?.startsWith('/analyze') ? ' gov-nav__link--active' : ''
                    : tab.href === '/cna'
                    ? activePath?.startsWith('/cna') ? ' gov-nav__link--active' : ''
                    : activePath === tab.href ? ' gov-nav__link--active' : '')
                }
              >
                {tab.label}
              </Link>
            ))}
          </div>
          <button
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(o => !o)}
            className="gov-nav__hamburger"
            style={{
              display: 'none',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: '0.4rem 0.6rem',
              minWidth: '44px',
              minHeight: '44px',
              fontSize: '1.3rem',
              color: '#ffffff',
              lineHeight: 1,
              borderRadius: '4px',
            }}
          >
            {menuOpen ? <X size={20} strokeWidth={2} /> : <Menu size={20} strokeWidth={2} />}
          </button>
        </div>
        {menuOpen && (
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              background: '#fff',
              borderTop: '2px solid #005ea2',
              boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
              zIndex: 999,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {TABS.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                className={
                  'gov-nav__link' +
                  (tab.href === '/analyze'
                    ? activePath?.startsWith('/analyze') ? ' gov-nav__link--active' : ''
                    : tab.href === '/cna'
                    ? activePath?.startsWith('/cna') ? ' gov-nav__link--active' : ''
                    : activePath === tab.href ? ' gov-nav__link--active' : '')
                }
                style={{ padding: '0.75rem 1.25rem', borderBottom: '1px solid #f0f0f0', color: '#1b1b1b' }}
                onClick={() => setMenuOpen(false)}
              >
                {tab.label}
              </Link>
            ))}
          </div>
        )}
      </nav>
    </>
  );
}
