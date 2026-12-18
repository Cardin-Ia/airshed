// Client side of place search: coordinates are read here; places come from /api/search, which asks the
// geocoder (with its key, server-side) and falls back to Census addresses and built-in towns and ZIPs.
import {inCalifornia, type Hit, type SearchResult} from './searchShared';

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
    source: 'coords',
  };
}

/** Coordinates locally; everything else through /api/search. Never throws, except to pass on an abort. */
export async function findPlaces(q: string, bias: {lng: number; lat: number; near: string}, signal?: AbortSignal): Promise<Outcome> {
  const c = parseCoords(q);
  if (c && 'error' in c) return {state: 'invalid', message: c.error};
  if (c) {
    const hit = coordsHit(c.lng, c.lat);
    return inCalifornia(c.lng, c.lat) ? {state: 'results', hits: [hit]} : {state: 'outside', hits: [hit]};
  }
  const u = new URL('api/search', document.baseURI);
  u.searchParams.set('q', q);
  // the map position leaves the browser rounded to about 1 km
  u.searchParams.set('lat', bias.lat.toFixed(2));
  u.searchParams.set('lon', bias.lng.toFixed(2));
  u.searchParams.set('near', bias.near);
  try {
    const r = await fetch(u, {signal});
    if (!r.ok) return {state: 'unavailable'};
    const j = (await r.json()) as SearchResult;
    if (j.status !== 'ok') return {state: 'unavailable'};
    if (j.results.length) return {state: 'results', hits: j.results, degraded: j.degraded};
    if (j.outside.length) return {state: 'outside', hits: j.outside};
    return {state: 'nomatch'};
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return {state: 'unavailable'};
  }
}

/** A picked suggestion that has no coordinates yet gets them from the server. */
export async function placeHit(h: Hit): Promise<{ok: true; hit: Hit} | {ok: false; message: string}> {
  if (!h.ref) return {ok: true, hit: h};
  const u = new URL('api/search', document.baseURI);
  u.searchParams.set('ref', h.ref);
  u.searchParams.set('q', [h.name, h.detail].filter(Boolean).join(', '));
  try {
    const r = await fetch(u);
    const j = (await r.json()) as {status: string; hit?: Hit};
    if (j.status === 'ok' && j.hit) return {ok: true, hit: j.hit};
    if (j.status === 'outside' && j.hit) return {ok: false, message: `“${h.name}” is outside California. Airshed covers California.`};
    if (j.status === 'nomatch') return {ok: false, message: `“${h.name}” could not be placed on the map. Try another result.`};
  } catch {
    /* below */
  }
  return {ok: false, message: 'Place search is not answering right now. Coordinates still work, for example 36.7762, -119.7181.'};
}
