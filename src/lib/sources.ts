// Every live source the site reads. All are public, keyless and answer browsers directly (CORS),
// so the page needs no server of its own: each visitor's browser pulls the data itself.
import type {LngLat} from './geo';
import type {Pollutant} from './aqi';
import {bboxParam, type BBox} from './regions';

const ESRI_EPA = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/ArcGIS/rest/services';
const envelope = (b: BBox) => `geometry=${bboxParam(b)}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;
const CA = {west: -124.5, south: 32.4, east: -114.1, north: 42.1};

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
/** `region` is the detailed region the history belongs to, or 'overview' for the statewide current-only feed. */
export type Monitors = {sites: Site[]; hours: number[]; region: string};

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

const MONITOR_FIELDS = 'AQSID,SiteName,DataSource,Latitude,Longitude,LocalTimeString,OZONEPM_AQI,PM25,PM25_AQI,OZONE,OZONE_AQI,PM10,PM10_AQI';

/** A detailed region: every monitor in its box with its full history, about 26 hours. */
export async function fetchMonitors(region: string, box: BBox, signal?: AbortSignal): Promise<Monitors> {
  const url = `${ESRI_EPA}/Air_Now_Monitor_Data_Public/FeatureServer/0/query?where=1%3D1&${envelope(box)}&outFields=${MONITOR_FIELDS}&returnGeometry=false&resultRecordCount=6000&f=json`;
  return toMonitors(region, await getJson<{features: {attributes: AirNowRow}[]}>(url, signal));
}

/**
 * The statewide overview: every California monitor, only the last four hours, which is all the
 * freshness rule can use. About 1,600 rows instead of 10,000, so a phone gets the whole state cheaply.
 */
export async function fetchOverview(signal?: AbortSignal): Promise<Monitors> {
  const base = `${ESRI_EPA}/Air_Now_Monitor_Data_Public/FeatureServer/0/query`;
  const newest = await getJson<{features: {attributes: {t: number}}[]}>(
    `${base}?where=StateName%3D%27CA%27&outStatistics=${encodeURIComponent('[{"statisticType":"max","onStatisticField":"ValidTime","outStatisticFieldName":"t"}]')}&f=json`,
    signal,
  );
  const t = newest.features[0]?.attributes.t;
  if (!t) throw new Error('AirNow returned no California readings');
  const since = new Date(t - 3 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
  const where = encodeURIComponent(`StateName='CA' AND ValidTime >= TIMESTAMP '${since}'`);
  const j = await getJson<{features: {attributes: AirNowRow}[]}>(
    `${base}?where=${where}&outFields=${MONITOR_FIELDS}&returnGeometry=false&resultRecordCount=4000&f=json`,
    signal,
  );
  return toMonitors('overview', j);
}

function toMonitors(region: string, j: {features: {attributes: AirNowRow}[]}): Monitors {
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
  return {sites: list, hours: [...hours].sort((a, b) => a - b), region};
}

/** The overview plus a detailed region's history. Detailed sites win; overview fills the rest of the state. */
export function mergeMonitors(overview: Monitors | null, detail: Monitors | null): Monitors | null {
  if (!overview) return detail;
  if (!detail) return overview;
  const byId = new Map(overview.sites.map((s) => [s.id, s]));
  for (const s of detail.sites) byId.set(s.id, s);
  const hours = [...new Set([...detail.hours, ...overview.hours])].sort((a, b) => a - b);
  return {sites: [...byId.values()], hours, region: detail.region};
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

export async function fetchContours(box: BBox, signal?: AbortSignal): Promise<GeoJSON.FeatureCollection> {
  const url = `${ESRI_EPA}/AirNowLatestContoursCombined/FeatureServer/0/query?where=1%3D1&${envelope(box)}&outFields=gridcode,Timestamp&outSR=4326&geometryPrecision=4&maxAllowableOffset=0.004&f=geojson`;
  return getJson<GeoJSON.FeatureCollection>(url, signal);
}

// ---------------------------------------------------------------------------
// Open-Meteo: wind on a grid over the county, and the full picture at any point.

export type WindGrid = {cols: number; rows: number; u: Float32Array; v: Float32Array; speed: Float32Array; bbox: BBox; region: string};
// 42 points: Open-Meteo counts each point as a call, so the grid stays small enough for its free limits
const WIND_COLS = 7;
const WIND_ROWS = 6;

export async function fetchWind(region: string, DATA_BBOX: BBox, signal?: AbortSignal): Promise<WindGrid> {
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
  return {cols: WIND_COLS, rows: WIND_ROWS, u, v, speed, bbox: DATA_BBOX, region};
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
// National Weather Service alerts for California. Each lists the counties it covers (SAME codes,
// "0" + county FIPS), and the page shows only those for the selected place's region.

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
  counties: string[]; // county FIPS, e.g. 06019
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
      counties: (f.properties.geocode.SAME ?? []).map((c) => c.slice(1)),
    }));
}

// ---------------------------------------------------------------------------
// Wildfires: the national interagency feed of current incidents, all of California and its edges.

export async function fetchFires(signal?: AbortSignal): Promise<GeoJSON.FeatureCollection> {
  const wide = bboxParam(CA);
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

