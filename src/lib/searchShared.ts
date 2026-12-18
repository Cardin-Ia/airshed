// Types and bounds shared by the browser and the search function. Nothing heavy lives here, so the
// browser bundle does not pull in the server's place list.

export type Hit = {
  id: string;
  name: string;
  detail: string;
  lng: number;
  lat: number;
  kind: 'address' | 'poi' | 'street' | 'city' | 'zip' | 'county' | 'region';
  zoom: number;
  source: 'photon' | 'census' | 'gazetteer';
};
/** `degraded`: the main geocoder is down and these come from the built-in list of towns and ZIPs. */
export type SearchResult = {status: 'ok' | 'unavailable'; results: Hit[]; outside: Hit[]; degraded?: boolean; fallback?: Hit[]};

export const CA_BBOX = [-124.48, 32.53, -114.13, 42.01] as const;
// California's outline (mainland and islands), Census TIGERweb, simplified to about 3 km. The box alone
// would also take in Reno and Las Vegas.
const CA_RINGS: [number, number][][] = [[[-120,41.184],[-119.999,41.995],[-124.329,41.998],[-124.285,41.859],[-124.401,41.886],[-124.439,41.825],[-124.212,41.681],[-124.133,41.432],[-124.14,41.382],[-124.242,41.343],[-124.161,41.289],[-124.252,41.134],[-124.198,40.951],[-124.481,40.428],[-124.411,40.225],[-124.154,40.064],[-123.901,39.78],[-123.835,39.549],[-123.895,39.348],[-123.762,39.041],[-123.81,38.961],[-123.785,38.894],[-123.165,38.388],[-123.015,38.149],[-123.068,37.959],[-122.889,37.974],[-122.588,37.789],[-122.575,37.5],[-122.467,37.35],[-122.464,37.178],[-122.376,37.066],[-122.076,36.91],[-122.001,36.648],[-122.044,36.578],[-121.958,36.285],[-121.728,36.129],[-121.632,35.979],[-121.393,35.763],[-121.324,35.625],[-121.202,35.584],[-121.042,35.42],[-120.933,35.393],[-120.961,35.25],[-120.918,35.187],[-120.69,35.099],[-120.734,34.901],[-120.673,34.839],[-120.713,34.575],[-120.682,34.525],[-120.559,34.488],[-120.456,34.391],[-120.147,34.423],[-119.716,34.336],[-119.585,34.362],[-119.335,34.237],[-119.159,34.04],[-118.815,33.947],[-118.557,33.988],[-118.447,33.849],[-118.467,33.726],[-118.319,33.66],[-118.126,33.697],[-117.468,33.212],[-117.323,32.903],[-117.309,32.656],[-117.223,32.621],[-117.205,32.53],[-114.527,32.757],[-114.469,32.845],[-114.469,32.972],[-114.52,33.03],[-114.665,33.034],[-114.706,33.088],[-114.672,33.258],[-114.731,33.302],[-114.698,33.352],[-114.725,33.405],[-114.643,33.417],[-114.524,33.553],[-114.532,33.675],[-114.494,33.708],[-114.536,33.934],[-114.438,34.023],[-114.434,34.087],[-114.131,34.263],[-114.177,34.349],[-114.387,34.458],[-114.47,34.711],[-114.634,34.873],[-114.633,35.002],[-117.5,37.22],[-120.001,39],[-120,41.184]],[[-123.174,37.776],[-123.041,37.65],[-122.941,37.677],[-122.95,37.732],[-123.07,37.814],[-123.174,37.776]],[[-119.117,33.506],[-119.072,33.414],[-118.964,33.467],[-119.001,33.536],[-119.117,33.506]],[[-118.668,33.486],[-118.487,33.277],[-118.328,33.248],[-118.249,33.284],[-118.258,33.364],[-118.359,33.465],[-118.529,33.531],[-118.668,33.486]],[[-118.678,33.04],[-118.465,32.76],[-118.296,32.798],[-118.297,32.845],[-118.542,33.074],[-118.633,33.085],[-118.678,33.04]],[[-119.492,33.983],[-119.38,33.954],[-119.294,34.028],[-119.557,34.109],[-119.655,34.071],[-119.929,34.13],[-119.992,34.065],[-120.253,34.058],[-120.419,34.161],[-120.582,34.108],[-120.488,33.984],[-120.299,33.968],[-120.126,33.842],[-119.905,33.94],[-119.707,33.91],[-119.492,33.983]],[[-119.636,33.281],[-119.605,33.207],[-119.512,33.168],[-119.361,33.221],[-119.519,33.334],[-119.636,33.281]]];

function inRing(x: number, y: number, ring: [number, number][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const inCalifornia = (lng: number, lat: number) =>
  lng >= CA_BBOX[0] && lng <= CA_BBOX[2] && lat >= CA_BBOX[1] && lat <= CA_BBOX[3] && CA_RINGS.some((r) => inRing(lng, lat, r));

// ---- Photon (komoot, OpenStreetMap): autocomplete for buildings, landmarks, roads, cities, ZIPs ----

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

export async function photon(q: string, params: Record<string, string>, f: typeof fetch = fetch, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<Hit[]> {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('lang', 'en');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const timeout = AbortSignal.timeout(4500);
  const any = (AbortSignal as unknown as {any?: (s: AbortSignal[]) => AbortSignal}).any;
  const r = await f(u, {headers, signal: signal && any ? any([signal, timeout]) : (signal ?? timeout)});
  if (!r.ok) throw new Error(`photon ${r.status}`);
  const j = (await r.json()) as {features: PhotonFeature[]};
  return j.features.map(toHit);
}


export const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Two queries together: one biased to where the map is looking, one statewide (so "Los Angeles" finds the city). */
export function photonQueries(opts: {lat: number; lon: number}): [Record<string, string>, Record<string, string>] {
  const common = {bbox: CA_BBOX.join(','), lat: String(opts.lat), lon: String(opts.lon), limit: '8'};
  return [common, {...common, zoom: '7', location_bias_scale: '0.1'}];
}

/** Rank and merge: prominent statewide matches, then local, then the rest; an exact Census address first. */
export function mergeHits(rawQ: string, localHits: Hit[], wideHits: Hit[], exact: Hit | null): Hit[] {
  const q = rawQ.trim();
  const nq = norm(q);
  const prominent = (h: Hit) => (h.kind === 'city' || h.kind === 'zip' || h.kind === 'county' || h.kind === 'region' || /airport/i.test(h.name)) && norm(h.name).replace(/^zip /, '').startsWith(nq);
  const ordered = [...wideHits.filter(prominent), ...localHits, ...wideHits.filter((h) => !prominent(h))];
  const houseNo = /^\d+[a-z]?\s+[a-z0-9]/i.test(q) ? q.match(/^\d+/)![0] : null;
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
  return results;
}
