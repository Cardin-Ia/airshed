// Every live source the site reads. All are public, keyless and answer browsers directly (CORS),
// so the page needs no server of its own: each visitor's browser pulls the data itself.
import {DATA_BBOX, type LngLat} from './geo';
import type {Pollutant} from './aqi';

const ESRI_EPA = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/ArcGIS/rest/services';
const bboxParam = `${DATA_BBOX.west},${DATA_BBOX.south},${DATA_BBOX.east},${DATA_BBOX.north}`;
const envelope = `geometry=${bboxParam}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, {signal});
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  const j = await r.json();
  if (j && typeof j === 'object' && 'error' in j && j.error) throw new Error(`${new URL(url).hostname}: ${JSON.stringify(j.error).slice(0, 120)}`);
  return j as T;
}

// ---------------------------------------------------------------------------
// AirNow monitors: EPA's public feed of regulatory monitors, about 26 hourly readings each.

export type Reading = {
  aqi: number | null;
  pm25: number | null;
  pm25Aqi: number | null;
  ozone: number | null;
  ozoneAqi: number | null;
  pm10: number | null;
  pm10Aqi: number | null;
};
export type Site = {
  id: string;
  name: string;
  agency: string;
  lng: number;
  lat: number;
  readings: Map<number, Reading>;
};
export type Monitors = {sites: Site[]; hours: number[]};

type AirNowRow = {
  AQSID: string;
  SiteName: string | null;
  DataSource: string | null;
  Latitude: number;
  Longitude: number;
  LocalTimeString: string;
  OZONEPM_AQI: number | null;
  PM25: number | null;
  PM25_AQI: number | null;
  OZONE: number | null;
  OZONE_AQI: number | null;
  PM10: number | null;
  PM10_AQI: number | null;
};

/** "2026-12-17 19:00:00 GMT-8" → epoch ms */
function parseLocal(s: string): number {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) GMT([+-]\d+)/.exec(s);
  if (!m) return NaN;
  const off = Number(m[3]);
  const sign = off < 0 ? '-' : '+';
  return Date.parse(`${m[1]}T${m[2]}${sign}${String(Math.abs(off)).padStart(2, '0')}:00`);
}
const num = (v: number | null | undefined) => (v == null || !Number.isFinite(v) || v < 0 ? null : v);

export async function fetchMonitors(signal?: AbortSignal): Promise<Monitors> {
  const fields =
    'AQSID,SiteName,DataSource,Latitude,Longitude,LocalTimeString,OZONEPM_AQI,PM25,PM25_AQI,OZONE,OZONE_AQI,PM10,PM10_AQI';
  const url = `${ESRI_EPA}/Air_Now_Monitor_Data_Public/FeatureServer/0/query?where=1%3D1&${envelope}&outFields=${fields}&returnGeometry=false&resultRecordCount=4000&f=json`;
  const j = await getJson<{features: {attributes: AirNowRow}[]}>(url, signal);
  const sites = new Map<string, Site>();
  const hours = new Set<number>();
  for (const {attributes: a} of j.features) {
    const t = parseLocal(a.LocalTimeString);
    if (!Number.isFinite(t)) continue;
    let site = sites.get(a.AQSID);
    if (!site) {
      site = {
        id: a.AQSID,
        // some temporary monitors carry only an ID as their name
        name:
          a.SiteName && !/^[0-9A-Z]{8,}$/.test(a.SiteName.trim())
            ? a.SiteName.replace(/\s*-\s*/g, ' – ').trim()
            : `Temporary monitor, ${(a.DataSource ?? 'unknown agency').replace(/ Unified APCD$/, '')}`,
        agency: a.DataSource ?? 'Unknown agency',
        lng: a.Longitude,
        lat: a.Latitude,
        readings: new Map(),
      };
      sites.set(a.AQSID, site);
    }
    const r: Reading = {
      aqi: num(a.OZONEPM_AQI),
      pm25: num(a.PM25),
      pm25Aqi: num(a.PM25_AQI),
      ozone: num(a.OZONE),
      ozoneAqi: num(a.OZONE_AQI),
      pm10: num(a.PM10),
      pm10Aqi: num(a.PM10_AQI),
    };
    if (r.aqi == null) {
      const parts = [r.pm25Aqi, r.ozoneAqi, r.pm10Aqi].filter((v): v is number => v != null);
      r.aqi = parts.length ? Math.max(...parts) : null;
    }
    site.readings.set(t, r);
    hours.add(t);
  }
  // keep only sites that reported anything at all
  const list = [...sites.values()].filter((s) => [...s.readings.values()].some((r) => r.aqi != null));
  return {sites: list, hours: [...hours].sort((a, b) => a - b)};
}

export function readingValue(r: Reading | undefined, p: Pollutant): number | null {
  if (!r) return null;
  if (p === 'pm25') return r.pm25Aqi;
  if (p === 'ozone') return r.ozoneAqi;
  if (p === 'pm10') return r.pm10Aqi;
  return r.aqi;
}

/** The newest reading at or before `hour`, if it is no older than three hours. */
export function readingAt(site: Site, hour: number): Reading | undefined {
  for (let t = hour; t >= hour - 3 * 3600e3; t -= 3600e3) {
    const r = site.readings.get(t);
    if (r) return r;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// AirNow official AQI contours (combined PM2.5 and ozone), the surface AirNow itself draws.

export async function fetchContours(signal?: AbortSignal): Promise<GeoJSON.FeatureCollection> {
  const url = `${ESRI_EPA}/AirNowLatestContoursCombined/FeatureServer/0/query?where=1%3D1&${envelope}&outFields=gridcode,Timestamp&outSR=4326&geometryPrecision=4&maxAllowableOffset=0.004&f=geojson`;
  return getJson<GeoJSON.FeatureCollection>(url, signal);
}

// ---------------------------------------------------------------------------
// Open-Meteo: wind on a grid over the county, and the full picture at any point.

export type WindGrid = {cols: number; rows: number; u: Float32Array; v: Float32Array; speed: Float32Array};
// 42 points: Open-Meteo counts each point as a call, so the grid stays small enough for its free limits
const WIND_COLS = 7;
const WIND_ROWS = 6;

export async function fetchWind(signal?: AbortSignal): Promise<WindGrid> {
  const lats: number[] = [];
  const lngs: number[] = [];
  for (let r = 0; r < WIND_ROWS; r++)
    for (let c = 0; c < WIND_COLS; c++) {
      lats.push(+(DATA_BBOX.north - ((DATA_BBOX.north - DATA_BBOX.south) * r) / (WIND_ROWS - 1)).toFixed(3));
      lngs.push(+(DATA_BBOX.west + ((DATA_BBOX.east - DATA_BBOX.west) * c) / (WIND_COLS - 1)).toFixed(3));
    }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lngs.join(',')}&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms`;
  const j = await getJson<{current: {wind_speed_10m: number; wind_direction_10m: number}}[]>(url, signal);
  const n = WIND_COLS * WIND_ROWS;
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  const speed = new Float32Array(n);
  j.forEach((loc, i) => {
    const s = loc.current.wind_speed_10m;
    // direction is where the wind comes FROM; the air moves the other way
    const rad = ((loc.current.wind_direction_10m + 180) * Math.PI) / 180;
    u[i] = s * Math.sin(rad);
    v[i] = s * Math.cos(rad);
    speed[i] = s;
  });
  return {cols: WIND_COLS, rows: WIND_ROWS, u, v, speed};
}

export type Hourly = {time: number[]; [key: string]: number[]};
export type PointData = {
  at: LngLat;
  air: {
    current: Record<string, number> & {time: number};
    hourly: Hourly;
    gridLat: number;
    gridLng: number;
  };
  weather: {
    current: Record<string, number> & {time: number};
    hourly: Hourly;
  };
};

type OMResponse = {
  latitude: number;
  longitude: number;
  current: Record<string, number | string>;
  hourly: Record<string, (number | null)[] | string[]>;
};

function toHourly(h: OMResponse['hourly']): Hourly {
  const out: Hourly = {time: (h.time as number[]).map((t) => t * 1000)};
  for (const [k, arr] of Object.entries(h)) if (k !== 'time') out[k] = (arr as (number | null)[]).map((x) => x ?? NaN);
  return out;
}
function toCurrent(c: OMResponse['current']) {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(c)) out[k] = k === 'time' ? Number(v) * 1000 : Number(v);
  return out as Record<string, number> & {time: number};
}

export async function fetchPoint([lng, lat]: LngLat, signal?: AbortSignal): Promise<PointData> {
  const q = `latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&timeformat=unixtime&timezone=America%2FLos_Angeles`;
  const airVars = 'us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,carbon_monoxide,sulphur_dioxide';
  const [air, wx] = await Promise.all([
    getJson<OMResponse>(
      `https://air-quality-api.open-meteo.com/v1/air-quality?${q}&current=${airVars}&hourly=us_aqi,pm2_5,ozone,nitrogen_dioxide&past_days=3&forecast_days=4`,
      signal,
    ),
    getJson<OMResponse>(
      `https://api.open-meteo.com/v1/forecast?${q}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,surface_pressure&hourly=temperature_2m,temperature_850hPa,boundary_layer_height,wind_speed_10m,visibility&past_days=1&forecast_days=3&temperature_unit=fahrenheit&wind_speed_unit=mph`,
      signal,
    ),
  ]);
  return {
    at: [lng, lat],
    air: {current: toCurrent(air.current), hourly: toHourly(air.hourly), gridLat: air.latitude, gridLng: air.longitude},
    weather: {current: toCurrent(wx.current), hourly: toHourly(wx.hourly)},
  };
}

// ---------------------------------------------------------------------------
// National Weather Service alerts for Fresno County (SAME code 006019).

export type Alert = {
  id: string;
  event: string;
  headline: string;
  severity: string;
  urgency: string;
  effective: string | null;
  ends: string | null;
  description: string;
  instruction: string;
  sender: string;
  url: string;
};

export async function fetchAlerts(signal?: AbortSignal): Promise<Alert[]> {
  type F = {
    id: string;
    properties: {
      event: string;
      headline: string | null;
      severity: string;
      urgency: string;
      effective: string | null;
      onset: string | null;
      ends: string | null;
      expires: string | null;
      description: string | null;
      instruction: string | null;
      senderName: string | null;
      geocode: {SAME?: string[]};
      '@id': string;
    };
  };
  const j = await getJson<{features: F[]}>('https://api.weather.gov/alerts/active?area=CA', signal);
  return j.features
    .filter((f) => f.properties.geocode.SAME?.includes('006019'))
    .map((f) => ({
      id: f.id,
      event: f.properties.event,
      headline: f.properties.headline ?? f.properties.event,
      severity: f.properties.severity,
      urgency: f.properties.urgency,
      effective: f.properties.onset ?? f.properties.effective,
      ends: f.properties.ends ?? f.properties.expires,
      description: f.properties.description ?? '',
      instruction: f.properties.instruction ?? '',
      sender: f.properties.senderName ?? 'National Weather Service',
      url: f.properties['@id'],
    }));
}

// ---------------------------------------------------------------------------
// Wildfires: the national interagency feed of current incidents, within about 200 km.

export async function fetchFires(signal?: AbortSignal): Promise<GeoJSON.FeatureCollection> {
  const wide = `${DATA_BBOX.west - 1.2},${DATA_BBOX.south - 1.2},${DATA_BBOX.east + 1.2},${DATA_BBOX.north + 1.2}`;
  const url = `https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query?where=IncidentTypeCategory%3D%27WF%27&geometry=${wide}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=IncidentName,IncidentSize,PercentContained,FireDiscoveryDateTime&outSR=4326&f=geojson`;
  const all = await getJson<GeoJSON.FeatureCollection>(url, signal);
  // The "current" feed keeps every incident until it is declared out: test records, tenth-of-an-acre
  // starts and months-old fires that are fully contained. Keep only fires that can still put smoke in the air.
  const since = Date.now() - 45 * 86400e3;
  return {
    ...all,
    features: all.features.filter((f) => {
      const p = f.properties ?? {};
      return (
        !/test/i.test(String(p.IncidentName)) &&
        Number(p.IncidentSize) >= 10 &&
        !(Number(p.PercentContained) >= 100) &&
        Number(p.FireDiscoveryDateTime) >= since
      );
    }),
  };
}

// ---------------------------------------------------------------------------
// Place search (Photon, OpenStreetMap), kept to the county.

export type Place = {name: string; detail: string; at: LngLat};
export async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
  const bbox = `${DATA_BBOX.west},${DATA_BBOX.south},${DATA_BBOX.east},${DATA_BBOX.north}`;
  type P = {properties: Record<string, string | undefined>; geometry: {coordinates: LngLat}};
  const j = await getJson<{features: P[]}>(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&bbox=${bbox}&limit=6&lang=en`,
    signal,
  );
  return j.features.map((f) => {
    const p = f.properties;
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const name = p.name ?? street ?? 'Unnamed place';
    const detail = [p.name ? street : '', p.city ?? p.district, p.postcode].filter(Boolean).join(', ');
    return {name, detail, at: f.geometry.coordinates};
  });
}
