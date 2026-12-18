// Place search, run on the server (a Cloudflare Pages Function in production, a Vite middleware in
// development). No DOM here: only fetch.
//
// Providers, and why:
// - Photon (komoot, OpenStreetMap) for search-as-you-type: buildings, landmarks, roads, cities, ZIPs.
//   Built for autocomplete, keyless, fair-use. Two queries run together: one biased to where the map
//   is looking (streets nearby rank first), one statewide (so "Los Angeles" finds the city, not
//   Los Angeles Street in Fresno). Results are merged.
// - US Census Bureau geocoder for exact street addresses, which OpenStreetMap often lacks in the US.
//   Keyless, public domain, but it sends no CORS header, so it can only be called from a server.
// Public Nominatim is not used: its policy forbids autocomplete.

import {inCalifornia, mergeHits, norm, photon, photonQueries, type Hit, type SearchResult} from './searchShared.ts';
import {places as gazPlaces, zips as gazZips} from './gazetteer.ts';

export {inCalifornia};
export type {Hit, SearchResult};
const UA = 'Airshed/1.0 (+https://airshed.pages.dev)';
const SERVER_HEADERS = {'User-Agent': UA, Accept: 'application/json'};
const TIMEOUT = 4500;

async function census(address: string, f: typeof fetch): Promise<Hit | null> {
  const u = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  u.searchParams.set('address', address);
  u.searchParams.set('benchmark', 'Public_AR_Current');
  u.searchParams.set('format', 'json');
  const r = await f(u, {headers: {'User-Agent': UA}, signal: AbortSignal.timeout(TIMEOUT)});
  if (!r.ok) throw new Error(`census ${r.status}`);
  const j = (await r.json()) as {result: {addressMatches: {matchedAddress: string; coordinates: {x: number; y: number}}[]}};
  const m = j.result.addressMatches[0];
  if (!m) return null;
  const [line, ...rest] = m.matchedAddress.split(', ');
  const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    id: `census:${m.matchedAddress}`,
    name: title(line),
    detail: rest.map((s, i) => (i === 0 ? title(s) : s)).join(', '),
    lng: m.coordinates.x,
    lat: m.coordinates.y,
    kind: 'address',
    zoom: 17,
    source: 'census',
  };
}


/**
 * The built-in fallback: California's cities, towns and ZIPs from the Census gazetteer, matched by
 * prefix. Used when Photon does not answer, so towns and ZIPs still resolve.
 */
function localPlaces(q: string): Hit[] {
  const g = {places: gazPlaces, zips: gazZips};
  const t = q.trim();
  if (/^\d{3,5}$/.test(t))
    return g.zips
      .filter((z) => z[0].startsWith(t))
      .slice(0, 6)
      .map(([zip, lat, lng, near]) => ({id: `zip:${zip}`, name: `ZIP ${zip}`, detail: `near ${near}, California`, lng, lat, kind: 'zip', zoom: 13, source: 'gazetteer'}));
  const nq = norm(t);
  if (nq.length < 2) return [];
  return g.places
    .filter((p) => norm(p[0]).startsWith(nq))
    .sort((a, b) => b[3] - a[3] || a[0].length - b[0].length)
    .slice(0, 6)
    .map(([name, lat, lng, inc]) => ({id: `place:${name}`, name, detail: inc ? 'California' : 'Community, California', lng, lat, kind: 'city', zoom: 12, source: 'gazetteer'}));
}

/** Census, only for queries that start with a house number; a bare street gets the map's town. */
function addressLookup(q: string, near: string, f: typeof fetch): Promise<Hit | null> {
  const looksLikeAddress = /^\d+[a-z]?\s+[a-z0-9]/i.test(q);
  const hasPlace = /,|\b(ca|california)\b|\b\d{5}\b/i.test(q.replace(/^\d+/, ''));
  return looksLikeAddress ? census(hasPlace ? q : `${q}, ${near || 'Fresno'}, CA`, f) : Promise.resolve(null);
}

/**
 * The browser runs Photon itself (Photon allows it, and refuses many requests from Cloudflare's shared
 * servers), so the server only does what a browser cannot: the Census address lookup (no CORS) and
 * the built-in towns and ZIPs, returned as a fallback for when Photon is down.
 */
export async function serverParts(rawQ: string, near: string, f: typeof fetch = fetch): Promise<SearchResult> {
  const q = rawQ.trim().slice(0, 120);
  const exact = await addressLookup(q, near, f).catch(() => null);
  const ok = exact && inCalifornia(exact.lng, exact.lat) ? [exact] : [];
  return {status: 'ok', results: ok, outside: [], fallback: localPlaces(q)};
}

/** One search: statewide and local Photon queries merged, plus Census for street addresses. */
export async function searchPlaces(
  rawQ: string,
  opts: {lat: number; lon: number; near: string},
  f: typeof fetch = fetch,
): Promise<SearchResult> {
  const q = rawQ.trim().slice(0, 120);
  const [local, wide] = photonQueries(opts);
  const [lr, wr, addr] = await Promise.allSettled([photon(q, local, f, SERVER_HEADERS), photon(q, wide, f, SERVER_HEADERS), addressLookup(q, opts.near, f)]);
  const [localR, wideR] = [lr, wr];
  const localHits = localR.status === 'fulfilled' ? localR.value : [];
  const wideHits = wideR.status === 'fulfilled' ? wideR.value : [];
  const photonDown = localR.status === 'rejected' && wideR.status === 'rejected';

  const exact = addr.status === 'fulfilled' && addr.value && inCalifornia(addr.value.lng, addr.value.lat) ? addr.value : null;
  const results = mergeHits(q, localHits, wideHits, exact);

  if (photonDown) {
    // fall back to the built-in towns and ZIPs; say so, so the visitor knows landmarks and roads are offline
    const fallback = [...(exact ? [exact] : []), ...localPlaces(q)];
    return fallback.length ? {status: 'ok', results: fallback.slice(0, 6), outside: [], degraded: true} : {status: 'unavailable', results: [], outside: []};
  }

  // nothing in California: look once without the box, to tell "outside California" from "no match"
  let outside: Hit[] = [];
  if (!results.length && !photonDown) {
    try {
      outside = (await photon(q, {limit: '3'}, f, SERVER_HEADERS)).filter((h) => !inCalifornia(h.lng, h.lat));
    } catch {
      /* keep "no match" */
    }
  }
  return {status: 'ok', results, outside};
}

/** The request handler shared by the Pages Function and the dev server. */
export async function handleSearch(url: URL, f: typeof fetch = fetch): Promise<Response> {
  const q = (url.searchParams.get('q') ?? '').trim();
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  const near = (url.searchParams.get('near') ?? '').replace(/[^\p{L} .'-]/gu, '').slice(0, 60);
  const headers = {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600'};
  if (q.length < 2 || q.length > 120) return new Response(JSON.stringify({status: 'ok', results: [], outside: []}), {headers});
  const bias = {
    lat: Number.isFinite(lat) && lat >= 30 && lat <= 44 ? Math.round(lat * 100) / 100 : 36.75,
    lon: Number.isFinite(lon) && lon >= -127 && lon <= -112 ? Math.round(lon * 100) / 100 : -119.78,
    near,
  };
  try {
    const body = url.searchParams.get('photon') === '0' ? await serverParts(q, near, f) : await searchPlaces(q, bias, f);
    return new Response(JSON.stringify(body), {headers: body.status === 'ok' ? headers : {...headers, 'Cache-Control': 'no-store'}});
  } catch {
    return new Response(JSON.stringify({status: 'unavailable', results: [], outside: []}), {headers: {...headers, 'Cache-Control': 'no-store'}});
  }
}
