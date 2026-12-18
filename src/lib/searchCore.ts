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

import {CA_BBOX, inCalifornia, type Hit, type SearchResult} from './searchShared.ts';
import gazetteer from './gazetteer.json' with {type: 'json'};

export {inCalifornia};
export type {Hit, SearchResult};
const UA = 'Airshed/1.0 (+https://airshed.pages.dev)';
const TIMEOUT = 4500;

type PhotonFeature = {
  geometry: {coordinates: [number, number]};
  properties: Record<string, string | undefined> & {osm_id?: string; osm_type?: string};
};


function toHit(f: PhotonFeature): Hit {
  const p = f.properties;
  const [lng, lat] = f.geometry.coordinates;
  const key = `${p.osm_key}=${p.osm_value}`;
  let kind: Hit['kind'] = 'poi';
  let zoom = 16;
  if (p.osm_key === 'place' && p.osm_value === 'postcode') [kind, zoom] = ['zip', 13];
  else if (p.osm_key === 'place' && /^(city|town|village|hamlet|suburb|neighbourhood|locality)$/.test(p.osm_value ?? '')) [kind, zoom] = ['city', p.osm_value === 'city' ? 11 : 13];
  else if ((p.osm_key === 'place' || p.osm_key === 'boundary') && /county/.test(p.osm_value ?? '')) [kind, zoom] = ['county', 9];
  else if (p.osm_key === 'place' && /state|region/.test(p.osm_value ?? '')) [kind, zoom] = ['region', 7];
  else if (p.type === 'street' || p.osm_key === 'highway') [kind, zoom] = ['street', 15];
  else if (p.housenumber && !p.name) [kind, zoom] = ['address', 17];
  else if (key === 'aeroway=aerodrome') [kind, zoom] = ['poi', 14];
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = kind === 'zip' ? `ZIP ${p.postcode ?? p.name}` : p.name || street || 'Unnamed place';
  const place = [kind === 'zip' ? (p.city ?? p.name) : p.city, p.county && p.county !== p.city ? p.county : null].filter(Boolean)[0];
  const detail = [p.name && street ? street : null, kind === 'zip' ? null : place, kind === 'city' ? p.county : null, p.state ?? p.country]
    .filter(Boolean)
    .join(', ');
  return {id: `${p.osm_type ?? ''}${p.osm_id ?? `${lng},${lat}`}`, name, detail, lng, lat, kind, zoom, source: 'photon'};
}

async function photon(q: string, params: Record<string, string>, f: typeof fetch): Promise<Hit[]> {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('lang', 'en');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await f(u, {headers: {'User-Agent': UA, Accept: 'application/json'}, signal: AbortSignal.timeout(TIMEOUT)});
  if (!r.ok) throw new Error(`photon ${r.status}`);
  const j = (await r.json()) as {features: PhotonFeature[]};
  return j.features.map(toHit);
}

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

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * The built-in fallback: California's cities, towns and ZIPs from the Census gazetteer, matched by
 * prefix. Used when Photon does not answer, so towns and ZIPs still resolve.
 */
function localPlaces(q: string): Hit[] {
  const g = gazetteer as unknown as {places: [string, number, number, number][]; zips: [string, number, number, string][]};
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

/** One search: statewide and local Photon queries merged, plus Census for street addresses. */
export async function searchPlaces(
  rawQ: string,
  opts: {lat: number; lon: number; near: string},
  f: typeof fetch = fetch,
): Promise<SearchResult> {
  const q = rawQ.trim().slice(0, 120);
  const bbox = CA_BBOX.join(',');
  const common = {bbox, lat: String(opts.lat), lon: String(opts.lon), limit: '8'};
  const looksLikeAddress = /^\d+[a-z]?\s+[a-z0-9]/i.test(q);
  const hasPlace = /,|\b(ca|california)\b|\b\d{5}\b/i.test(q.replace(/^\d+/, ''));
  const [local, wide, addr] = await Promise.allSettled([
    photon(q, common, f),
    photon(q, {...common, zoom: '7', location_bias_scale: '0.1'}, f),
    looksLikeAddress ? census(hasPlace ? q : `${q}, ${opts.near || 'Fresno'}, CA`, f) : Promise.resolve(null),
  ]);
  const localHits = local.status === 'fulfilled' ? local.value : [];
  const wideHits = wide.status === 'fulfilled' ? wide.value : [];
  const photonDown = local.status === 'rejected' && wide.status === 'rejected';

  // statewide places whose name starts with the query come first: cities, ZIPs, counties, airports
  const nq = norm(q);
  const prominent = (h: Hit) => (h.kind === 'city' || h.kind === 'zip' || h.kind === 'county' || h.kind === 'region' || /airport/i.test(h.name)) && norm(h.name).replace(/^zip /, '').startsWith(nq);
  const ordered = [...wideHits.filter(prominent), ...localHits, ...wideHits.filter((h) => !prominent(h))];
  const exact = addr.status === 'fulfilled' && addr.value && inCalifornia(addr.value.lng, addr.value.lat) ? addr.value : null;
  // an exact Census address goes first unless Photon already has that house number
  const houseNo = looksLikeAddress ? q.match(/^\d+/)![0] : null;
  const photonHasHouse = houseNo != null && ordered.some((h) => h.name.startsWith(houseNo) || h.detail.startsWith(houseNo));
  const merged = [...(exact && !photonHasHouse ? [exact] : []), ...ordered];

  // one row per thing: streets come back once per ZIP segment, so collapse by name and town
  const seen = new Set<string>();
  const results: Hit[] = [];
  for (const h of merged) {
    const k = h.kind === 'street' ? `street:${norm(h.name)}:${norm(h.detail)}` : h.id;
    if (seen.has(k) || !inCalifornia(h.lng, h.lat)) continue;
    seen.add(k);
    results.push(h);
    if (results.length === 6) break;
  }

  if (photonDown) {
    // fall back to the built-in towns and ZIPs; say so, so the visitor knows landmarks and roads are offline
    const fallback = [...(exact ? [exact] : []), ...localPlaces(q)];
    return fallback.length ? {status: 'ok', results: fallback.slice(0, 6), outside: [], degraded: true} : {status: 'unavailable', results: [], outside: []};
  }

  // nothing in California: look once without the box, to tell "outside California" from "no match"
  let outside: Hit[] = [];
  if (!results.length && !photonDown) {
    try {
      outside = (await photon(q, {limit: '3'}, f)).filter((h) => !inCalifornia(h.lng, h.lat));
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
    const body = await searchPlaces(q, bias, f);
    return new Response(JSON.stringify(body), {headers: body.status === 'ok' ? headers : {...headers, 'Cache-Control': 'no-store'}});
  } catch {
    return new Response(JSON.stringify({status: 'unavailable', results: [], outside: []}), {headers: {...headers, 'Cache-Control': 'no-store'}});
  }
}
