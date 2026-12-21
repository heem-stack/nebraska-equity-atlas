// Notifies Bing and other IndexNow engines about every URL in the live sitemap.
//
// One-time setup (owner):
//   1. Generate a key: 8-128 chars of a-z, A-Z, 0-9 or "-" (e.g. `node -e "console.log(crypto.randomUUID())"`).
//   2. Add it as the INDEXNOW_KEY variable in the Cloudflare Pages project (Production), then redeploy.
//      Confirm https://neequityatlas.com/indexnow-key.txt shows exactly that key.
//   3. Run after a deploy:  INDEXNOW_KEY=<key> npm run indexnow          (add -- --dry-run to preview)
//
// Never commit the key; it is read from the environment only.

const HOST = 'neequityatlas.com';
const SITEMAP_URL = process.env.SITEMAP_URL || `https://${HOST}/sitemap.xml`;
const KEY = process.env.INDEXNOW_KEY;
const KEY_LOCATION = `https://${HOST}/indexnow-key.txt`;
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const BATCH_SIZE = 10000;
const dryRun = process.argv.includes('--dry-run');

if (!KEY) {
  console.error('INDEXNOW_KEY is not set. See the setup notes at the top of this file.');
  process.exit(1);
}

async function readSitemapUrls(url, depth = 0) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Sitemap ${url} returned HTTP ${res.status}`);
  const xml = await res.text();
  const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
  if (xml.includes('<sitemapindex') && depth < 2) {
    const nested = await Promise.all(locs.map((loc) => readSitemapUrls(loc, depth + 1)));
    return nested.flat();
  }
  return locs;
}

const urls = [...new Set(await readSitemapUrls(SITEMAP_URL))].filter((u) => new URL(u).host === HOST);
console.log(`${urls.length} URLs found in ${SITEMAP_URL}`);

if (dryRun) {
  console.log('Dry run: nothing submitted.');
  process.exit(0);
}

const keyCheck = await fetch(KEY_LOCATION);
if (!keyCheck.ok || (await keyCheck.text()).trim() !== KEY) {
  console.error(`${KEY_LOCATION} does not serve this key yet. Set INDEXNOW_KEY on the site, redeploy, and retry.`);
  process.exit(1);
}

for (let i = 0; i < urls.length; i += BATCH_SIZE) {
  const urlList = urls.slice(i, i + BATCH_SIZE);
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList }),
  });
  console.log(`Submitted ${urlList.length} URLs: HTTP ${res.status}`);
  if (res.status !== 200 && res.status !== 202) {
    console.error(await res.text());
    process.exit(1);
  }
}
