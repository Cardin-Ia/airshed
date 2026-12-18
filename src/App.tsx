import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {AnimatePresence, motion, useReducedMotion, useScroll, useTransform} from 'motion/react';
import {flushSync} from 'react-dom';
import {Theme} from '@astryxdesign/core/theme';
import {HStack, VStack} from '@astryxdesign/core/Layout';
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
import {DesignSwitch, TimeBar} from './components/Chrome';
import {Hero} from './components/Hero';
import {ForecastBand, MonitorsBand, OverlapBand, SourcesBand, ValleyBand, type Hotspot} from './components/Sections';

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
  const [railOpen, setRailOpen] = useState(true);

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

  const lastHour = last >= 0 ? hours[last] : null;
  const latestOverall = useMemo(() => {
    if (!monitors.data || lastHour == null) return [];
    return monitors.data.sites.flatMap((s) => {
      const v = readingValue(readingAt(s, lastHour), 'overall');
      return v == null ? [] : [{lng: s.lng, lat: s.lat, v}];
    });
  }, [monitors.data, lastHour]);
  const fresnoAqi = latestOverall.length ? idw(FRESNO_CITY[0], FRESNO_CITY[1], latestOverall) : null;
  const tickerItems = useMemo(
    () =>
      (monitors.data?.sites ?? [])
        .filter(inCounty)
        .map((site) => ({site, reading: lastHour == null ? undefined : readingAt(site, lastHour)}))
        .sort((a, b) => (b.reading?.aqi ?? -1) - (a.reading?.aqi ?? -1)),
    [monitors.data, lastHour, inCounty],
  );
  const fw = fresno.data;
  const fi = fw ? fw.weather.hourly.time.findIndex((t) => t > Date.now()) - 1 : -1;
  const fresnoMix = fw && fi >= 0 ? fw.weather.hourly.boundary_layer_height[fi] : null;
  const worstNow = useMemo(() => {
    let w: {site: Site; value: number} | null = null;
    for (const {site, reading} of tickerItems) if (reading?.aqi != null && (!w || reading.aqi > w.value)) w = {site, value: reading.aqi};
    return w;
  }, [tickerItems]);

  return (
    <Theme theme={theme.theme} mode={theme.mode}>
      <Section variant="section" padding={0} minHeight="100svh">
        <Nav design={design} onDesign={switchDesign} live={lastHour} />
        <Hero
          design={design}
          aqi={fresnoAqi}
          hour={lastHour}
          worst={worstNow}
          mixM={fresnoMix}
          windMph={fw?.weather.current.wind_speed_10m ?? null}
          windFromDeg={fw?.weather.current.wind_direction_10m ?? null}
          ticker={tickerItems}
          onPickPlace={(p) => {
            pick(p.at);
            setFlight({at: p.at, zoom: 12, nonce: Date.now()});
            document.getElementById('map')?.scrollIntoView({behavior: 'smooth'});
          }}
          onPickSite={pickSite}
        />

        <MapStage narrow={narrow}>
          {map}
          {alertList[0] && (
            <p className="mapalert">
              <strong>{alertList[0].event}</strong>
              {alertList[0].ends ? ` until ${fmt.dayHour(Date.parse(alertList[0].ends))}` : ''}, National Weather Service
            </p>
          )}
          {!narrow && (
            <>
              <aside className="float float--rail" data-open={railOpen || undefined} aria-label="Map layers">
                <VStack gap={5}>
                  {summaryEl}
                  {railEl}
                </VStack>
              </aside>
              <button type="button" className="railtoggle" aria-expanded={railOpen} onClick={() => setRailOpen((o) => !o)}>
                {railOpen ? 'Hide layers' : 'Layers'}
              </button>
              <AnimatePresence>
                {sel && (
                  <motion.aside
                    className="float float--insp"
                    aria-label="Selected place"
                    initial={{opacity: 0, x: 24}}
                    animate={{opacity: 1, x: 0}}
                    exit={{opacity: 0, x: 24}}
                    transition={{duration: 0.4, ease: [0.22, 1, 0.36, 1]}}>
                    {inspectorEl}
                  </motion.aside>
                )}
              </AnimatePresence>
            </>
          )}
          {timebar}
        </MapStage>
        {narrow && (
          <VStack gap={5} padding={4}>
            {summaryEl}
            {inspectorEl}
            {railEl}
          </VStack>
        )}

        <article className="bands">
          <MonitorsBand monitors={monitors.data} inCounty={inCounty} onPick={pickSite} />
          <ValleyBand fresno={fresno} measured={fresnoAqi} />
          <ForecastBand fresno={fresno} measured={fresnoAqi} />
          <OverlapBand
            cause={overlapCause}
            setCause={setOverlapCause}
            hotspots={hotspots}
            onShow={(h) => {
              setLayers((l) => ({...l, cause: overlapCause, overlap: true}));
              pick(h.at);
              setFlight({at: h.at, zoom: 12, nonce: Date.now()});
              document.getElementById('map')?.scrollIntoView({behavior: 'smooth'});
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
          <p className="foot__mark" aria-hidden="true">
            Airshed
          </p>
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

/** The bar across the top: see-through over the hero, solid once the page moves on. */
function Nav({design, onDesign, live}: {design: DesignId; onDesign: (d: DesignId, from: {x: number; y: number}) => void; live: number | null}) {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const on = () => setSolid(window.scrollY > window.innerHeight * 0.55);
    on();
    window.addEventListener('scroll', on, {passive: true});
    return () => window.removeEventListener('scroll', on);
  }, []);
  const links = [
    ['map', 'Map'],
    ['monitors', 'Monitors'],
    ['valley', 'The lid'],
    ['forecast', 'Forecast'],
    ['overlap', 'Neighborhoods'],
    ['sources', 'Sources'],
  ];
  return (
    <nav className="nav" data-solid={solid || undefined} aria-label="Main">
      <a className="nav__mark" href="#top" onClick={(e) => (e.preventDefault(), window.scrollTo({top: 0, behavior: 'smooth'}))}>
        Airshed
      </a>
      <span className="nav__live">
        <span className="hero__live" aria-hidden="true" />
        {live ? `Live, ${fmt.hour(live)}` : 'Connecting'}
      </span>
      <ul className="nav__links">
        {links.map(([id, label]) => (
          <li key={id}>
            <a href={`#${id}`}>{label}</a>
          </li>
        ))}
      </ul>
      <DesignSwitch value={design} onChange={onDesign} />
    </nav>
  );
}

/** The map rises out of the hero: it grows from an inset card to the full width as it arrives. */
function MapStage({narrow, children}: {narrow: boolean; children: ReactNode}) {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const {scrollYProgress} = useScroll({target: ref, offset: ['start end', 'start start']});
  const scale = useTransform(scrollYProgress, [0, 1], [still ? 1 : 0.9, 1]);
  const radius = useTransform(scrollYProgress, [0, 1], [still ? 16 : 40, 16]);
  return (
    <section id="map" ref={ref} className="mapband" aria-label="Live map">
      <motion.section className={narrow ? 'stage stage--narrow' : 'stage'} style={{scale, borderRadius: radius}}>
        {children}
      </motion.section>
    </section>
  );
}