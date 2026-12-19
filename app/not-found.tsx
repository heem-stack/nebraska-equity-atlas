import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: '404 — Page Not Found | Nebraska Equity Atlas',
};

export default function NotFound() {
  return (
    <main
      style={{
        textAlign: 'center',
        padding: '4rem 1rem',
        fontFamily: "'Public Sans', sans-serif",
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          fontSize: '5rem',
          fontWeight: 900,
          color: '#162E51',
          lineHeight: 1,
          marginBottom: '0.5rem',
        }}
      >
        404
      </div>
      <h1
        style={{
          fontSize: '1.5rem',
          color: '#162E51',
          marginBottom: '0.75rem',
          fontWeight: 700,
        }}
      >
        Page Not Found
      </h1>
      <p
        style={{
          color: '#3d4551',
          marginBottom: '2rem',
          maxWidth: '480px',
          lineHeight: 1.6,
        }}
      >
        The page you requested could not be found. It may have been moved or removed.
      </p>
      <Link
        href="/"
        style={{
          display: 'inline-block',
          padding: '0.75rem 1.75rem',
          background: '#005EA2',
          color: '#fff',
          borderRadius: '4px',
          textDecoration: 'none',
          fontWeight: 700,
          fontSize: '0.95rem',
        }}
      >
        Return to Home
      </Link>
    </main>
  );
}
