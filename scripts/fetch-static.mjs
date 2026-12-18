// Pulls the slow-changing map data into public/data (county outlines and tracts: fetch-regions.mjs). Run: node scripts/fetch-static.mjs
// Live readings (monitors, contours, weather, alerts, fires) are fetched by the browser at run time.
import {writeFile, mkdir} from 'node:fs/promises';

const out = new URL('../public/data/', import.meta.url);
await mkdir(out, {recursive: true});

const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
const round = (n) => Math.round(n * 1e5) / 1e5;
function roundCoords(c) {
  return typeof c[0] === 'number' ? [round(c[0]), round(c[1])] : c.map(roundCoords);
}
async function save(name, gj) {
  for (const f of gj.features) f.geometry.coordinates = roundCoords(f.geometry.coordinates);
  const text = JSON.stringify(gj);
  await writeFile(new URL(name, out), text);
  console.log(name, gj.features.length, 'features', Math.round(text.length / 1024), 'KB');
}

// City of Fresno limits
await save(
  'fresno-city.json',
  await get(`${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/4/query?where=GEOID%3D%270627000%27&outFields=NAME&outSR=4326&maxAllowableOffset=0.0004&f=geojson`),
);

// Towns statewide: incorporated places (layer 4) and census-designated places (layer 5), as label points
const towns = {type: 'FeatureCollection', features: []};
for (const layer of [4, 5]) {
  const j = await get(
    `${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/${layer}/query?where=STATE%3D%2706%27&outFields=BASENAME,INTPTLAT,INTPTLON,AREALAND&returnGeometry=false&resultRecordCount=5000&f=json`,
  );
  if (j.error) throw new Error(JSON.stringify(j.error));
  for (const f of j.features ?? []) {
    const a = f.attributes;
    towns.features.push({
      type: 'Feature',
      // area in km², used only to rank which names label first
      properties: {name: a.BASENAME, area: Math.round(Number(a.AREALAND) / 1e6), incorporated: layer === 4},
      geometry: {type: 'Point', coordinates: [Number(a.INTPTLON), Number(a.INTPTLAT)]},
    });
  }
}
// compact rows [name, lng, lat, km², incorporated]: a quarter of the GeoJSON size for 1,600 places
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const rows = towns.features.map((f) => [f.properties.name, r4(f.geometry.coordinates[0]), r4(f.geometry.coordinates[1]), f.properties.area, f.properties.incorporated ? 1 : 0]);
await writeFile(new URL('towns.json', out), JSON.stringify(rows));
console.log('towns.json', rows.length, 'places', Math.round(JSON.stringify(rows).length / 1024), 'KB');

