// Cloudflare Pages Function: GET /api/search?q=&lat=&lon=&near=
// Keyless providers, so there is no secret here. It runs on the server because the Census address
// geocoder sends no CORS header, because one request here replaces three from the browser, and so
// visitors' searches reach the providers from Cloudflare rather than from their own IP address.
import {handleSearch} from '../../src/lib/searchCore.ts';

type Ctx = {request: Request; waitUntil: (p: Promise<unknown>) => void};

export const onRequestGet = async ({request, waitUntil}: Ctx): Promise<Response> => {
  const url = new URL(request.url);
  // one cache entry per normalized query and rounded bias point
  const key = new URL(url.origin + url.pathname);
  key.searchParams.set('q', (url.searchParams.get('q') ?? '').trim().toLowerCase());
  for (const p of ['lat', 'lon']) key.searchParams.set(p, String(Math.round(Number(url.searchParams.get(p)) * 10) / 10));
  key.searchParams.set('near', (url.searchParams.get('near') ?? '').toLowerCase());
  const cache = (caches as unknown as {default: Cache}).default;
  const hit = await cache.match(key.toString());
  if (hit) return hit;
  const res = await handleSearch(url);
  if (res.headers.get('Cache-Control')?.includes('max-age')) waitUntil(cache.put(key.toString(), res.clone()));
  return res;
};
