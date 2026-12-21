export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// IndexNow ownership proof: serves the INDEXNOW_KEY env var as plain text at /indexnow-key.txt.
// Returns 404 until the owner sets the variable (see scripts/indexnow-submit.mjs).
export function GET() {
  const key = process.env.INDEXNOW_KEY;
  if (!key || !/^[A-Za-z0-9-]{8,128}$/.test(key)) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(key, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
