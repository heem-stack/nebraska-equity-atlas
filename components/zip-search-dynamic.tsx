'use client';

import dynamic from 'next/dynamic';

// Next.js 15 forbids `dynamic(..., { ssr: false })` inside a Server Component --
// the call itself must live in a Client Component. This wrapper is that Client
// Component; server pages import it instead of calling `dynamic()` directly.
export default dynamic(() => import('./zip-search'), { ssr: false });
