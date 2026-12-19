'use client';

import dynamic from 'next/dynamic';

// See zip-search-dynamic.tsx for why this wrapper exists.
export default dynamic(() => import('./nebraska-map'), { ssr: false });
