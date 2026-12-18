// Builds the slow data the browser should not assemble itself, into an output folder that a GitHub
// Action publishes on the `data` branch (the site reads it from raw.githubusercontent.com):
//   history/sites.json, history/site/<AQSID>.json  daily AQI per California monitor, last 92 days
//   smoke.json                                     NOAA HMS satellite smoke plumes over California
// Run: node scripts/build-data.mjs <outDir>   (re-uses <outDir>/history/days/*.json from earlier runs)
// Daily AQI comes from EPA AQS where a key is set (AQS_EMAIL, AQS_KEY) and has the day; otherwise from
// AirNow's daily files, which are preliminary. A day with neither stays missing: nothing is estimated.
import {mkdir, readFile, writeFile, readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

const OUT = process.argv[2] ?? 'data-out';
const DAYS = 92;
const UA = {'User-Agent': 'Airshed data build (+https://airshed.pages.dev)'};
await mkdir(join(OUT, 'history', 'days'), {recursive: true});
await mkdir(join(OUT, 'history', 'site'), {recursive: true});

async function get(url, as = 'text') {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, {headers: UA, signal: AbortSignal.timeout(30000)});
      if (r.status === 404) return null;
      if (r.ok) return as === 'json' ? r.json() : r.text();
    } catch {
      /* retry */
    }
    await new Promise((s) => setTimeout(s, 2000 * (i + 1)));
  }
  throw new Error(`failed ${url}`);
}
const ymd = (d) => d.toISOString().slice(0, 10);

// ---- AirNow daily files: one per day, every US site, ~0.5 MB --------------------------------------
// Columns: date|AQSID|site|parameter|units|value|averaging hours|agency|AQI|category|lat|lon|full AQSID
const POLLUTANT = {'OZONE-8HR': 'Ozone', 'PM2.5-24hr': 'PM2.5', 'PM10-24hr': 'PM10', 'NO2-1HR': 'NO2', 'CO-8hr': 'CO', 'SO2-1HR': 'SO2'};
function parseAirNow(text) {
  const sites = {};
  for (const line of text.split('\n')) {
    const c = line.split('|');
    if (c.length < 13 || !c[1].startsWith('06')) continue; // California: state FIPS 06
    const name = POLLUTANT[c[3]];
    const aqi = Number(c[8]);
    if (!name || !(aqi >= 0)) continue;
    const s = (sites[c[1]] ??= {name: c[2].trim(), lat: Number(c[10]), lng: Number(c[11]), p: {}});
    s.p[name] = Math.max(s.p[name] ?? -1, aqi);
  }
  return sites;
}

const today = new Date();
const days = [];
for (let i = 1; i <= DAYS; i++) days.push(ymd(new Date(today.getTime() - i * 86400e3)));
let fetched = 0;
for (const day of days) {
  const file = join(OUT, 'history', 'days', `${day}.json`);
  // the last three days are re-read: AirNow revises recent daily values
  const age = (today - new Date(day)) / 86400e3;
  if (existsSync(file) && age > 4) continue;
  const [y, m, d] = day.split('-');
  const text = await get(`https://files.airnowtech.org/airnow/${y}/${y}${m}${d}/daily_data_v2.dat`);
  if (text == null) continue; // not posted (yet): the day stays missing
  await writeFile(file, JSON.stringify({day, source: 'airnow', sites: parseAirNow(text)}));
  fetched++;
}
console.log('AirNow days fetched', fetched);

// ---- AQS (optional): certified and quality-assured daily data, usually weeks to months behind ---------
const aqs = {}; // aqs[site][day] = {p: {pollutant: aqi}}
if (process.env.AQS_EMAIL && process.env.AQS_KEY) {
  const params = {88101: 'PM2.5', 44201: 'Ozone', 81102: 'PM10'};
  const first = days.at(-1);
  const last = days[0];
  // AQS wants begin and end dates in the same year
  const spans = first.slice(0, 4) === last.slice(0, 4) ? [[first, last]] : [[first, `${first.slice(0, 4)}-12-31`], [`${last.slice(0, 4)}-01-01`, last]];
  for (const [b, e] of spans) {
    const url = `https://aqs.epa.gov/data/api/dailyData/byState?email=${encodeURIComponent(process.env.AQS_EMAIL)}&key=${encodeURIComponent(process.env.AQS_KEY)}&param=${Object.keys(params).join(',')}&bdate=${b.replaceAll('-', '')}&edate=${e.replaceAll('-', '')}&state=06`;
    const j = await get(url, 'json').catch((err) => (console.log('AQS failed:', err.message), null));
    for (const r of j?.Data ?? []) {
      if (r.aqi == null || !(r.aqi >= 0)) continue;
      const id = `${r.state_code}${r.county_code}${r.site_number}`;
      const day = (aqs[id] ??= {})[r.date_local] ??= {p: {}};
      const name = params[r.parameter_code];
      day.p[name] = Math.max(day.p[name] ?? -1, r.aqi);
    }
  }
  console.log('AQS sites', Object.keys(aqs).length);
} else console.log('AQS not configured: AirNow daily values only');

// ---- per-site series -------------------------------------------------------------------------------
const meta = {};
const series = {};
const dayFiles = (await readdir(join(OUT, 'history', 'days'))).filter((f) => f.endsWith('.json')).sort();
const keep = new Set(days);
for (const f of dayFiles) {
  const {day, sites} = JSON.parse(await readFile(join(OUT, 'history', 'days', f), 'utf8'));
  if (!keep.has(day)) continue;
  for (const [id, s] of Object.entries(sites)) {
    meta[id] = {name: s.name, lat: s.lat, lng: s.lng};
    (series[id] ??= {})[day] = {p: s.p, src: 'airnow'};
  }
}
for (const [id, byDay] of Object.entries(aqs))
  for (const [day, v] of Object.entries(byDay)) if (keep.has(day)) (series[id] ??= {})[day] = {p: v.p, src: 'aqs'};

const index = [];
for (const [id, byDay] of Object.entries(series)) {
  if (!meta[id]) continue; // AQS-only site with no location from AirNow: skip rather than guess
  const rows = Object.entries(byDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => {
      const [dom, aqi] = Object.entries(v.p).sort((a, b) => b[1] - a[1])[0];
      return [day, aqi, dom, v.src];
    });
  await writeFile(join(OUT, 'history', 'site', `${id}.json`), JSON.stringify({id, ...meta[id], days: rows}));
  index.push([id, meta[id].name, meta[id].lat, meta[id].lng, rows.length, rows.at(-1)[0]]);
}
await writeFile(
  join(OUT, 'history', 'sites.json'),
  JSON.stringify({built: new Date().toISOString(), window: [days.at(-1), days[0]], aqs: !!process.env.AQS_KEY, sites: index}),
);
console.log('history sites', index.length);

// ---- NOAA HMS smoke --------------------------------------------------------------------------------
// Analysts draw plumes on GOES imagery several times a day into one file per UTC day. Use today's file,
// or yesterday's before today's first analysis. Plumes under cloud cannot be seen and are not drawn.
const CA = {west: -127, south: 30, east: -111, north: 45}; // California with a margin for plumes drifting in
const hmsTime = (s) => {
  const m = /(\d{4})(\d{3}) (\d{2})(\d{2})UTC/.exec(s ?? '');
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), 0, 1, Number(m[3]), Number(m[4])));
  d.setUTCDate(Number(m[2]));
  return d.toISOString();
};
let smoke = {status: 'unavailable', error: 'No HMS file found for today or yesterday', features: []};
for (const back of [0, 1]) {
  const d = new Date(Date.now() - back * 86400e3);
  const [y, mo, da] = ymd(d).split('-');
  const url = `https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/${y}/${mo}/hms_smoke${y}${mo}${da}.kml`;
  let kml;
  try {
    kml = await get(url);
  } catch (e) {
    smoke = {status: 'unavailable', error: e.message, features: []};
    continue;
  }
  if (kml == null) continue;
  const features = [];
  for (const pm of kml.split('<Placemark').slice(1)) {
    const desc = /<description>([\s\S]*?)<\/description>/.exec(pm)?.[1] ?? '';
    const coords = /<coordinates>([\s\S]*?)<\/coordinates>/.exec(pm)?.[1];
    if (!coords) continue;
    const ring = coords.trim().split(/\s+/).map((t) => t.split(',').slice(0, 2).map((n) => Math.round(Number(n) * 1000) / 1000));
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    if (Math.max(...xs) < CA.west || Math.min(...xs) > CA.east || Math.max(...ys) < CA.south || Math.min(...ys) > CA.north) continue;
    features.push({
      type: 'Feature',
      properties: {
        density: /Density:\s*(\w+)/.exec(desc)?.[1] ?? 'Unknown',
        start: hmsTime(/Start Time:\s*([^<]+)/.exec(desc)?.[1]),
        end: hmsTime(/End Time:\s*([^<]+)/.exec(desc)?.[1]),
        satellite: /Satellite:\s*([^<]+)/.exec(desc)?.[1]?.trim() ?? null,
      },
      geometry: {type: 'Polygon', coordinates: [ring]},
    });
  }
  smoke = {status: 'ok', day: `${y}-${mo}-${da}`, file: url, checked: new Date().toISOString(), plumesInFile: kml.split('<Placemark').length - 1, features};
  break;
}
await writeFile(join(OUT, 'smoke.json'), JSON.stringify({type: 'FeatureCollection', ...smoke}));
console.log('smoke', smoke.status, smoke.day ?? '', smoke.features.length, 'plumes near California');
