import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {Theme} from '@astryxdesign/core/theme';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Popover} from '@astryxdesign/core/Popover';
import {Section} from '@astryxdesign/core/Section';
import {Text} from '@astryxdesign/core/Text';
import {useToast} from '@astryxdesign/core/Toast';
import {category, CATEGORIES, type Pollutant} from './lib/aqi';
import {centroid, DATA_BBOX, FRESNO_CITY, idw, inPolygon, km, type LngLat} from './lib/geo';
import {inCalifornia} from './lib/searchShared';
import {fetchAlerts, fetchContours, fetchFires, fetchMonitors, fetchPoint, fetchWind, type Site} from './lib/sources';
import {useLive, fmt} from './lib/useLive';
import {placeName, useStatic, type CauseId} from './lib/causes';
import {assess, freshObs, freshReading, lastKnown, provenance} from './lib/trust';
import {MapView, type LayerState} from './map/MapView';
import {Guard} from './components/Guard';
import {BIVARIATE, classify} from './map/bivariate';
import {DESIGNS, type DesignId} from './themes';
import {PlaceCard, type SelectionView} from './components/Inspector';
import {CountySummary, LayerRail} from './components/LayerRail';
import {AlertChip, Appearance, Search, TimeBar} from './components/Chrome';
import {Hero} from './components/Hero';
import {ForecastBand, MonitorsBand, OverlapBand, SourcesBand, ValleyBand, type Hotspot} from './components/Sections';

const MIN = 60_000;
const HOUR = 3600e3;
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
/**
 * Shareable place links: #lat,lng or #lat,lng/Place%20name. Anything else in the hash is a section
 * link and is left alone. A malformed or out-of-range place link is reported, never swapped for Fresno.
 */
type HashPlace = {at: LngLat; name: string | null} | {error: string} | null;
function fromHash(): HashPlace {
  const m = /^#(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\/(.*))?$/.exec(location.hash);
  if (!m) return /^#-?\d/.test(location.hash) ? {error: 'That link does not hold a valid place.'} : null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return {error: 'That link points to coordinates that do not exist.'};
  let name: string | null = null;
  try {
    name = m[3] ? decodeURIComponent(m[3]).slice(0, 120) : null;
  } catch {
    name = null;
  }
  return {at: [lng, lat], name};
}
function placeUrl(at: LngLat, name: string | null): string {
  const base = `${location.origin}${location.pathname}`;
  return `${base}#${at[1].toFixed(5)},${at[0].toFixed(5)}${name ? `/${encodeURIComponent(name)}` : ''}`;
}
const INITIAL = fromHash();
const inLiveCoverage = ([lng, lat]: LngLat) => lng >= DATA_BBOX.west && lng <= DATA_BBOX.east && lat >= DATA_BBOX.south && lat <= DATA_BBOX.north;

export default function App() {
  const [design, setDesign] = useState<DesignId>(() => storedId('fa:design', ['inversion', 'paper', 'relief'] as const, 'inversion'));
  const [layers, setLayersRaw] = useState<LayerState>(() => stored('fa:layers', DEFAULT_LAYERS));
  const [pollutant, setPollutant] = useState<Pollutant>(() => storedId('fa:pollutant', ['overall', 'pm25', 'ozone', 'pm10'] as const, 'overall'));
  const [hourIdx, setHourIdx] = useState<number | null>(null);
  const [isPlaying, setPlaying] = useState(false);
  // the opening view is Fresno only when the link names no place; a broken place link opens empty
  const [selected, setSelected] = useState<LngLat | null>(() => (INITIAL == null ? FRESNO_CITY : 'at' in INITIAL ? INITIAL.at : null));
  const [selName, setSelName] = useState<string | null>(() => (INITIAL && 'at' in INITIAL ? INITIAL.name : null));
  const [selFlags, setSelFlags] = useState({isDefault: INITIAL == null, isPrivate: false});
  const [locNote, setLocNote] = useState<string | null>(INITIAL && 'error' in INITIAL ? INITIAL.error : null);
  const center = useRef<LngLat>(INITIAL && 'at' in INITIAL ? INITIAL.at : FRESNO_CITY);
  const [flight, setFlight] = useState<{at: LngLat; zoom: number; nonce: number} | null>(() =>
    INITIAL && 'at' in INITIAL ? {at: INITIAL.at, zoom: 13, nonce: 1} : null,
  );
  const [overlapCause, setOverlapCause] = useState<CauseId>('dieselP');
  const [cardOpen, setCardOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const toast = useToast();

  const setLayers = useCallback((fn: (l: LayerState) => LayerState) => setLayersRaw((l) => fn(l)), []);
  useEffect(() => save('fa:layers', layers), [layers]);
  useEffect(() => save('fa:design', design), [design]);
  useEffect(() => save('fa:pollutant', pollutant), [pollutant]);
  useEffect(() => {
    document.documentElement.dataset.design = design;
    document.documentElement.style.colorScheme = DESIGNS.find((d) => d.id === design)!.mode;
  }, [design]);
  // freshness is judged against the clock, so it has to tick
  useEffect(() => {
    const t = window.setInterval(() => setClock(Date.now()), MIN);
    return () => window.clearInterval(t);
  }, []);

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
  // `hour` is what the map shows. Live, readings are judged against the clock (so a stalled feed
  // shows as stale); in replay, against the replayed hour.
  const hours = monitors.data?.hours ?? [];
  const last = hours.length - 1;
  const index = hourIdx == null ? last : Math.min(hourIdx, last);
  const isReplay = hourIdx != null && index < last;
  const clockHour = Math.floor(clock / HOUR) * HOUR;
  const hour = last < 0 ? null : isReplay ? hours[index] : clockHour;
  const lastObserved = last >= 0 ? hours[last] : null;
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
  const obs = useMemo(() => freshObs(monitors.data, hour, pollutant), [monitors.data, hour, pollutant]);
  const samples = useMemo(() => obs.map((o) => ({lng: o.site.lng, lat: o.site.lat, v: o.value})), [obs]);

  const summary = useMemo(() => {
    const counts = CATEGORIES.map(() => 0);
    let worst: {site: Site; value: number} | null = null;
    for (const o of obs) {
      if (!inCounty(o.site)) continue;
      counts[CATEGORIES.indexOf(category(o.value)!)]++;
      if (!worst || o.value > worst.value) worst = {site: o.site, value: o.value};
    }
    return {counts, worst};
  }, [obs, inCounty]);

  const centroids = useMemo(() => stat.tracts?.features.map((f) => centroid(f.geometry)) ?? [], [stat.tracts]);
  const liveCause = layers.overlap ? layers.cause : null;
  const tractsLive = useMemo(() => {
    if (!stat.tracts) return null;
    return {
      type: 'FeatureCollection' as const,
      features: stat.tracts.features.map((f, i) => {
        // beyond the distance limits this is null, so the tract stays uncolored rather than guessed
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
      .filter((h) => h.air != null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  }, [stat.tracts, stat.towns, centroids, samples, overlapCause]);

  const sel: SelectionView | null = useMemo(() => {
    if (!selected || hour == null) return null;
    const nearest = (monitors.data?.sites ?? [])
      .map((site) => ({site, km: km(selected, [site.lng, site.lat]), fresh: freshReading(site, hour, pollutant), last: lastKnown(site, pollutant)}))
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
      place: selName ?? placeName(stat.towns, selected) ?? 'Selected place',
      inCounty: countyGeom ? inPolygon(selected, countyGeom) : true,
      // live readings exist only where monitors are loaded; elsewhere say so instead of guessing
      a: inLiveCoverage(selected) ? assess(selected, monitors.data, hour, pollutant) : {kind: 'none', reason: 'coverage', nearestKm: null, last: null},
      nearest,
      tract: tractF?.properties ?? null,
      fire,
      hour,
      isReplay,
      ...selFlags,
    };
  }, [selected, selName, selFlags, hour, monitors.data, pollutant, stat.tracts, stat.towns, fires.data, countyGeom, isReplay]);

  // live Fresno reading for the inversion explainer (always now, never the replayed hour)
  const fresnoNow = useMemo(() => assess(FRESNO_CITY, monitors.data, clockHour, 'overall'), [monitors.data, clockHour]);
  const fresnoAqi = fresnoNow.kind === 'none' ? null : fresnoNow.value;
  const liveObs = useMemo(() => freshObs(monitors.data, clockHour, 'overall'), [monitors.data, clockHour]);
  const tickerItems = useMemo(
    () =>
      (monitors.data?.sites ?? [])
        .filter(inCounty)
        .map((site) => ({site, reading: liveObs.find((o) => o.site.id === site.id)?.reading}))
        .sort((a, b) => (b.reading?.aqi ?? -1) - (a.reading?.aqi ?? -1)),
    [monitors.data, liveObs, inCounty],
  );
  const worstNow = useMemo(() => {
    let w: {site: Site; value: number} | null = null;
    for (const o of liveObs) if (inCounty(o.site) && (!w || o.value > w.value)) w = {site: o.site, value: o.value};
    return w;
  }, [liveObs, inCounty]);
  const fw = fresno.data;
  const fi = fw ? fw.weather.hourly.time.findIndex((t) => t > Date.now()) - 1 : -1;
  const fresnoMix = fw && fi >= 0 ? fw.weather.hourly.boundary_layer_height[fi] : null;
  const feedStale = lastObserved != null && clock - lastObserved > 3 * HOUR;

  // ---- actions --------------------------------------------------------------
  /** Select a place. Shareable picks go into the address bar; "my location" never does. */
  const pick = useCallback((at: LngLat, name: string | null = null, opts: {isPrivate?: boolean} = {}) => {
    setSelected(at);
    setSelName(name);
    setSelFlags({isDefault: false, isPrivate: !!opts.isPrivate});
    setLocNote(null);
    history.replaceState(null, '', opts.isPrivate ? location.pathname : placeUrl(at, name));
  }, []);
  const [isLocating, setLocating] = useState(false);
  const locate = useCallback(() => {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      setLocNote('This browser cannot share a location here. Search for a place instead.');
      return;
    }
    setLocating(true);
    setLocNote('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const at: LngLat = [p.coords.longitude, p.coords.latitude];
        if (!inCalifornia(at[0], at[1])) {
          setLocNote('Your location is outside California, which is all Airshed covers. Search for a California place instead.');
          return;
        }
        pick(at, 'Your location', {isPrivate: true});
        setFlight({at, zoom: 13, nonce: Date.now()});
      },
      (err) => {
        setLocating(false);
        setLocNote(
          err.code === err.PERMISSION_DENIED
            ? 'Location is blocked for this site. Allow it in your browser settings, or search for a place instead.'
            : err.code === err.TIMEOUT
              ? 'Finding your location took too long. Try again, or search for a place instead.'
              : 'Your device could not find a location right now. Search for a place instead.',
        );
      },
      {enableHighAccuracy: false, timeout: 12000, maximumAge: 300000},
    );
  }, [pick]);
  const pickSite = useCallback(
    (s: Site) => {
      pick([s.lng, s.lat], s.name);
      setFlight({at: [s.lng, s.lat], zoom: 11, nonce: Date.now()});
      window.scrollTo({top: 0, behavior: 'smooth'});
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
      if (!selected) return;
      const url = placeUrl(selected, selName);
      await navigator.clipboard.writeText(url);
      toast({body: 'Link copied. It opens on this exact spot.'});
    } catch {
      toast({body: `Copy this link: ${selected ? placeUrl(selected, selName) : location.href}`});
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

  return (
    <Theme theme={theme.theme} mode={theme.mode}>
      <Section variant="section" padding={0} minHeight="100svh">
        <nav className="nav" data-solid aria-label="Main">
          <a className="nav__mark" href="#map" onClick={(e) => (e.preventDefault(), window.scrollTo({top: 0, behavior: 'smooth'}))}>
            Airshed
          </a>
          <span className="nav__live" title="Observed: the newest monitor hour. Checked: when this page last asked for it.">
            <span className="hero__live" aria-hidden="true" data-stale={feedStale || undefined} />
            {lastObserved
              ? `${feedStale ? 'Stale: last observed' : 'Observed'} ${fmt.hour(lastObserved)}${monitors.updatedAt ? `, checked ${fmt.clock(monitors.updatedAt)}` : ''}`
              : 'Connecting'}
          </span>
          <AlertChip alerts={alerts.data ?? []} />
          <ul className="nav__links">
            {[
              ['monitors', 'Monitors'],
              ['lid', 'The lid'],
              ['forecast', 'Forecast'],
              ['overlap', 'Neighborhoods'],
              ['sources', 'Sources'],
            ].map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`}>{label}</a>
              </li>
            ))}
          </ul>
          <Appearance value={design} onChange={switchDesign} />
        </nav>

        <main id="map" className="mapband" aria-labelledby="page-h">
          <h1 id="page-h" className="visually-hidden">Airshed: live air quality across Fresno County, California</h1>
          <section className="stage" data-replay={isReplay || undefined}>
            <Guard label="map">
              <MapView
                design={design}
                stat={stat}
                monitors={monitors.data}
                hour={hour}
                pollutant={pollutant}
                contours={isReplay ? null : contours.data}
                wind={wind.data}
                fires={fires.data}
                layers={layers}
                tracts={tractsLive}
                selected={selected}
                flight={flight}
                onPick={(at) => pick(at)}
                onMove={(c) => (center.current = c)}
                pin={null}
              />
            </Guard>

            <section className="mapui" aria-label="Find a place and map layers">
              <Search
                bias={() => ({lng: center.current[0], lat: center.current[1], near: placeName(stat.towns, center.current) ?? 'Fresno'})}
                onPick={(h) => {
                  pick([h.lng, h.lat], h.name);
                  setFlight({at: [h.lng, h.lat], zoom: h.zoom, nonce: Date.now()});
                }}
                onLocate={locate}
              />
              <Popover
                presentation="adaptive"
                placement="below"
                alignment="end"
                label="Map layers"
                isOpen={layersOpen}
                onOpenChange={setLayersOpen}
                width={340}
                content={
                  <section className="layerpop">
                    <VStack gap={5}>
                      <CountySummary worst={summary.worst} counts={summary.counts} hour={isReplay ? hour : lastObserved} isLatest={!isReplay} onPickSite={pickSite} />
                      <LayerRail pollutant={pollutant} setPollutant={setPollutant} layers={layers} setLayers={setLayers} bivCounts={bivCounts} sources={statuses} />
                    </VStack>
                  </section>
                }>
                <button type="button" className="chipbtn chipbtn--layers" aria-haspopup="dialog" aria-expanded={layersOpen}>
                  Layers
                </button>
              </Popover>
            </section>

            {(locNote || isLocating) && (
              <p className="locnote" role="status">
                {locNote}
                {!isLocating && (
                  <button type="button" aria-label="Dismiss" onClick={() => setLocNote(null)}>
                    ×
                  </button>
                )}
              </p>
            )}
            {isReplay && hour != null && (
              <p className="replaybadge" role="status">
                <strong>Replay</strong> map and selected reading show {fmt.dayHour(hour)}
                <button type="button" onClick={() => setHourIdx(null)}>
                  Back to live
                </button>
              </p>
            )}

            {sel ? (
              <aside className="placewrap" data-open={cardOpen || undefined}>
                <PlaceCard
                  sel={sel}
                  pollutant={pollutant}
                  point={point}
                  isOpen={cardOpen}
                  setOpen={setCardOpen}
                  onShare={share}
                  onClose={() => {
                    setSelected(null);
                    setCardOpen(false);
                    history.replaceState(null, '', location.pathname);
                  }}
                />
              </aside>
            ) : (
              <p className="pickhint">Click the map or search to check any place</p>
            )}

            <TimeBar hours={hours} index={Math.max(0, index)} setIndex={setHourIdx} isPlaying={isPlaying} setPlaying={setPlaying} />
          </section>
        </main>

        <article className="bands">
          <MonitorsBand monitors={monitors.data} inCounty={inCounty} onPick={pickSite} />
        </article>

        <section id="lid" className="explainer" aria-label="Why the valley holds its air">
          <Hero
            design={design}
            aqi={fresnoAqi}
            note={provenance(fresnoNow)}
            hour={lastObserved}
            worst={worstNow}
            mixM={fresnoMix}
            windMph={fw?.weather.current.wind_speed_10m ?? null}
            windFromDeg={fw?.weather.current.wind_direction_10m ?? null}
            ticker={tickerItems}
            onPickSite={pickSite}
          />
          <section className="bands">
            <ValleyBand fresno={fresno} measured={fresnoAqi} />
          </section>
        </section>

        <article className="bands">
          <ForecastBand fresno={fresno} measured={fresnoAqi} />
          <OverlapBand
            cause={overlapCause}
            setCause={setOverlapCause}
            hotspots={hotspots}
            onShow={(h) => {
              setLayers((l) => ({...l, cause: overlapCause, overlap: true}));
              pick(h.at, h.town);
              setFlight({at: h.at, zoom: 12, nonce: Date.now()});
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
          />
          <SourcesBand
            sources={[
              {name: 'EPA AirNow monitors', what: 'Hourly readings from air district, state, tribal and federal monitors, about a day of history.', href: 'https://www.airnow.gov', every: 'Checked every 10 minutes', ...monitors},
              {name: 'EPA AirNow contours', what: 'The official AQI map for the latest hour.', href: 'https://gispub.epa.gov/airnow/', every: 'Checked every 15 minutes', ...contours},
              {name: 'Open-Meteo air quality and weather', what: 'Modeled pollutants, forecast, wind, mixing height and temperatures aloft for any point.', href: 'https://open-meteo.com', every: 'Checked every 15 to 30 minutes', ...point},
              {name: 'National Weather Service', what: 'Active alerts for Fresno County, such as fog, wind and air quality.', href: 'https://www.weather.gov/hnx/', every: 'Checked every 5 minutes', ...alerts},
              {name: 'NIFC wildfire incidents', what: 'Current wildfires reported by interagency fire services.', href: 'https://data-nifc.opendata.arcgis.com', every: 'Checked every 15 minutes', ...fires},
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
              Built from public data. Not an official health advisory: for decisions, follow the San Joaquin Valley Air District and AirNow.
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
