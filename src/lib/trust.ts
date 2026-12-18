// How far a reading can be trusted, in one place. Every number on the site goes through here.
//
// Distance: EPA's siting rules (40 CFR Part 58, Appendix D) describe what a monitor represents by
// spatial scale: neighborhood scale is 0.5 to 4 km, urban scale 4 to 50 km. So:
//   - within MEASURED_KM (2 km, the middle of neighborhood scale) of a reporting monitor, we show
//     that monitor's own reading and call it measured;
//   - from there out to ESTIMATE_MAX_KM (25 km, half of urban scale) from the nearest reporting
//     monitor, we show an inverse-distance estimate from monitors within POOL_KM (50 km, the edge
//     of urban scale) and call it estimated;
//   - beyond 25 km from any reporting monitor we show nothing: "No nearby measurements".
// Freshness: AirNow posts hourly and usually lands one to two hours late. A reading counts as
// current if it was observed within STALE_HOURS (3 h) of the hour shown: live, that is now; in
// replay, it is the replayed hour. Anything older is stale and is shown only as a labeled last
// known value, never folded into an estimate.
import type {Pollutant} from './aqi';
import {km, type LngLat} from './geo';
import {readingValue, type Monitors, type Reading, type Site} from './sources';

export const MEASURED_KM = 2;
export const ESTIMATE_MAX_KM = 25;
export const POOL_KM = 50;
export const STALE_HOURS = 3;
const HOUR = 3600e3;

export type Obs = {site: Site; reading: Reading; t: number; value: number};

/** The newest reading of a site at or before `hour`, if observed within the freshness window. */
export function freshReading(site: Site, hour: number, p: Pollutant): Obs | null {
  for (let t = hour; t > hour - STALE_HOURS * HOUR; t -= HOUR) {
    const r = site.readings.get(t);
    const v = readingValue(r, p);
    if (r && v != null) return {site, reading: r, t, value: v};
  }
  return null;
}

/** The newest reading at all, however old: only for a labeled "last known" line. */
export function lastKnown(site: Site, p: Pollutant): Obs | null {
  const times = [...site.readings.keys()].sort((a, b) => b - a);
  for (const t of times) {
    const r = site.readings.get(t)!;
    const v = readingValue(r, p);
    if (v != null) return {site, reading: r, t, value: v};
  }
  return null;
}

/** Fresh readings for an hour, as samples the map and the estimates share. */
export function freshObs(m: Monitors | null, hour: number | null, p: Pollutant): Obs[] {
  if (!m || hour == null) return [];
  return m.sites.flatMap((s) => {
    const o = freshReading(s, hour, p);
    return o ? [o] : [];
  });
}

export type Assessment =
  | {kind: 'measured'; value: number; obs: Obs; km: number}
  | {kind: 'estimated'; value: number; nearest: Obs; nearestKm: number; n: number; obsHour: number}
  | {kind: 'none'; reason: 'far' | 'stale' | 'nodata' | 'coverage' | 'history'; nearestKm: number | null; last: Obs | null};

/** Inverse-distance estimate within the pool, or null when the nearest fresh monitor is too far. */
export function estimateAt(at: LngLat, obs: Obs[]): {value: number; nearest: Obs; nearestKm: number; n: number} | null {
  let num = 0;
  let den = 0;
  let n = 0;
  let nearest: Obs | null = null;
  let nearestKm = Infinity;
  for (const o of obs) {
    const d = km(at, [o.site.lng, o.site.lat]);
    if (d < nearestKm) {
      nearestKm = d;
      nearest = o;
    }
    if (d > POOL_KM) continue;
    const w = 1 / Math.max(0.3, d) ** 2;
    num += w * o.value;
    den += w;
    n++;
  }
  if (!nearest || nearestKm > ESTIMATE_MAX_KM || den === 0) return null;
  return {value: num / den, nearest, nearestKm, n};
}

export function assess(at: LngLat, m: Monitors | null, hour: number | null, p: Pollutant): Assessment {
  if (!m || hour == null) return {kind: 'none', reason: 'nodata', nearestKm: null, last: null};
  const obs = freshObs(m, hour, p);
  // nearest monitor of any age, to explain a gap honestly
  let anyNearest: Site | null = null;
  let anyKm = Infinity;
  for (const s of m.sites) {
    const d = km(at, [s.lng, s.lat]);
    if (d < anyKm) {
      anyKm = d;
      anyNearest = s;
    }
  }
  const est = estimateAt(at, obs);
  if (est && est.nearestKm <= MEASURED_KM) return {kind: 'measured', value: est.nearest.value, obs: est.nearest, km: est.nearestKm};
  if (est) {
    const obsHour = Math.max(...obs.filter((o) => km(at, [o.site.lng, o.site.lat]) <= POOL_KM).map((o) => o.t));
    return {kind: 'estimated', value: est.value, nearest: est.nearest, nearestKm: est.nearestKm, n: est.n, obsHour};
  }
  // nothing usable: say why, and keep the last known value of the closest monitor if it has one
  const last = anyNearest && anyKm <= ESTIMATE_MAX_KM ? lastKnown(anyNearest, p) : null;
  const reason = !anyNearest ? 'nodata' : anyKm > ESTIMATE_MAX_KM ? 'far' : last ? 'stale' : 'nodata';
  return {kind: 'none', reason, nearestKm: Number.isFinite(anyKm) ? anyKm : null, last};
}

export const mi = (k: number) => (k < 0.3 ? `${Math.round(k * 3281).toLocaleString()} ft` : `${(k / 1.609).toFixed(k < 16 ? 1 : 0)} mi`);

/** The one-line provenance used on cards, rows and tooltips. */
export function provenance(a: Assessment): string {
  if (a.kind === 'measured') return `Measured at ${a.obs.site.name}`;
  if (a.kind === 'estimated') return `Estimated · nearest monitor ${mi(a.nearestKm)}`;
  if (a.reason === 'coverage') return 'Outside live coverage';
  if (a.reason === 'history') return 'No replay history here';
  if (a.reason === 'far') return 'No nearby measurements';
  if (a.reason === 'stale') return 'No current measurements';
  return 'No measurements';
}
