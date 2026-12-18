// Client side of place search: coordinates are read here, Photon is asked directly, and /api/search
// covers Census addresses and the built-in towns and ZIPs.
import {inCalifornia, mergeHits, photon, photonQueries, type Hit, type SearchResult} from './searchShared';

export type {Hit};
export type Outcome =
  | {state: 'results'; hits: Hit[]; degraded?: boolean}
  | {state: 'nomatch'}
  | {state: 'outside'; hits: Hit[]}
  | {state: 'unavailable'}
  | {state: 'invalid'; message: string};

const num = String.raw`([-+]?\d{1,3}(?:\.\d+)?)\s*°?\s*([NSEW])?`;
const COORDS = new RegExp(String.raw`^\s*${num}\s*[,;\s]\s*${num}\s*$`, 'i');

/**
 * "36.7762, -119.7181", "36.7762 -119.7181", "36.7762N 119.7181W", or longitude first
 * ("-119.7181, 36.7762"). Returns null when the text is not shaped like coordinates at all.
 */
export function parseCoords(q: string): {lng: number; lat: number} | {error: string} | null {
  const m = COORDS.exec(q);
  if (!m) return null;
  let a = Number(m[1]);
  let b = Number(m[3]);
  const ha = m[2]?.toUpperCase();
  const hb = m[4]?.toUpperCase();
  if (ha === 'S' || ha === 'W') a = -Math.abs(a);
  if (hb === 'S' || hb === 'W') b = -Math.abs(b);
  // decide which number is latitude: hemisphere letters first, then magnitude
  let lat: number;
  let lng: number;
  if (ha === 'E' || ha === 'W' || hb === 'N' || hb === 'S') [lng, lat] = [a, b];
  else if (ha === 'N' || ha === 'S' || hb === 'E' || hb === 'W') [lat, lng] = [a, b];
  else if (Math.abs(a) > 90 && Math.abs(b) <= 90) [lng, lat] = [a, b];
  else [lat, lng] = [a, b];
  if (!(Math.abs(lat) <= 90)) return {error: `Latitude must be between -90 and 90; got ${lat}.`};
  if (!(Math.abs(lng) <= 180)) return {error: `Longitude must be between -180 and 180; got ${lng}.`};
  return {lng, lat};
}

export function coordsHit(lng: number, lat: number): Hit {
  return {
    id: `coords:${lat.toFixed(5)},${lng.toFixed(5)}`,
    name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    detail: 'Coordinates',
    lng,
    lat,
    kind: 'poi',
    zoom: 14,
    source: 'gazetteer',
  };
}

/**
 * Coordinates locally. Places: Photon straight from the browser (two queries, local and statewide),
 * and in parallel /api/search for what only a server can do (Census addresses, the built-in towns and
 * ZIPs). Never throws, except to pass on an abort.
 */
export async function findPlaces(q: string, bias: {lng: number; lat: number; near: string}, signal?: AbortSignal): Promise<Outcome> {
  const c = parseCoords(q);
  if (c && 'error' in c) return {state: 'invalid', message: c.error};
  if (c) {
    const hit = coordsHit(c.lng, c.lat);
    return inCalifornia(c.lng, c.lat) ? {state: 'results', hits: [hit]} : {state: 'outside', hits: [hit]};
  }
  // the map position is rounded to about 1 km before it leaves the browser
  const at = {lat: Math.round(bias.lat * 100) / 100, lon: Math.round(bias.lng * 100) / 100};
  const u = new URL('api/search', document.baseURI);
  u.searchParams.set('q', q);
  u.searchParams.set('photon', '0');
  u.searchParams.set('near', bias.near);
  const server = fetch(u, {signal})
    .then((r) => (r.ok ? (r.json() as Promise<SearchResult>) : null))
    .catch((e) => {
      if ((e as Error).name === 'AbortError') throw e;
      return null;
    });
  const [local, wide] = photonQueries(at);
  const [lr, wr] = await Promise.allSettled([photon(q, local, fetch, {}, signal), photon(q, wide, fetch, {}, signal)]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const s = await server;
  const exact = s?.results[0] ?? null;
  if (lr.status === 'rejected' && wr.status === 'rejected') {
    // Photon is down: towns, ZIPs and exact addresses still work, and the box says so
    const fallback = [...(exact ? [exact] : []), ...(s?.fallback ?? [])].slice(0, 6);
    return fallback.length ? {state: 'results', hits: fallback, degraded: true} : {state: 'unavailable'};
  }
  const hits = mergeHits(q, lr.status === 'fulfilled' ? lr.value : [], wr.status === 'fulfilled' ? wr.value : [], exact);
  if (hits.length) return {state: 'results', hits};
  // nothing in California: look once without the box, to tell "outside California" from "no match"
  try {
    const outside = (await photon(q, {limit: '3'}, fetch, {}, signal)).filter((h) => !inCalifornia(h.lng, h.lat));
    if (outside.length) return {state: 'outside', hits: outside};
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
  }
  return {state: 'nomatch'};
}
