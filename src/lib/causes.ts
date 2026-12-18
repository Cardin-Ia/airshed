// Long-term pollution burden: CalEnviroScreen 5.0 (California OEHHA, final, July 2026), percentiles
// against every California census tract (2020 tracts), 0 to 100. These are multi-year burdens built
// from data that ends a year or more before release, not today's air: the page compares them with the
// live estimate side by side and never claims one causes the other.
import {useEffect, useMemo, useRef, useState} from 'react';
import {boxesTouch, type BBox, type Region} from './regions';
import {inPolygon, type LngLat} from './geo';

/** The neighborhood filter: today's estimate in the unhealthy range AND a burden in California's top tenth. */
export const AIR_CUT = 101;
export const BURDEN_CUT = 90;

export type CauseId =
  | 'PollutionP'
  | 'CIscoreP'
  | 'pmP'
  | 'ozoneP'
  | 'dieselP'
  | 'trafficP'
  | 'pestP'
  | 'RSEIhazP'
  | 'SmATSP'
  | 'hazP'
  | 'cleanupsP'
  | 'asthmaP';

export const CAUSES: {id: CauseId; label: string; note: string; kind: 'source' | 'health' | 'total'}[] = [
  {id: 'PollutionP', label: 'All pollution burden', note: 'CalEnviroScreen pollution burden, every exposure and environmental indicator combined', kind: 'total'},
  {id: 'CIscoreP', label: 'Overall CalEnviroScreen score', note: 'Pollution burden combined with population sensitivity, such as health and poverty', kind: 'total'},
  {id: 'dieselP', label: 'Diesel particles', note: 'Diesel particle emissions from trucks, trains and equipment', kind: 'source'},
  {id: 'trafficP', label: 'Traffic', note: 'Vehicle traffic near homes', kind: 'source'},
  {id: 'pestP', label: 'Pesticides', note: 'Agricultural pesticide use nearby', kind: 'source'},
  {id: 'RSEIhazP', label: 'Toxic releases', note: 'Chemical releases from industrial facilities', kind: 'source'},
  {id: 'SmATSP', label: 'Small air toxic sites', note: 'Small sources of toxic air emissions, such as auto body shops and gas stations (new in 5.0)', kind: 'source'},
  {id: 'hazP', label: 'Hazardous waste', note: 'Hazardous waste facilities and generators', kind: 'source'},
  {id: 'cleanupsP', label: 'Cleanup sites', note: 'Contaminated land being cleaned up', kind: 'source'},
  {id: 'pmP', label: 'PM2.5, multi-year', note: 'Average fine-particle levels over several years', kind: 'source'},
  {id: 'ozoneP', label: 'Ozone, multi-year', note: 'Summer ozone levels over several years', kind: 'source'},
  {id: 'asthmaP', label: 'Asthma ER visits', note: 'Emergency visits for asthma, a sign of who the air hurts', kind: 'health'},
];

export type TractProps = {
  tract: number;
  place: string | null;
  pop: number | null;
  PopCharP: number | null;
  povP: number | null;
} & Record<CauseId, number | null>;

export type County = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, {fips: string; name: string; bbox: [number, number, number, number]}>;
export type Towns = GeoJSON.FeatureCollection<GeoJSON.Point, {name: string; area: number; incorporated: boolean}>;
export type Tracts = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, TractProps>;
export type Static = {
  counties: County[] | null; // all 58, simplified
  county: County | null; // Fresno County, for the Fresno context sections
  city: GeoJSON.Feature | null;
  towns: Towns | null;
};

const base = import.meta.env.BASE_URL;
const load = (f: string) =>
  fetch(`${base}data/${f}`).then((r) => {
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.json();
  });

export function useStatic(): Static {
  const [s, set] = useState<Static>({counties: null, county: null, city: null, towns: null});
  useEffect(() => {
    Promise.all([load('counties.json'), load('fresno-city.json'), load('towns.json')]).then(([counties, city, rows]) => {
      const towns: Towns = {
        type: 'FeatureCollection',
        features: (rows as [string, number, number, number, number][]).map(([name, lng, lat, area, inc]) => ({
          type: 'Feature',
          properties: {name, area, incorporated: !!inc},
          geometry: {type: 'Point', coordinates: [lng, lat]},
        })),
      };
      const list = counties.features as County[];
      set({counties: list, county: list.find((c) => c.properties.fips === '06019') ?? null, city: city.features[0], towns});
    });
  }, []);
  return s;
}

/** The county a point falls in, from the simplified outlines (good to a few hundred meters at edges). */
export function countyAt(counties: County[] | null, at: LngLat | null): County | null {
  if (!counties || !at) return null;
  return (
    counties.find((c) => {
      const [w, so, e, n] = c.properties.bbox;
      return at[0] >= w && at[0] <= e && at[1] >= so && at[1] <= n && inPolygon(at, c.geometry);
    }) ?? null
  );
}

type Chunk = {fips: string; file: string; n: number; bbox: [number, number, number, number]};
const chunkBox = (c: Chunk): BBox => ({west: c.bbox[0], south: c.bbox[1], east: c.bbox[2], north: c.bbox[3]});
export type TractState = {tracts: Tracts | null; isLoading: boolean; error: string | null; reason: 'ok' | 'zoom' | 'none'};

/**
 * Census tracts for the detailed region in view, loaded chunk by chunk as the map moves. Nothing loads
 * outside a detailed region or below its tract zoom, so the statewide view and phones stay light.
 */
export function useTracts(detail: Region | null, view: {bounds: BBox; zoom: number}): TractState {
  const [index, setIndex] = useState<Chunk[] | null>(null);
  const cache = useRef(new Map<string, Tracts['features']>());
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    load('tracts/index.json').then(setIndex, (e) => setError(`Neighborhood layer did not load: ${e.message ?? e}`));
  }, []);
  const active = !!detail && view.zoom >= detail.tractZoom;
  const wanted = useMemo(
    () => (active && index ? index.filter((c) => detail!.detailCounties.includes(c.fips) && boxesTouch(chunkBox(c), view.bounds)) : []),
    [active, index, detail, view.bounds],
  );
  useEffect(() => {
    for (const c of wanted) {
      if (cache.current.has(c.file)) continue;
      cache.current.set(c.file, []); // claim it so a quick pan does not fetch twice
      setPending((n) => n + 1);
      load(`tracts/${c.file}`)
        .then((fc: Tracts) => {
          // a missing percentile must stay missing, never read as 0
          for (const f of fc.features) for (const cz of CAUSES) if (!((f.properties[cz.id] as number) >= 0)) f.properties[cz.id] = null;
          cache.current.set(c.file, fc.features);
          setError(null);
          setVersion((v) => v + 1);
        })
        .catch((e) => {
          cache.current.delete(c.file);
          setError(`Neighborhood layer did not load: ${e.message ?? e}`);
        })
        .finally(() => setPending((n) => n - 1));
    }
  }, [wanted]);
  const tracts = useMemo<Tracts | null>(() => {
    if (!wanted.length) return null;
    return {type: 'FeatureCollection', features: wanted.flatMap((c) => cache.current.get(c.file) ?? [])};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, version]);
  return {tracts, isLoading: pending > 0, error, reason: !detail ? 'none' : !active ? 'zoom' : 'ok'};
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
