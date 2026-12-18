// Pulls the slow-changing map data into public/data. Run: node scripts/fetch-static.mjs
// Live readings (monitors, contours, weather, alerts, fires) are fetched by the browser at run time.
import {writeFile, mkdir} from 'node:fs/promises';

const out = new URL('../public/data/', import.meta.url);
await mkdir(out, {recursive: true});

const BBOX = '-120.92,35.90,-118.36,37.59';
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';
const CES =
  'https://services1.arcgis.com/PCHfdHz4GlDNAhBb/arcgis/rest/services/CalEnviroScreen_4_0_Results_/FeatureServer/0/query';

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

// Fresno County outline
await save(
  'county.json',
  await get(`${TIGER}/State_County/MapServer/1/query?where=GEOID%3D%2706019%27&outFields=NAME&outSR=4326&maxAllowableOffset=0.0008&f=geojson`),
);

// City of Fresno limits
await save(
  'fresno-city.json',
  await get(`${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/4/query?where=GEOID%3D%270627000%27&outFields=NAME&outSR=4326&maxAllowableOffset=0.0004&f=geojson`),
);

// Towns: incorporated places (layer 4) and census-designated places (layer 5), as label points
const towns = {type: 'FeatureCollection', features: []};
for (const layer of [4, 5]) {
  const j = await get(
    `${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/${layer}/query?where=STATE%3D%2706%27&geometry=${BBOX}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=BASENAME,INTPTLAT,INTPTLON,AREALAND&returnGeometry=false&f=json`,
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
await save('towns.json', towns);

// CalEnviroScreen 4.0, Fresno County tracts (FIPS 06019), with the indicators the map uses
const fields = [
  'tract', 'ACS2019TotalPop', 'CIscoreP', 'PollutionP', 'ozoneP', 'pmP', 'dieselP', 'pestP', 'RSEIhazP',
  'trafficP', 'cleanupsP', 'hazP', 'swisP', 'asthma', 'asthmaP', 'lbwP', 'cvdP', 'povP', 'pm', 'diesel', 'traffic',
].join(',');
await save(
  'tracts.json',
  await get(`${CES}?where=tract%3E%3D6019000000%20AND%20tract%3C6020000000&outFields=${fields}&outSR=4326&maxAllowableOffset=0.0006&f=geojson`),
);
