// Builds src/lib/gazetteer.json: every California city, town and census-designated place, and every
// California ZIP (ZCTA) with its nearest place, from the Census Bureau's public-domain gazetteer files.
// It is the search fallback when the online geocoder is down.
// Usage: node scripts/build-gazetteer.mjs <2024_Gaz_place_national.txt> <2024_Gaz_zcta_national.txt>
import {readFileSync, writeFileSync} from 'node:fs';

const [placeFile, zctaFile] = process.argv.slice(2);
const rows = (f) =>
  readFileSync(f, 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map((l) => l.split('\t').map((s) => s.trim()));

const r5 = (n) => Math.round(Number(n) * 1e5) / 1e5;
const places = rows(placeFile)
  .filter((c) => c[0] === 'CA')
  .map((c) => [c[3].replace(/ (city|town|CDP)$/, ''), r5(c[10]), r5(c[11]), c[3].endsWith(' CDP') ? 0 : 1]);

// ZCTAs carry no state; California's ZIPs run 90001 to 96162
const nearest = (lat, lng) => {
  let best = null;
  let bd = Infinity;
  const k = Math.cos((lat * Math.PI) / 180);
  for (const p of places) {
    const d = (p[1] - lat) ** 2 + ((p[2] - lng) * k) ** 2 - (p[3] ? 0.004 : 0);
    if (d < bd) [bd, best] = [d, p[0]];
  }
  return best;
};
const zips = rows(zctaFile)
  .filter((c) => c[0] >= '90001' && c[0] <= '96162')
  .map((c) => [c[0], r5(c[5]), r5(c[6]), nearest(Number(c[5]), Number(c[6]))]);

const out = new URL('../src/lib/gazetteer.json', import.meta.url);
writeFileSync(out, JSON.stringify({source: 'US Census Bureau 2024 Gazetteer Files (public domain)', places, zips}));
console.log(places.length, 'places,', zips.length, 'ZIPs,', Math.round(JSON.stringify({places, zips}).length / 1024), 'KB');
