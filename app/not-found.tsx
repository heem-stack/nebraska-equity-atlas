export const runtime = 'edge';

import Link from 'next/link';

export const metadata = {
  title: '404 · Nebraska Equity Atlas',
};

export default function NotFound() {
  return (
    <main>
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Page Not Found</h1>
          <p className="page-header__lead">
            The page you requested does not exist.
          </p>
        </div>
      </header>
      <div className="container" style={{ padding: '3rem 1rem', textAlign: 'center' }}>
        <p style={{ marginBottom: '1.5rem', color: 'var(--color-ink-light)' }}>
          It may have been moved, removed, or the URL may be incorrect.
        </p>
        <Link href="/" className="btn btn--primary">
          Go to Home
        </Link>
      </div>
    </main>
  );
}
