// Place search, run on the server (a Cloudflare Pages Function in production, a Vite middleware in
// development). No DOM here: only fetch.
//
// Providers, and why:
// - Esri ArcGIS World Geocoding Service for search-as-you-type: buildings, landmarks, airports,
//   addresses, roads, cities, ZIPs. Its suggest operation is built for autocomplete; a suggestion is
//   placed (findAddressCandidates with its magicKey) only when the visitor picks it. The API key,
//   when set (ARCGIS_API_KEY, a Cloudflare Pages secret), is added here and never reaches the browser.
//   Results are not cached or stored.
// - Fallback when Esri fails: the US Census Bureau geocoder for exact street addresses, and the built-in
//   Census gazetteer of California's towns and ZIPs. Coordinates are parsed in the browser.
// Photon was used before; its public server stopped answering (from Cloudflare, then from browsers),
// and public Nominatim forbids autocomplete.
import {CA_BBOX, inCalifornia, norm, type Hit, type SearchResult} from './searchShared.ts';
import {places as gazPlaces, zips as gazZips} from './gazetteer.ts';

export {inCalifornia};
export type {Hit, SearchResult};
const UA = 'Airshed/1.0 (+https://airshed.pages.dev)';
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

const ESRI = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';
export type SearchEnv = {ARCGIS_API_KEY?: string};
class ProviderDown extends Error {}
/** Set when Esri refuses the configured key: searches then go on without it, and the response says so. */
export const keyState: {refused: string | null} = {refused: null};

async function esri(op: 'suggest' | 'findAddressCandidates', params: Record<string, string>, f: typeof fetch, key?: string): Promise<Record<string, unknown>> {
  try {
    return await esriOnce(op, params, f, key);
  } catch (e) {
    // a rejected key (invalid, expired, or without geocoding access) must not take search down
    const m = /esri (403|498|499|401)\b(.*)/.exec((e as Error).message);
    if (key && m) {
      keyState.refused = `${m[1]}${m[2]}`.slice(0, 120);
      return esriOnce(op, params, f, undefined);
    }
    throw e;
  }
}

async function esriOnce(op: 'suggest' | 'findAddressCandidates', params: Record<string, string>, f: typeof fetch, key?: string) {
  const u = new URL(`${ESRI}/${op}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('f', 'json');
  if (key) u.searchParams.set('token', key);
  let r: Response;
  try {
    r = await f(u, {headers: {'User-Agent': UA}, signal: AbortSignal.timeout(TIMEOUT)});
  } catch (e) {
    throw new ProviderDown(`esri ${(e as Error).name}`);
  }
  if (!r.ok) throw new ProviderDown(`esri ${r.status}`);
  const j = (await r.json()) as {error?: {code: number; message: string}} & Record<string, unknown>;
  if (j.error) throw new ProviderDown(`esri ${j.error.code} ${j.error.message}`);
  return j;
}

/** A label for a suggestion before it is placed; picking it gives the exact kind. */
function guessKind(name: string, rest: string[]): Hit['kind'] {
  if (/^\d{5}$/.test(name)) return 'zip';
  if (/^\d+[a-z]?\s/i.test(name)) return 'address';
  if (/\b(ave|avenue|st|street|rd|road|blvd|boulevard|way|dr|drive|hwy|highway|fwy|freeway|ln|lane|pkwy|parkway|ct|pl)\.?$/i.test(name)) return 'street';
  if (/ county$/i.test(name)) return 'county';
  if (rest.length <= 1) return 'city'; // "Los Angeles, CA, USA"
  return 'poi';
}

async function suggest(q: string, bias: {lat: number; lon: number}, f: typeof fetch, key: string | undefined, inState: boolean): Promise<Hit[]> {
  const j = (await esri(
    'suggest',
    {
      text: q,
      maxSuggestions: '6',
      location: `${bias.lon},${bias.lat}`,
      ...(inState ? {searchExtent: CA_BBOX.join(','), countryCode: 'USA'} : {}),
    },
    f,
    key,
  )) as {suggestions?: {text: string; magicKey: string; isCollection: boolean}[]};
  return (j.suggestions ?? [])
    .filter((s) => !s.isCollection)
    .map((s) => {
      const parts = s.text.split(', ').filter((p) => p !== 'USA');
      const [name, ...rest] = parts;
      return {id: `esri:${s.magicKey}`, name, detail: rest.join(', '), lng: NaN, lat: NaN, kind: guessKind(name, rest), zoom: 14, source: 'esri' as const, ref: s.magicKey};
    });
}

const ZOOM: Record<string, [Hit['kind'], number]> = {
  POI: ['poi', 15], PointAddress: ['address', 17], StreetAddress: ['address', 17], StreetInt: ['street', 16], StreetName: ['street', 15],
  Locality: ['city', 12], Postal: ['zip', 13], PostalExt: ['zip', 14], Subregion: ['county', 9], Region: ['region', 7],
};

/** Place a picked suggestion. */
export async function resolve(ref: string, text: string, f: typeof fetch = fetch, key?: string): Promise<Hit | null> {
  const j = (await esri('findAddressCandidates', {SingleLine: text, magicKey: ref, maxLocations: '1', outFields: 'Addr_type,PlaceName,Place_addr,City,Region'}, f, key)) as {
    candidates?: {address: string; location: {x: number; y: number}; attributes: Record<string, string>}[];
  };
  const c = j.candidates?.[0];
  if (!c) return null;
  const [kind, zoom] = ZOOM[c.attributes.Addr_type] ?? ['poi', 15];
  const [name, ...rest] = c.address.split(', ');
  return {id: `esri:${ref}`, name: c.attributes.PlaceName || name, detail: (c.attributes.Place_addr || rest.join(', ')).replace(/, USA$/, ''), lng: c.location.x, lat: c.location.y, kind, zoom, source: 'esri'};
}

/** Census addresses and built-in towns and ZIPs: what still works while the geocoder is down. */
async function fallback(q: string, near: string, f: typeof fetch): Promise<SearchResult> {
  const exact = await addressLookup(q, near, f).catch(() => null);
  const hits = [...(exact && inCalifornia(exact.lng, exact.lat) ? [exact] : []), ...localPlaces(q)].slice(0, 6);
  return hits.length ? {status: 'ok', results: hits, outside: [], degraded: true} : {status: 'unavailable', results: [], outside: []};
}

/** One search: California suggestions; if none, one look outside to tell "outside" from "no match". */
export async function searchPlaces(rawQ: string, opts: {lat: number; lon: number; near: string}, f: typeof fetch = fetch, key?: string): Promise<SearchResult> {
  const q = rawQ.trim().slice(0, 120);
  let results: Hit[];
  try {
    results = await suggest(q, opts, f, key, true);
  } catch (e) {
    if (e instanceof ProviderDown) return fallback(q, opts.near, f);
    throw e;
  }
  if (results.length) return {status: 'ok', results, outside: []};
  // no match in California: ask once without the state limit (and without coordinates: a label is enough)
  const outside = await suggest(q, opts, f, key, false).catch(() => []);
  return {status: 'ok', results: [], outside: outside.slice(0, 3)};
}

/** The request handler shared by the Pages Function and the dev server. */
export async function handleSearch(url: URL, f: typeof fetch = fetch, env: SearchEnv = {}): Promise<Response> {
  // geocoder answers are passed through, never cached or stored
  // pasted keys often carry spaces, a line break or quotes
  const key = env.ARCGIS_API_KEY?.trim().replace(/^['"]|['"]$/g, '') || undefined;
  // says whether a geocoder key is configured, never the key: "key" with degraded results means Esri refused it
  keyState.refused = null;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Geocoder-Auth': !key ? 'none' : keyState.refused ? 'key-refused' : 'key',
        ...(keyState.refused ? {'X-Geocoder-Error': keyState.refused.replace(/[^\x20-\x7e]/g, '')} : {}),
      },
    });
  const ref = url.searchParams.get('ref');
  const q = (url.searchParams.get('q') ?? '').trim();
  if (ref) {
    if (!/^[A-Za-z0-9+/=_-]{8,400}$/.test(ref) || q.length < 1 || q.length > 200) return json({status: 'invalid'}, 400);
    try {
      const hit = await resolve(ref, q, f, key);
      if (!hit) return json({status: 'nomatch'});
      return json(inCalifornia(hit.lng, hit.lat) ? {status: 'ok', hit} : {status: 'outside', hit});
    } catch {
      return json({status: 'unavailable'}, 502);
    }
  }
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  const near = (url.searchParams.get('near') ?? '').replace(/[^\p{L} .'-]/gu, '').slice(0, 60);
  if (q.length < 2 || q.length > 120) return json({status: 'ok', results: [], outside: []});
  const bias = {
    lat: Number.isFinite(lat) && lat >= 30 && lat <= 44 ? Math.round(lat * 100) / 100 : 36.75,
    lon: Number.isFinite(lon) && lon >= -127 && lon <= -112 ? Math.round(lon * 100) / 100 : -119.78,
    near,
  };
  try {
    return json(await searchPlaces(q, bias, f, key));
  } catch {
    return json({status: 'unavailable', results: [], outside: []});
  }
}
