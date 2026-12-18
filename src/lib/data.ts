// Files built every three hours by .github/workflows/data.yml (scripts/build-data.mjs) and published
// on the repository's `data` branch: daily AQI history per monitor and NOAA's satellite smoke plumes.
import {km, type LngLat} from './geo';
import {ESTIMATE_MAX_KM} from './trust';

export const DATA_BASE = 'https://raw.githubusercontent.com/Cardin-Ia/airshed/data/';

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(DATA_BASE + path, {signal});
  if (!r.ok) throw new Error(`${path} answered ${r.status}`);
  return r.json() as Promise<T>;
}
// in development, ?test=smoke-down and ?test=history-down simulate a dead feed
const forcedDown = (what: string) => import.meta.env.DEV && new URLSearchParams(location.search).get('test') === `${what}-down`;

// ---- smoke -------------------------------------------------------------------------------------------
export type SmokeProps = {density: 'Light' | 'Medium' | 'Heavy' | string; start: string | null; end: string | null; satellite: string | null};
export type Smoke = GeoJSON.FeatureCollection<GeoJSON.Polygon, SmokeProps> & {
  status: 'ok' | 'unavailable';
  day?: string;
  file?: string;
  checked?: string;
  plumesInFile?: number;
  error?: string;
};

/** NOAA HMS smoke. A feed that is down or more than a day old is an error, never "no smoke". */
export async function fetchSmoke(signal?: AbortSignal): Promise<Smoke> {
  if (forcedDown('smoke')) throw new Error('Smoke feed unavailable (simulated)');
  const s = await getJson<Smoke>('smoke.json', signal);
  if (s.status !== 'ok') throw new Error(`NOAA smoke file unavailable: ${s.error ?? 'unknown error'}`);
  if (s.checked && Date.now() - Date.parse(s.checked) > 24 * 3600e3) throw new Error('Smoke file is more than a day old');
  return s;
}

/** Earliest start and latest end among the plumes: the satellite observation window. */
export function smokeWindow(s: Smoke | null): {from: number; to: number} | null {
  const t = (s?.features ?? []).flatMap((f) => [f.properties.start, f.properties.end]).filter((x): x is string => !!x).map(Date.parse);
  return t.length ? {from: Math.min(...t), to: Math.max(...t)} : null;
}

// ---- daily history -------------------------------------------------------------------------------------
type SiteRow = [id: string, name: string, lat: number, lng: number, days: number, lastDay: string];
export type HistoryIndex = {built: string; window: [string, string]; aqs: boolean; sites: SiteRow[]};
export type DayRow = [day: string, aqi: number, dominant: string, source: 'aqs' | 'airnow'];
export type SiteHistory = {id: string; name: string; lat: number; lng: number; days: DayRow[]};

export async function fetchHistoryIndex(signal?: AbortSignal): Promise<HistoryIndex> {
  if (forcedDown('history')) throw new Error('History feed unavailable (simulated)');
  return getJson<HistoryIndex>('history/sites.json', signal);
}
export async function fetchSiteHistory(id: string, signal?: AbortSignal): Promise<SiteHistory> {
  if (!/^\d{9}$/.test(id)) throw new Error('Not a monitor id');
  return getJson<SiteHistory>(`history/site/${id}.json`, signal);
}

/**
 * Which station's history to show. A picked monitor is used as is. A place uses the nearest monitor
 * with daily records within 25 km (16 mi), the same reach as the live estimate. No averaging across
 * stations, so every value on the chart was measured at one named place.
 */
export function pickStation(index: HistoryIndex | null, at: LngLat, siteId: string | null): {id: string; name: string; km: number} | null {
  if (!index) return null;
  if (siteId) {
    const s = index.sites.find((x) => x[0] === siteId);
    if (s) return {id: s[0], name: s[1], km: km(at, [s[3], s[2]])};
  }
  let best: {id: string; name: string; km: number} | null = null;
  for (const s of index.sites) {
    const d = km(at, [s[3], s[2]]);
    if (d <= ESTIMATE_MAX_KM && (!best || d < best.km)) best = {id: s[0], name: s[1], km: d};
  }
  return best;
}

// ---- modeled daily peak, for comparison only -------------------------------------------------------------
/** Daily maximum of the CAMS model's hourly US AQI (Open-Meteo), keyed by local date. Modeled, not measured. */
export async function fetchModeledDaily([lng, lat]: LngLat, signal?: AbortSignal): Promise<Map<string, number>> {
  const r = await fetch(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&hourly=us_aqi&past_days=92&forecast_days=1&timezone=America%2FLos_Angeles`,
    {signal},
  );
  if (!r.ok) throw new Error(`Open-Meteo answered ${r.status}`);
  const j = (await r.json()) as {hourly: {time: string[]; us_aqi: (number | null)[]}};
  const out = new Map<string, number>();
  j.hourly.time.forEach((t, i) => {
    const v = j.hourly.us_aqi[i];
    if (v == null) return;
    const day = t.slice(0, 10);
    out.set(day, Math.max(out.get(day) ?? -1, v));
  });
  return out;
}
