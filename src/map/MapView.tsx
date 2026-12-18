import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import type {ExpressionSpecification, GeoJSONSource, ImageSource, StyleSpecification} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {animate} from 'animejs';
import {CATEGORIES, aqiStepExpression, type Pollutant} from '../lib/aqi';
import {COUNTY_BBOX, type LngLat} from '../lib/geo';
import {DETAIL_REGIONS, type BBox, type Region} from '../lib/regions';
import type {Monitors, WindGrid} from '../lib/sources';
import {freshReading} from '../lib/trust';
import type {CauseId, County, Static} from '../lib/causes';
import {MAP_LOOK, type DesignId} from '../themes';
import {paintSurface, cssToRgb, cornersOf} from './surface';
import {WindField} from './wind';

export type LayerState = {
  surface: boolean;
  surfaceOpacity: number;
  contours: boolean;
  monitors: boolean;
  wind: boolean;
  fires: boolean;
  smoke: boolean;
  cause: CauseId | null;
  causeOpacity: number;
  overlap: boolean;
};

type Props = {
  design: DesignId;
  stat: Static;
  monitors: Monitors | null;
  hour: number | null;
  pollutant: Pollutant;
  contours: GeoJSON.FeatureCollection | null;
  wind: WindGrid | null;
  fires: GeoJSON.FeatureCollection | null;
  layers: LayerState;
  tracts: GeoJSON.FeatureCollection | null; // with live `air` and `biv` properties
  selected: LngLat | null;
  flight: {at: LngLat; zoom: number; nonce: number; bounds?: BBox} | null;
  pin: ReactNode;
  onPick: (at: LngLat, siteId?: string) => void;
  onMove?: (view: MapViewState) => void;
  detail: Region | null; // the detailed region in view, if any
  smoke: GeoJSON.FeatureCollection | null;
};
export type MapViewState = {center: LngLat; zoom: number; bounds: BBox};

// MapLibre finds its worker next to its own module, which bundlers move; point it there directly.
maplibregl.setWorkerUrl(workerUrl);

const EMPTY: GeoJSON.FeatureCollection ={type: 'FeatureCollection', features: []};
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FONT = ['Noto Sans Bold'];

const outerRings = (cs: County[]) =>
  cs.flatMap((c) => (c.geometry.type === 'Polygon' ? [c.geometry.coordinates[0]] : c.geometry.coordinates.map((p) => p[0])));
/** Outlines of every county with detailed layers, so the statewide view shows where detail exists. */
function detailLines(counties: County[] | null): GeoJSON.FeatureCollection {
  if (!counties) return EMPTY;
  const ids = new Set(DETAIL_REGIONS.flatMap((r) => r.detailCounties));
  return {
    type: 'FeatureCollection',
    features: outerRings(counties.filter((c) => ids.has(c.properties.fips))).map((r) => ({type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: r}})),
  };
}
/** One geometry for a region's detailed counties: the surface is clipped to it. */
export function regionShape(counties: County[] | null, r: Region | null): GeoJSON.MultiPolygon | null {
  if (!counties || !r) return null;
  const cs = counties.filter((c) => r.detailCounties.includes(c.properties.fips));
  return {type: 'MultiPolygon', coordinates: cs.flatMap((c) => (c.geometry.type === 'Polygon' ? [c.geometry.coordinates] : c.geometry.coordinates))};
}
/** The world with the active region cut out, to dim everything outside it. */
function outside(shape: GeoJSON.MultiPolygon | null): GeoJSON.FeatureCollection {
  if (!shape) return EMPTY;
  const holes = shape.coordinates.map((p) => p[0]);
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-179, -85],
              [179, -85],
              [179, 85],
              [-179, 85],
              [-179, -85],
            ],
            ...holes.map((h) => [...h].reverse()),
          ],
        },
      },
    ],
  };
}

export function MapView(p: Props) {
  const box = useRef<HTMLElement>(null);
  const windCanvas = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const windRef = useRef<WindField | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const drawn = useRef(false);
  const [ready, setReady] = useState(0);
  // motion that is only decoration (the pulse, the wind particles) stops while the map is off screen
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), {threshold: 0.05});
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const latest = useRef(p);
  latest.current = p;
  const pinEl = useMemo(() => {
    const el = document.createElement('span');
    el.className = 'pin';
    return el;
  }, []);

  // ---- create the map once ------------------------------------------------
  useEffect(() => {
    const look = MAP_LOOK[latest.current.design];
    // the map opens where it will stay: a shared place, or Fresno County. No opening flight, so it
    // can be read and dragged from the first frame.
    const f0 = latest.current.flight;
    const map = new maplibregl.Map({
      container: box.current!,
      style: look.style,
      ...(f0
        ? {center: f0.at, zoom: f0.zoom}
        : {bounds: [[COUNTY_BBOX.west, COUNTY_BBOX.south], [COUNTY_BBOX.east, COUNTY_BBOX.north]] as [[number, number], [number, number]], fitBoundsOptions: {padding: 40}}),
      pitch: look.pitch,
      bearing: look.terrain ? -14 : 0,
      maxPitch: 75,
      // all of California, with a margin, since search covers the whole state
      maxBounds: [
        [-126.5, 31.5],
        [-112.5, 43],
      ],
      attributionControl: {compact: true},
      cooperativeGestures: false,
    });
    map.addControl(new maplibregl.NavigationControl({visualizePitch: true}), 'bottom-left');
    map.addControl(new maplibregl.ScaleControl({unit: 'imperial'}), 'bottom-right');
    map.on('style.load', () => {
      decorate(map, latest.current.design);
      setReady((n) => n + 1);
    });
    map.on('click', (e) => {
      const hit = map.queryRenderedFeatures(e.point, {layers: ['monitors']})[0];
      if (hit) {
        const [lng, lat] = (hit.geometry as GeoJSON.Point).coordinates;
        latest.current.onPick([lng, lat], String(hit.properties.id));
      } else latest.current.onPick([e.lngLat.lng, e.lngLat.lat]);
    });
    const report = () => {
      const c = map.getCenter();
      const b = map.getBounds();
      latest.current.onMove?.({center: [c.lng, c.lat], zoom: map.getZoom(), bounds: {west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth()}});
    };
    // the map starts where it stays, so its first view is real: report it, then every settled move
    map.once('load', report);
    map.on('moveend', report);
    map.on('mouseenter', 'monitors', () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'monitors', () => (map.getCanvas().style.cursor = ''));
    mapRef.current = map;
    if (import.meta.env.DEV) Object.assign(window, {__map: map});
    windRef.current = new WindField(windCanvas.current!, map, prefersStill());
    return () => {
      windRef.current?.stop();
      map.remove();
    };
  }, []);

  // ---- design: swap basemap, re-add our layers on style.load --------------
  const firstDesign = useRef(p.design);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || p.design === firstDesign.current) return;
    firstDesign.current = p.design;
    setReady(0);
    map.setStyle(MAP_LOOK[p.design].style, {diff: false});
    const look = MAP_LOOK[p.design];
    map.easeTo({pitch: look.pitch, bearing: look.terrain ? -14 : 0, duration: prefersStill() ? 0 : 1400});
  }, [p.design]);

  // ---- static shapes, and the opening flight once the county arrives ------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !p.stat.counties) return;
    (map.getSource('county-line') as GeoJSONSource | undefined)?.setData(detailLines(p.stat.counties));
    if (p.stat.city) (map.getSource('city') as GeoJSONSource | undefined)?.setData(p.stat.city);
    const ink = cssToRgb(MAP_LOOK[p.design].line);
    const setProgress = (raw: number) => {
      if (!map.getLayer('county-line')) return;
      // stops must rise strictly, so the finished line is a plain gradient
      const t = Math.min(0.9997, Math.max(0.0001, raw));
      map.setPaintProperty(
        'county-line',
        'line-gradient',
        raw >= 0.9997
          ? ['interpolate', ['linear'], ['line-progress'], 0, ink, 1, ink]
          : ['interpolate', ['linear'], ['line-progress'], 0, ink, t, ink, t + 0.0001, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,0)'],
      );
    };
    if (drawn.current) {
      setProgress(1);
      return;
    }
    drawn.current = true;
    // the detailed counties' outline draws itself once, over a map that is already usable
    if (prefersStill()) {
      setProgress(1);
      return;
    }
    const s = {t: 0};
    setProgress(0);
    animate(s, {t: 1, duration: 1200, ease: 'inOutQuad', onUpdate: () => setProgress(s.t)});
  }, [ready, p.stat.counties, p.stat.city, p.design]);

  // ---- dim outside the detailed region in view; nothing dims in the overview -------------------
  const shape = useMemo(() => regionShape(p.stat.counties, p.detail), [p.stat.counties, p.detail]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('outside') as GeoJSONSource | undefined)?.setData(outside(shape));
  }, [ready, shape]);

  // ---- monitors -----------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !p.monitors || p.hour == null) return;
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: p.monitors.sites.map((s) => {
        // only readings within the freshness window count; older ones draw as grey, unlabeled
        const v = freshReading(s, p.hour!, p.pollutant)?.value ?? null;
        return {
          type: 'Feature',
          properties: {id: s.id, name: s.name, aqi: v == null ? -1 : Math.round(v), label: v == null ? '' : String(Math.round(v))},
          geometry: {type: 'Point', coordinates: [s.lng, s.lat]},
        };
      }),
    };
    (map.getSource('monitors') as GeoJSONSource | undefined)?.setData(fc);
  }, [ready, p.monitors, p.hour, p.pollutant]);

  // ---- estimated surface between monitors ----------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('surface') as ImageSource | undefined;
    if (!src) return;
    // the estimate surface exists only in detailed regions: elsewhere the map shows monitors and nothing between them
    const box = p.detail?.bbox ?? DETAIL_REGIONS[0].bbox;
    if (!p.detail || !p.monitors || p.hour == null || !p.layers.surface || p.layers.overlap) {
      src.updateImage({url: BLANK, coordinates: cornersOf(box)});
      return;
    }
    const samples = p.monitors.sites.flatMap((s) => {
      const o = freshReading(s, p.hour!, p.pollutant);
      return o ? [{lng: s.lng, lat: s.lat, v: o.value}] : [];
    });
    src.updateImage({url: paintSurface(samples, shape, box), coordinates: cornersOf(box)});
  }, [ready, p.monitors, p.hour, p.pollutant, p.layers.surface, p.layers.overlap, p.detail, shape]);

  // ---- official contours, tracts, fires -----------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('contours') as GeoJSONSource | undefined)?.setData(p.contours ?? EMPTY);
  }, [ready, p.contours]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('tracts') as GeoJSONSource | undefined)?.setData(p.tracts ?? EMPTY);
  }, [ready, p.tracts]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('fires') as GeoJSONSource | undefined)?.setData(p.fires ?? EMPTY);
  }, [ready, p.fires]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('smoke') as GeoJSONSource | undefined)?.setData(p.smoke ?? EMPTY);
  }, [ready, p.smoke]);

  // ---- visibility and paint that follow the layer controls -----------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getLayer('surface')) return;
    const L = p.layers;
    const vis = (id: string, on: boolean) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    vis('surface', L.surface && !L.overlap);
    map.setPaintProperty('surface', 'raster-opacity', L.surfaceOpacity);
    vis('contours-fill', L.contours && !L.overlap);
    vis('contours-line', L.contours && !L.overlap);
    for (const id of ['monitors', 'monitors-label', 'monitors-pulse']) vis(id, L.monitors);
    vis('fires', L.fires);
    vis('fires-label', L.fires);
    vis('smoke-fill', L.smoke);
    vis('smoke-line', L.smoke);
    const ink = cssToRgb(MAP_LOOK[p.design].ink);
    if (L.overlap && L.cause) {
      // the filter: only tracts with an estimate of 101+ AND a burden at the 90th percentile or above
      vis('tracts-fill', true);
      vis('tracts-line', true);
      map.setPaintProperty('tracts-fill', 'fill-color', ink);
      map.setPaintProperty('tracts-fill', 'fill-opacity', ['case', ['==', ['get', 'both'], true], 0.62, 0] as unknown as ExpressionSpecification);
    } else if (L.cause) {
      vis('tracts-fill', true);
      vis('tracts-line', true);
      map.setPaintProperty('tracts-fill', 'fill-color', ink);
      map.setPaintProperty('tracts-fill', 'fill-opacity', [
        '*',
        L.causeOpacity,
        ['/', ['coalesce', ['get', L.cause], 0], 100],
      ]);
    } else {
      vis('tracts-fill', false);
      vis('tracts-line', false);
    }
  }, [ready, p.layers, p.design]);

  // ---- the pulse on unhealthy monitors --------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || prefersStill() || !onScreen) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = ((now - t0) / 2200) % 1;
      if (map.getLayer('monitors-pulse')) {
        const z = map.getZoom();
        const base = z < 9 ? 8 : 12;
        map.setPaintProperty('monitors-pulse', 'circle-radius', base + k * 22);
        map.setPaintProperty('monitors-pulse', 'circle-stroke-opacity', 0.75 * (1 - k));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready, onScreen]);

  // ---- wind -----------------------------------------------------------------
  useEffect(() => {
    const w = windRef.current;
    if (!w) return;
    w.setGrid(p.wind);
    w.setColor(cssToRgb(MAP_LOOK[p.design].ink, p.design === 'inversion' ? 0.55 : 0.5));
    if (p.layers.wind && onScreen) w.start();
    else w.stop();
  }, [p.wind, p.layers.wind, p.design, ready, onScreen]);

  // ---- the pin and its card --------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!p.selected) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) markerRef.current = new maplibregl.Marker({element: pinEl, anchor: 'top', offset: [0, -9]});
    markerRef.current.setLngLat(p.selected).addTo(map);
    // a pin low on the map would hang its card behind the time bar: lift the map just enough
    const pt = map.project(p.selected);
    const room = map.getContainer().clientHeight - 300;
    if (pt.y > room) map.panBy([0, pt.y - room], {duration: prefersStill() ? 0 : 500});
  }, [p.selected, pinEl]);

  const firstFlight = useRef(p.flight?.nonce);
  useEffect(() => {
    const map = mapRef.current;
    // the opening place is already set in the constructor
    if (!map || !p.flight || p.flight.nonce === firstFlight.current) return;
    const b = p.flight.bounds;
    if (b) map.fitBounds([[b.west, b.south], [b.east, b.north]], {padding: 24, duration: prefersStill() ? 0 : 1800, essential: false});
    else map.flyTo({center: p.flight.at, zoom: p.flight.zoom, duration: prefersStill() ? 0 : 1800, essential: false});
  }, [p.flight]);

  return (
    <figure className="map" aria-label="Map of air quality across California">
      <section ref={box} className="map__gl" />
      <canvas ref={windCanvas} className="map__wind" aria-hidden="true" />
      {createPortal(p.pin, pinEl)}
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Basemap styling and our layer stack. Runs on every style load.

function decorate(map: maplibregl.Map, design: DesignId) {
  const look = MAP_LOOK[design];
  const land = cssToRgb(look.land);
  const water = cssToRgb(look.water);
  const ink = cssToRgb(look.ink);
  const halo = cssToRgb(look.halo);
  const style = map.getStyle() as StyleSpecification;
  let firstSymbol: string | undefined;
  for (const layer of style.layers) {
    const id = layer.id;
    if (layer.type === 'background') map.setPaintProperty(id, 'background-color', land);
    if (layer.type === 'fill' && /water|ocean|lake/.test(id)) map.setPaintProperty(id, 'fill-color', water);
    if (layer.type === 'symbol') {
      firstSymbol ??= id;
      if (/poi|housenumber|aeroway|transit/.test(id)) map.setLayoutProperty(id, 'visibility', 'none');
      else if (map.getPaintProperty(id, 'text-color') !== undefined || layer.layout?.['text-field']) {
        map.setPaintProperty(id, 'text-color', cssToRgb(look.ink, 0.72));
        map.setPaintProperty(id, 'text-halo-color', halo);
        map.setPaintProperty(id, 'text-halo-width', 1.2);
      }
    }
  }

  // terrain for Relief: the shape of the bowl is the point of that design
  if (look.terrain) {
    const dem = {
      type: 'raster-dem' as const,
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      encoding: 'terrarium' as const,
      tileSize: 256,
      maxzoom: 12,
      attribution: 'Terrain: Mapzen, AWS Open Data',
    };
    map.addSource('dem', dem);
    map.addSource('dem-shade', dem);
    map.addLayer(
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem-shade',
        paint: {
          'hillshade-shadow-color': cssToRgb('oklch(40% 0.03 60)'),
          'hillshade-highlight-color': cssToRgb('oklch(99% 0.01 80)'),
          'hillshade-accent-color': cssToRgb('oklch(55% 0.03 60)'),
          'hillshade-exaggeration': 0.55,
        },
      },
      firstSymbol,
    );
    map.setTerrain({source: 'dem', exaggeration: 1.7});
    map.setSky({
      'sky-color': cssToRgb('oklch(86% 0.03 230)'),
      'horizon-color': cssToRgb('oklch(93% 0.02 78)'),
      'fog-color': land,
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.5,
      'fog-ground-blend': 0.4,
    });
  } else {
    map.setTerrain(null);
  }

  map.addSource('outside', {type: 'geojson', data: EMPTY});
  map.addSource('county-line', {type: 'geojson', data: EMPTY, lineMetrics: true});
  map.addSource('city', {type: 'geojson', data: EMPTY});
  map.addSource('tracts', {type: 'geojson', data: EMPTY});
  map.addSource('contours', {type: 'geojson', data: EMPTY});
  map.addSource('surface', {type: 'image', url: BLANK, coordinates: cornersOf(DETAIL_REGIONS[0].bbox)});
  map.addSource('monitors', {type: 'geojson', data: EMPTY});
  map.addSource('fires', {type: 'geojson', data: EMPTY});
  map.addSource('smoke', {type: 'geojson', data: EMPTY});

  const below = firstSymbol;
  map.addLayer({id: 'contours-fill', type: 'fill', source: 'contours', paint: {
    'fill-color': ['match', ['get', 'gridcode'], 1, CATEGORIES[0].color, 2, CATEGORIES[1].color, 3, CATEGORIES[2].color, 4, CATEGORIES[3].color, 5, CATEGORIES[4].color, 6, CATEGORIES[5].color, 'rgba(0,0,0,0)'],
    'fill-opacity': 0.3,
  }}, below);
  map.addLayer({id: 'contours-line', type: 'line', source: 'contours', paint: {
    'line-color': ink, 'line-opacity': 0.35, 'line-width': 0.8, 'line-dasharray': [2, 2],
  }}, below);
  map.addLayer({id: 'surface', type: 'raster', source: 'surface', paint: {'raster-opacity': 0.55, 'raster-fade-duration': 300, 'raster-resampling': 'linear'}}, below);
  map.addLayer({id: 'tracts-fill', type: 'fill', source: 'tracts', layout: {visibility: 'none'}, paint: {'fill-color': ink, 'fill-opacity': 0, 'fill-opacity-transition': {duration: 500}}}, below);
  map.addLayer({id: 'tracts-line', type: 'line', source: 'tracts', layout: {visibility: 'none'}, paint: {'line-color': ink, 'line-opacity': 0.18, 'line-width': 0.5}}, below);
  map.addLayer({id: 'outside', type: 'fill', source: 'outside', paint: {'fill-color': land, 'fill-opacity': 0.5}}, below);
  map.addLayer({id: 'city', type: 'line', source: 'city', paint: {'line-color': ink, 'line-opacity': 0.55, 'line-width': 1, 'line-dasharray': [3, 2]}}, below);
  map.addLayer({id: 'county-line', type: 'line', source: 'county-line', layout: {'line-join': 'round', 'line-cap': 'round'}, paint: {'line-width': 2, 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, ink, 1, ink]}}, below);

  // satellite smoke: overhead plumes, drawn in a neutral smoke tone so they never read as an AQI colour
  const smokeTone = cssToRgb(look.ink, 0.85);
  map.addLayer({id: 'smoke-fill', type: 'fill', source: 'smoke', layout: {visibility: 'none'}, paint: {
    'fill-color': smokeTone,
    'fill-opacity': ['match', ['get', 'density'], 'Heavy', 0.5, 'Medium', 0.34, 0.2],
  }}, below);
  map.addLayer({id: 'smoke-line', type: 'line', source: 'smoke', layout: {visibility: 'none'}, paint: {
    'line-color': smokeTone, 'line-width': 1, 'line-opacity': 0.8, 'line-dasharray': [1, 1.5],
  }}, below);
  map.addLayer({id: 'fires', type: 'circle', source: 'fires', paint: {
    'circle-radius': 7, 'circle-color': ink, 'circle-stroke-color': halo, 'circle-stroke-width': 2,
  }});
  map.addLayer({id: 'fires-label', type: 'symbol', source: 'fires', layout: {
    'text-field': ['concat', ['get', 'IncidentName'], ' fire'], 'text-font': FONT, 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top',
  }, paint: {'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.5}});
  // a slow ring around monitors over 100: the places to look at first
  map.addLayer({id: 'monitors-pulse', type: 'circle', source: 'monitors', filter: ['>', ['get', 'aqi'], 100], paint: {
    'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 2,
    'circle-stroke-color': aqiStepExpression(['get', 'aqi']), 'circle-stroke-opacity': 0.6,
  }});
  map.addLayer({id: 'monitors', type: 'circle', source: 'monitors', paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 6, 9, 11, 13, 15],
    'circle-color': ['case', ['<', ['get', 'aqi'], 0], cssToRgb(look.ink, 0.25), aqiStepExpression(['get', 'aqi'])],
    'circle-stroke-color': halo,
    'circle-stroke-width': 1.5,
    'circle-color-transition': {duration: 400},
    'circle-radius-transition': {duration: 400},
  }});
  map.addLayer({id: 'monitors-label', type: 'symbol', source: 'monitors', minzoom: 7.4, layout: {
    'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 7.4, 9, 12, 12], 'text-allow-overlap': true,
  }, paint: {'text-color': ['case', ['>', ['get', 'aqi'], 150], 'rgb(255,255,255)', 'rgb(20,20,20)']}});
}
