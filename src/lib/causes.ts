// CalEnviroScreen 4.0 (California OEHHA, 2021): percentiles statewide, 0 to 100, per census tract.
// These are long-run burdens, not today's readings: they show where pollution tends to come from
// and who carries it, which is what the overlap view compares against the live air.
import {useEffect, useState} from 'react';

export type CauseId =
  | 'PollutionP'
  | 'pmP'
  | 'ozoneP'
  | 'dieselP'
  | 'trafficP'
  | 'pestP'
  | 'RSEIhazP'
  | 'hazP'
  | 'cleanupsP'
  | 'asthmaP';

export const CAUSES: {id: CauseId; label: string; note: string; kind: 'source' | 'health' | 'total'}[] = [
  {id: 'PollutionP', label: 'All pollution burden', note: 'CalEnviroScreen pollution score, every indicator combined', kind: 'total'},
  {id: 'dieselP', label: 'Diesel exhaust', note: 'Diesel particles from trucks, trains and equipment', kind: 'source'},
  {id: 'trafficP', label: 'Traffic', note: 'Vehicle traffic near homes', kind: 'source'},
  {id: 'pestP', label: 'Pesticides', note: 'Agricultural pesticide use nearby', kind: 'source'},
  {id: 'RSEIhazP', label: 'Toxic releases', note: 'Chemical releases from industrial facilities', kind: 'source'},
  {id: 'hazP', label: 'Hazardous waste', note: 'Hazardous waste facilities and generators', kind: 'source'},
  {id: 'cleanupsP', label: 'Cleanup sites', note: 'Contaminated land being cleaned up', kind: 'source'},
  {id: 'pmP', label: 'PM2.5, yearly', note: 'Average fine-particle levels across the year', kind: 'source'},
  {id: 'ozoneP', label: 'Ozone, summer', note: 'Summer ozone levels across the year', kind: 'source'},
  {id: 'asthmaP', label: 'Asthma ER visits', note: 'Emergency visits for asthma, a sign of who the air hurts', kind: 'health'},
];

export type TractProps = {
  tract: number;
  ACS2019TotalPop: number;
  CIscoreP: number;
  asthma: number;
  pm: number;
  diesel: number;
  traffic: number;
} & Record<CauseId, number | null>;

export type Static = {
  county: GeoJSON.Feature | null;
  city: GeoJSON.Feature | null;
  towns: GeoJSON.FeatureCollection<GeoJSON.Point, {name: string; area: number; incorporated: boolean}> | null;
  tracts: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, TractProps> | null;
};

const base = import.meta.env.BASE_URL;
const load = (f: string) => fetch(`${base}data/${f}`).then((r) => r.json());

export function useStatic(): Static {
  const [s, set] = useState<Static>({county: null, city: null, towns: null, tracts: null});
  useEffect(() => {
    Promise.all([load('county.json'), load('fresno-city.json'), load('towns.json'), load('tracts.json')]).then(
      ([county, city, towns, tracts]) => {
        // the feed marks missing percentiles as negative numbers
        for (const f of tracts.features) for (const c of CAUSES) if (!(f.properties[c.id] >= 0)) f.properties[c.id] = null;
        set({county: county.features[0], city: city.features[0], towns, tracts});
      },
    );
  }, []);
  return s;
}

/** A place name for any point; inside Fresno it adds a side of town, which is how people locate themselves there. */
export function placeName(towns: Static['towns'], at: [number, number]): string | null {
  const town = nearestTown(towns, at);
  if (town !== 'Fresno') return town;
  const [x, y] = [-119.7871, 36.7378];
  const k = Math.cos((y * Math.PI) / 180);
  const dx = (at[0] - x) * k * 111;
  const dy = (at[1] - y) * 111;
  if (Math.hypot(dx, dy) < 2.2) return 'Downtown Fresno';
  const ang = (Math.atan2(dx, dy) * 180) / Math.PI;
  const sides = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
  return `${sides[Math.round((((ang % 360) + 360) % 360) / 45) % 8]} Fresno`;
}

export function nearestTown(towns: Static['towns'], at: [number, number]): string | null {
  if (!towns) return null;
  let best: string | null = null;
  let bestD = Infinity;
  const k = Math.cos((at[1] * Math.PI) / 180);
  for (const f of towns.features) {
    const [x, y] = f.geometry.coordinates;
    // bigger towns pull a little harder, so a point in a city is named after the city
    const d = Math.hypot((x - at[0]) * k, y - at[1]) / (1 + Math.log1p(f.properties.area) * 0.35);
    if (d < bestD) {
      bestD = d;
      best = f.properties.name;
    }
  }
  return best;
}
