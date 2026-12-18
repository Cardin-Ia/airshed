import {useCallback, useEffect, useMemo, useState} from 'react';
import {flushSync} from 'react-dom';
import {Theme} from '@astryxdesign/core/theme';
import {Layout, LayoutContent, LayoutPanel, HStack, VStack} from '@astryxdesign/core/Layout';
import {ResizeHandle, useResizable} from '@astryxdesign/core/Resizable';
import {Section} from '@astryxdesign/core/Section';
import {Heading, Text} from '@astryxdesign/core/Text';
import {useToast} from '@astryxdesign/core/Toast';
import {category, CATEGORIES, type Pollutant} from './lib/aqi';
import {centroid, FRESNO_CITY, idw, inPolygon, km, type LngLat} from './lib/geo';
import {
  fetchAlerts,
  fetchContours,
  fetchFires,
  fetchMonitors,
  fetchPoint,
  fetchWind,
  readingAt,
  readingValue,
  type Site,
} from './lib/sources';
import {useLive, fmt} from './lib/useLive';
import {placeName, useStatic, type CauseId} from './lib/causes';
import {MapView, type LayerState} from './map/MapView';
import {Guard} from './components/Guard';
import {BIVARIATE, classify} from './map/bivariate';
import {DESIGNS, type DesignId} from './themes';
import {Inspector, PinCard, type SelectionView} from './components/Inspector';
import {CountySummary, LayerRail} from './components/LayerRail';
import {DesignSwitch, Search, TimeBar} from './components/Chrome';
import {MonitorsBand, OverlapBand, SourcesBand, ValleyBand, type Hotspot} from './components/Sections';

const MIN = 60_000;
const DEFAULT_LAYERS: LayerState = {
  surface: true,
  surfaceOpacity: 0.7,
  contours: false,
  monitors: true,
  wind: true,
  fires: true,
  cause: null,
  causeOpacity: 0.6,
  overlap: false,
};

function stored<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? {...(fallback as object), ...JSON.parse(v)} : fallback;
  } catch {
    return fallback;
  }
}
function storedId<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v));
  } catch {
    /* private mode: preferences just won't stick */
  }
}
function fromHash(): LngLat | null {
  const m = /^#(-?\d+\.\d+),(-?\d+\.\d+)$/.exec(location.hash);
  return m ? [Number(m[2]), Number(m[1])] : null;
}
function useNarrow() {
  const q = '(max-width: 72rem)';
  const [n, set] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => set(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return n;
}

export default function App() {
  const [design, setDesign] = useState<DesignId>(() => storedId('fa:design', ['inversion', 'paper', 'relief'] as const, 'inversion'));
  const [layers, setLayersRaw] = useState<LayerState>(() => stored('fa:layers', DEFAULT_LAYERS));
  const [pollutant, setPollutant] = useState<Pollutant>(() => storedId('fa:pollutant', ['overall', 'pm25', 'ozone', 'pm10'] as const, 'overall'));
  const [hourIdx, setHourIdx] = useState<number | null>(null);
  const [isPlaying, setPlaying] = useState(false);
  const [selected, setSelected] = useState<LngLat | null>(() => fromHash() ?? FRESNO_CITY);
  const [flight, setFlight] = useState<{at: LngLat; zoom: number; nonce: number} | null>(null);
  const [overlapCause, setOverlapCause] = useState<CauseId>('dieselP');
  const narrow = useNarrow();
  const toast = useToast();
  const rail = useResizable({defaultSize: 320, minSize: 288, maxSize: 400});
  const inspector = useResizable({defaultSize: 380, minSize: 320, maxSize: 480});

  const setLayers = useCallback((fn: (l: LayerState) => LayerState) => setLayersRaw((l) => fn(l)), []);
  useEffect(() => save('fa:layers', layers), [layers]);
  useEffect(() => save('fa:design', design), [design]);
  useEffect(() => save('fa:pollutant', pollutant), [pollutant]);
  useEffect(() => {
    document.documentElement.dataset.design = design;
    document.documentElement.style.colorScheme = DESIGNS.find((d) => d.id === design)!.mode;
  }, [design]);

  // ---- live sources -------------------------------------------------------
  const stat = useStatic();
  const monitors = useLive(fetchMonitors, 10 * MIN);
  const contours = useLive(fetchContours, 15 * MIN);
  const wind = useLive(fetchWind, 30 * MIN);
  const fires = useLive(fetchFires, 15 * MIN);
  const alerts = useLive(fetchAlerts, 5 * MIN);
  const selKey = selected ? `${selected[0].toFixed(4)},${selected[1].toFixed(4)}` : 'none';
  const point = useLive((s) => fetchPoint(selected ?? FRESNO_CITY, s), 15 * MIN, [selKey]);
  const fresno = useLive((s) => fetchPoint(FRESNO_CITY, s), 20 * MIN);

  // ---- time ---------------------------------------------------------------
  const hours = monitors.data?.hours ?? [];
  const last = hours.length - 1;
  const index = hourIdx == null ? last : Math.min(hourIdx, last);
  const hour = last >= 0 ? hours[index] : null;
  const isLatest = index === last;
  useEffect(() => {
    if (!isPlaying) return;
    const t = window.setInterval(() => {
      setHourIdx((i) => {
        const next = (i ?? last) + 1;
        if (next >= last) {
          setPlaying(false);
          return null;
        }
        return next;
      });
    }, 650);
    return () => window.clearInterval(t);
  }, [isPlaying, last]);

  // ---- derived ------------------------------------------------------------
  const countyGeom = stat.county?.geometry ?? null;
  const inCounty = useCallback((s: Site) => (countyGeom ? inPolygon([s.lng, s.lat], countyGeom) : true), [countyGeom]);
  const samples = useMemo(() => {
    if (!monitors.data || hour == null) return [];
    return monitors.data.sites.flatMap((s) => {
      const v = readingValue(readingAt(s, hour), pollutant);
      return v == null ? [] : [{lng: s.lng, lat: s.lat, v}];
    });
  }, [monitors.data, hour, pollutant]);

  const summary = useMemo(() => {
    const counts = CATEGORIES.map(() => 0);
    let worst: {site: Site; value: number} | null = null;
    if (monitors.data && hour != null)
      for (const s of monitors.data.sites) {
        if (!inCounty(s)) continue;
        const v = readingValue(readingAt(s, hour), pollutant);
        if (v == null) continue;
        counts[CATEGORIES.indexOf(category(v)!)]++;
        if (!worst || v > worst.value) worst = {site: s, value: v};
      }
    return {counts, worst};
  }, [monitors.data, hour, pollutant, inCounty]);

  const centroids = useMemo(() => stat.tracts?.features.map((f) => centroid(f.geometry)) ?? [], [stat.tracts]);
  const liveCause = layers.overlap ? layers.cause : null;
  const tractsLive = useMemo(() => {
    if (!stat.tracts) return null;
    return {
      type: 'FeatureCollection' as const,
      features: stat.tracts.features.map((f, i) => {
        const air = samples.length ? idw(centroids[i][0], centroids[i][1], samples) : null;
        return {...f, properties: {...f.properties, air, biv: liveCause ? classify(air, f.properties[liveCause]) : null}};
      }),
    };
  }, [stat.tracts, centroids, samples, liveCause]);
  const bivCounts = useMemo(() => {
    const c: Record<string, number> = Object.fromEntries(BIVARIATE.map((b) => [b.key, 0]));
    for (const f of tractsLive?.features ?? []) if (f.properties.biv) c[f.properties.biv]++;
    return c;
  }, [tractsLive]);

  const hotspots: Hotspot[] = useMemo(() => {
    if (!stat.tracts) return [];
    return stat.tracts.features
      .map((f, i) => {
        const air = samples.length ? idw(centroids[i][0], centroids[i][1], samples) : null;
        const pct = f.properties[overlapCause];
        return {tract: f.properties, at: centroids[i], town: placeName(stat.towns, centroids[i]) ?? 'Fresno', air, score: (air ?? 0) * (pct ?? 0)};
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  }, [stat.tracts, stat.towns, centroids, samples, overlapCause]);

  const sel: SelectionView | null = useMemo(() => {
    if (!selected || hour == null) return null;
    const nearest = (monitors.data?.sites ?? [])
      .map((site) => ({site, km: km(selected, [site.lng, site.lat]), reading: readingAt(site, hour)}))
      .filter((n) => n.reading && readingValue(n.reading, pollutant) != null)
      .sort((a, b) => a.km - b.km)
      .slice(0, 3);
    const tractF = stat.tracts?.features.find((f) => inPolygon(selected, f.geometry));
    let fire: SelectionView['fire'] = null;
    for (const f of fires.data?.features ?? []) {
      const at = (f.geometry as GeoJSON.Point).coordinates as LngLat;
      const d = km(selected, at);
      if (!fire || d < fire.km) fire = {name: String(f.properties?.IncidentName ?? 'Unnamed'), km: d};
    }
    return {
      at: selected,
      place: placeName(stat.towns, selected) ?? 'Selected place',
      inCounty: countyGeom ? inPolygon(selected, countyGeom) : true,
      estimate: idw(selected[0], selected[1], samples),
      nearest,
      tract: tractF?.properties ?? null,
      fire,
      hour,
      isLatest,
    };
  }, [selected, hour, monitors.data, pollutant, stat.tracts, stat.towns, fires.data, samples, countyGeom, isLatest]);

  // ---- actions --------------------------------------------------------------
  const pick = useCallback((at: LngLat) => {
    setSelected(at);
    history.replaceState(null, '', `#${at[1].toFixed(4)},${at[0].toFixed(4)}`);
  }, []);
  const pickSite = useCallback(
    (s: Site) => {
      pick([s.lng, s.lat]);
      setFlight({at: [s.lng, s.lat], zoom: 11, nonce: Date.now()});
      document.getElementById('app')?.scrollIntoView({behavior: 'smooth'});
    },
    [pick],
  );
  const switchDesign = (next: DesignId, from: {x: number; y: number}) => {
    if (next === design) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const doc = document as Document & {startViewTransition?: (cb: () => void) => unknown};
    if (still || !doc.startViewTransition) {
      setDesign(next);
      return;
    }
    document.documentElement.style.setProperty('--vt-x', `${from.x}px`);
    document.documentElement.style.setProperty('--vt-y', `${from.y}px`);
    doc.startViewTransition(() => flushSync(() => setDesign(next)));
  };
  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast({body: 'Link copied. It opens on this exact spot.'});
    } catch {
      toast({body: `Copy this link: ${location.href}`});
    }
  };

  const statuses = [
    {name: 'Monitors', ...monitors},
    {name: 'Official contours', ...contours},
    {name: 'Wind', ...wind},
    {name: 'Selected place', ...point},
    {name: 'Weather alerts', ...alerts},
    {name: 'Wildfires', ...fires},
  ];

  const theme = DESIGNS.find((d) => d.id === design)!;
  const alertList = alerts.data ?? [];

  const map = (
    <Guard label="map">
    <MapView
      design={design}
      stat={stat}
      monitors={monitors.data}
      hour={hour}
      pollutant={pollutant}
      contours={contours.data}
      wind={wind.data}
      fires={fires.data}
      layers={layers}
      tracts={tractsLive}
      selected={selected}
      flight={flight}
      onPick={(at) => pick(at)}
      pin={sel ? <PinCard sel={sel} pollutant={pollutant} onClose={() => setSelected(null)} /> : null}
    />
    </Guard>
  );
  const timebar = <TimeBar hours={hours} index={Math.max(0, index)} setIndex={setHourIdx} isPlaying={isPlaying} setPlaying={setPlaying} />;
  const summaryEl = (
    <CountySummary worst={summary.worst} counts={summary.counts} hour={hour} isLatest={isLatest} onPickSite={pickSite} />
  );
  const railEl = (
    <LayerRail pollutant={pollutant} setPollutant={setPollutant} layers={layers} setLayers={setLayers} bivCounts={bivCounts} sources={statuses} />
  );
  const inspectorEl = sel ? (
    <Inspector sel={sel} point={point} onShare={share} onClose={() => setSelected(null)} />
  ) : (
    <VStack gap={2} padding={4}>
      <Heading level={2}>Pick any spot</Heading>
      <Text color="secondary">Click the map or search for an address to see the air there, what is nearby and what it carries.</Text>
    </VStack>
  );

  return (
    <Theme theme={theme.theme} mode={theme.mode}>
      <Section variant="section" padding={0} minHeight="100svh">
        <section className="screen" aria-label="Live map">
        <header className="top">
          <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap" paddingInline={4} paddingBlock={2}>
            <HStack gap={3} vAlign="center">
              <Heading level={1} className="wordmark">
                Airshed
              </Heading>
              <Text type="supporting" color="secondary">
                {monitors.updatedAt ? `Fresno County, live, checked ${fmt.clock(monitors.updatedAt)}` : 'Fresno County, connecting'}
              </Text>
            </HStack>
            <HStack gap={3} vAlign="center" className="top__tools">
              <Search
                onPick={(p) => {
                  pick(p.at);
                  setFlight({at: p.at, zoom: 12, nonce: Date.now()});
                }}
              />
              <DesignSwitch value={design} onChange={switchDesign} />
            </HStack>
          </HStack>
          {alertList.length > 0 && (
            <ul className="alerts" aria-label="Weather alerts for Fresno County">
              {alertList.map((a) => (
                <li key={a.id}>
                  <Text weight="medium">{a.event}</Text>
                  <Text color="secondary">{a.ends ? ` until ${fmt.dayHour(Date.parse(a.ends))}` : ''}. National Weather Service.</Text>
                </li>
              ))}
            </ul>
          )}
        </header>

        {narrow ? (
          <main id="app">
            <section className="stage stage--narrow">
              {map}
              {timebar}
            </section>
            <VStack gap={5} padding={4}>
              {summaryEl}
              {inspectorEl}
              {railEl}
            </VStack>
          </main>
        ) : (
          <main id="app" className="shell">
            <Layout
              height="fill"
              padding={0}
              start={
                <>
                  <LayoutPanel resizable={rail.props} hasDivider padding={4} label="Map layers">
                    <VStack gap={5}>
                      {summaryEl}
                      {railEl}
                    </VStack>
                  </LayoutPanel>
                  <ResizeHandle resizable={rail.props} isAlwaysVisible={false} pillPlacement="center" label="Resize layers panel" />
                </>
              }
              content={
                <LayoutContent padding={0} isScrollable={false} label="Map">
                  <section className="stage">
                    {map}
                    {timebar}
                  </section>
                </LayoutContent>
              }
              end={
                <>
                  <ResizeHandle resizable={inspector.props} isReversed isAlwaysVisible={false} pillPlacement="center" label="Resize place panel" />
                  <LayoutPanel resizable={inspector.props} hasDivider padding={4} isScrollable label="Selected place">
                    {inspectorEl}
                  </LayoutPanel>
                </>
              }
            />
          </main>
        )}
        </section>

        <article className="bands">
          <MonitorsBand monitors={monitors.data} inCounty={inCounty} onPick={pickSite} />
          <ValleyBand fresno={fresno} measured={samples.length ? idw(FRESNO_CITY[0], FRESNO_CITY[1], samples) : null} />
          <OverlapBand
            cause={overlapCause}
            setCause={setOverlapCause}
            hotspots={hotspots}
            onShow={(h) => {
              setLayers((l) => ({...l, cause: overlapCause, overlap: true}));
              pick(h.at);
              setFlight({at: h.at, zoom: 12, nonce: Date.now()});
              document.getElementById('app')?.scrollIntoView({behavior: 'smooth'});
            }}
          />
          <SourcesBand
            sources={[
              {name: 'EPA AirNow monitors', what: 'Hourly readings from air district, state, tribal and federal monitors, about a day of history.', href: 'https://www.airnow.gov', every: 'Every 10 minutes', ...monitors},
              {name: 'EPA AirNow contours', what: 'The official AQI map for the latest hour.', href: 'https://gispub.epa.gov/airnow/', every: 'Every 15 minutes', ...contours},
              {name: 'Open-Meteo air quality and weather', what: 'Model pollutants, forecast, wind, mixing height and temperatures aloft for any point.', href: 'https://open-meteo.com', every: 'Every 15 to 30 minutes', ...point},
              {name: 'National Weather Service', what: 'Active alerts for Fresno County, such as fog, wind and air quality.', href: 'https://www.weather.gov/hnx/', every: 'Every 5 minutes', ...alerts},
              {name: 'NIFC wildfire incidents', what: 'Current wildfires reported by interagency fire services.', href: 'https://data-nifc.opendata.arcgis.com', every: 'Every 15 minutes', ...fires},
              {name: 'CalEnviroScreen 4.0', what: 'Long-run pollution and health burden for each census tract, from California OEHHA.', href: 'https://oehha.ca.gov/calenviroscreen', every: 'Published 2021, loaded once', updatedAt: stat.tracts ? Date.now() : null, error: null, isLoading: false, refresh: () => {}},
            ]}
          />
        </article>

        <footer className="foot">
          <HStack gap={3} hAlign="between" wrap="wrap" paddingInline={4} paddingBlock={5}>
            <Text type="supporting" color="secondary">
              Built from public data. Not an official health advisory: for decisions, follow the San Joaquin Valley Air District
              and AirNow.
            </Text>
            <Text type="supporting" color="secondary">
              Map data OpenStreetMap contributors, OpenFreeMap, OpenMapTiles. Terrain: Mapzen, AWS Open Data.
            </Text>
          </HStack>
        </footer>
      </Section>
    </Theme>
  );
}

