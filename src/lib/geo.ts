export type LngLat = [number, number];

/** The live data window: Fresno County with a margin so edge towns get neighbouring monitors. */
export const COUNTY_BBOX = {west: -120.92, south: 35.9, east: -118.36, north: 37.59};
export const DATA_BBOX = {west: -121.4, south: 35.55, east: -117.95, north: 37.95};
export const FRESNO_CITY: LngLat = [-119.7871, 36.7378];

export function km(a: LngLat, b: LngLat): number {
  const R = 6371;
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export type Sample = {lng: number; lat: number; v: number};

/**
 * Inverse-distance weighting between monitors. It is an estimate, labelled as one:
 * it says nothing a monitor did not measure, it only shades the gaps between them.
 */
export function idw(lng: number, lat: number, samples: Sample[], power = 2, reachKm = 50, maxNearestKm = 25): number | null {
  // limits match src/lib/trust.ts: monitors within 50 km take part, and the nearest must be within 25 km
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  let num = 0;
  let den = 0;
  let nearest = Infinity;
  for (const s of samples) {
    const dx = (s.lng - lng) * kx;
    const dy = (s.lat - lat) * 110.57;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 0.3) return s.v;
    if (d < nearest) nearest = d;
    if (d > reachKm) continue;
    const w = 1 / d ** power;
    num += w * s.v;
    den += w;
  }
  return den > 0 && nearest <= maxNearestKm ? num / den : null;
}

type Ring = number[][];
function inRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function inPolygon(pt: LngLat, geometry: GeoJSON.Geometry): boolean {
  const polys: Ring[][] =
    geometry.type === 'Polygon'
      ? [geometry.coordinates as Ring[]]
      : geometry.type === 'MultiPolygon'
        ? (geometry.coordinates as Ring[][])
        : [];
  return polys.some(
    (rings) => inRing(pt[0], pt[1], rings[0]) && !rings.slice(1).some((hole) => inRing(pt[0], pt[1], hole)),
  );
}

/** Area-weighted centre of the outer ring, good enough for label and sampling points. */
export function centroid(geometry: GeoJSON.Geometry): LngLat {
  const rings: Ring[] =
    geometry.type === 'Polygon'
      ? [(geometry.coordinates as Ring[])[0]]
      : geometry.type === 'MultiPolygon'
        ? (geometry.coordinates as Ring[][]).map((p) => p[0])
        : [];
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += f;
      cx += (ring[j][0] + ring[i][0]) * f;
      cy += (ring[j][1] + ring[i][1]) * f;
    }
  }
  if (a === 0) return rings[0]?.[0] as LngLat;
  return [cx / (3 * a), cy / (3 * a)];
}

export function bearingName(deg: number): string {
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
