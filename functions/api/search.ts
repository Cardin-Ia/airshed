// Cloudflare Pages Function:
//   GET /api/search?q=&lat=&lon=&near=   suggestions for what is typed (California first)
//   GET /api/search?ref=&q=              coordinates for the suggestion that was picked
// The geocoder key, if set, is the Pages secret ARCGIS_API_KEY: it is added here and never sent to the
// browser. The map position arrives already rounded to about 1 km.
//
// Abuse protection, so nobody can spend the geocoder key's quota by scripting this endpoint:
// - requests that a browser marks as coming from another website are refused;
// - each visitor gets LIMIT requests a minute. Search-as-you-type waits 250 ms between requests, so a
//   person searching stays far below it. Visitors are counted by a hash of their IP address, kept in
//   memory for one minute and never stored. The count is per server instance, so it is a best-effort
//   cap: set a usage limit on the ArcGIS key itself as well.
import {handleSearch, type SearchEnv} from '../../src/lib/searchCore.ts';

type Ctx = {request: Request; env: SearchEnv};

const LIMIT = 60;
const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

async function visitor(request: Request): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('airshed:' + ip));
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** True while this visitor is under LIMIT requests in the last minute; counts this request. */
export function allow(id: string, now = Date.now(), seen = hits): boolean {
  const recent = (seen.get(id) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= LIMIT) {
    seen.set(id, recent);
    return false;
  }
  recent.push(now);
  seen.set(id, recent);
  if (seen.size > 5000) seen.clear(); // keep memory bounded
  return true;
}

const refuse = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra}});

export const onRequestGet = async ({request, env}: Ctx): Promise<Response> => {
  // Browsers say where a request comes from. Only this site's own pages may use the geocoder.
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return refuse(403, {status: 'forbidden'});
  if (!allow(await visitor(request))) return refuse(429, {status: 'unavailable', results: [], outside: []}, {'Retry-After': '60'});
  return handleSearch(new URL(request.url), fetch, env);
};
