// Pulls the statewide county outlines and the per-county tract files for detailed regions into
// public/data. Tracts are split by county so the browser loads only the counties in view.
// Run: node scripts/fetch-regions.mjs
import {writeFile, mkdir} from 'node:fs/promises';

const out = new URL('../public/data/', import.meta.url);
await mkdir(new URL('tracts/', out), {recursive: true});
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';
// CalEnviroScreen 5.0, final (OEHHA, released July 2026), on 2020 census tracts. Its tract IDs were
// checked against TIGERweb's 2020 tracts: Fresno 225 of 225 match, Los Angeles 2,495 of 2,498 (the 3
// left are water-only tracts with no population, which CalEnviroScreen does not score).
const CES = 'https://services1.arcgis.com/PCHfdHz4GlDNAhBb/arcgis/rest/services/calenviroscreen50results_F_070126_gdb/FeatureServer/2/query';
// official field → the short key the app uses
const FIELDS = {
  tract: 'tract', ApproxLoc: 'place', Population: 'pop', CIscoreP: 'CIscoreP', Pollution_Pctl: 'PollutionP',
  Ozone_Pctl: 'ozoneP', PM2_5_Pctl: 'pmP', Diesel_PM_Pctl: 'dieselP', Pesticides_Pctl: 'pestP', Tox_Rel_Pctl: 'RSEIhazP',
  Traffic_Pctl: 'trafficP', Cleanups_Pctl: 'cleanupsP', Haz_Waste_Pctl: 'hazP', SmATS_Pctl: 'SmATSP',
  Asthma_Pctl: 'asthmaP', PopCharPctl: 'PopCharP', Poverty_Pctl: 'povP',
};
// Detailed regions: Fresno County, and the Los Angeles pilot (LA, Orange, Riverside, San Bernardino, Ventura)
const DETAIL = ['06019', '06037', '06059', '06065', '06071', '06111'];

async function get(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url);
    if (r.ok) {
      const j = await r.json();
      if (!j.error) return j;
    }
    await new Promise((s) => setTimeout(s, 1500));
  }
  throw new Error(`failed ${url}`);
}
const rnd = (d) => (n) => Math.round(n * 10 ** d) / 10 ** d;
function roundCoords(c, r) {
  return typeof c[0] === 'number' ? [r(c[0]), r(c[1])] : c.map((x) => roundCoords(x, r));
}
function bboxOf(g) {
  const b = [180, 90, -180, -90];
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]);
    } else c.forEach(walk);
  };
  walk(g.coordinates);
  return b.map(rnd(3));
}

// All 58 counties, simplified: region outlines, the surface clip and which alerts apply to a place
const counties = await get(`${TIGER}/State_County/MapServer/1/query?where=STATE%3D%2706%27&outFields=GEOID,BASENAME&outSR=4326&maxAllowableOffset=0.006&f=geojson`);
counties.features = counties.features.map((f) => ({
  type: 'Feature',
  properties: {fips: f.properties.GEOID, name: f.properties.BASENAME, bbox: bboxOf(f.geometry)},
  geometry: {...f.geometry, coordinates: roundCoords(f.geometry.coordinates, rnd(3))},
})).sort((a, b) => a.properties.fips.localeCompare(b.properties.fips));
await writeFile(new URL('counties.json', out), JSON.stringify(counties));
console.log('counties.json', counties.features.length, Math.round(JSON.stringify(counties).length / 1024), 'KB');

const fields = Object.keys(FIELDS).join(',');
const index = [];
for (const fips of DETAIL) {
  const lo = Number(fips) * 1e6;
  const features = [];
  for (let off = 0; ; off += 1000) {
    const j = await get(`${CES}?where=tract%3E%3D${lo}%20AND%20tract%3C${lo + 1e6}&outFields=${fields}&outSR=4326&maxAllowableOffset=0.0005&resultOffset=${off}&resultRecordCount=1000&orderByFields=tract&f=geojson`);
    // rename to the app's keys; a missing value stays null, never zero
    for (const f of j.features) f.properties = Object.fromEntries(Object.entries(FIELDS).map(([from, to]) => [to, f.properties[from] ?? null]));
    features.push(...j.features);
    if (j.features.length < 1000) break;
  }
  for (const f of features) f.geometry.coordinates = roundCoords(f.geometry.coordinates, rnd(4));
  // big counties are cut into chunks of at most 300 tracts by repeated median splits, so a phone
  // looking at Santa Monica does not download the Antelope Valley
  const mid = (f) => { const b = bboxOf(f.geometry); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
  const cells = new Map();
  const split = (list, key) => {
    if (list.length <= 300) return cells.set(key, list);
    const box = bboxOf({coordinates: list.map((f) => mid(f))});
    const axis = box[2] - box[0] > (box[3] - box[1]) * 1.2 ? 0 : 1;
    const sorted = [...list].sort((p, q) => mid(p)[axis] - mid(q)[axis]);
    const h = sorted.length >> 1;
    split(sorted.slice(0, h), key + 'a');
    split(sorted.slice(h), key + 'b');
  };
  split(features, '');
  const n = cells.size;
  for (const [k, fs] of cells) {
    const file = n === 1 ? `${fips}.json` : `${fips}-${k}.json`;
    const text = JSON.stringify({type: 'FeatureCollection', features: fs});
    await writeFile(new URL(`tracts/${file}`, out), text);
    index.push({fips, file, n: fs.length, bbox: bboxOf({coordinates: fs.map((f) => f.geometry.coordinates)})});
    console.log(`tracts/${file}`, fs.length, Math.round(text.length / 1024), 'KB');
  }
}
await writeFile(new URL('tracts/index.json', out), JSON.stringify(index));
