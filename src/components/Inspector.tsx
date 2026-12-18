import type {CSSProperties} from 'react';
import {AnimatePresence, motion, useReducedMotion} from 'motion/react';
import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {ChevronDown, Link as LinkIcon, X as CloseIcon} from 'lucide-react';
import {category, POLLUTANTS, type Pollutant} from '../lib/aqi';
import {bearingName, type LngLat} from '../lib/geo';
import {fmt, type Live} from '../lib/useLive';
import type {PointData, Site} from '../lib/sources';
import {CAUSES, type TractProps} from '../lib/causes';
import {ESTIMATE_MAX_KM, mi, provenance, STALE_HOURS, type Assessment, type Obs} from '../lib/trust';
import {AqiChip} from './bits';
import {AqiStrip, PercentileRow} from './charts';
import {HistoryPanel} from './History';
import type {HistoryIndex} from '../lib/data';

export type SelectionView = {
  at: LngLat;
  place: string;
  county: string | null; // county name, from simplified outlines
  hasDetail: boolean; // inside a region with detailed layers (Fresno County, the Los Angeles pilot)
  a: Assessment;
  nearest: {site: Site; km: number; fresh: Obs | null; last: Obs | null}[];
  tract: TractProps | null;
  fire: {name: string; km: number} | null;
  hour: number; // the hour the map shows: now, or the replayed hour
  isReplay: boolean;
  isDefault: boolean; // the opening view, not something the visitor picked
  isPrivate: boolean; // from Use my location: kept out of the address bar
  siteId: string | null; // when the place is a monitor that was picked as such
};

const EASE = [0.22, 1, 0.36, 1] as const;

/** Small tag that says what kind of number sits next to it. */
export function Kind({k}: {k: 'Measured' | 'Estimated' | 'Modeled' | 'Live now' | 'Replay'}) {
  return (
    <span className="kind" data-kind={k.toLowerCase().replace(' ', '-')}>
      {k}
    </span>
  );
}

/**
 * The one card for the selected place. Compact by default: place, AQI, category, the hour it was
 * observed and where it comes from. "Details" opens the rest in the same card, never in a second panel.
 */
export function PlaceCard({
  sel,
  pollutant,
  point,
  history,
  isOpen,
  setOpen,
  onShare,
  onClose,
}: {
  sel: SelectionView;
  pollutant: Pollutant;
  point: Live<PointData>;
  history: Live<HistoryIndex | null>;
  isOpen: boolean;
  setOpen: (b: boolean) => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const still = useReducedMotion();
  const a = sel.a;
  const value = a.kind === 'none' ? null : a.value;
  const c = category(value);
  const pol = POLLUTANTS.find((p) => p.id === pollutant)!;
  const obsHour = a.kind === 'measured' ? a.obs.t : a.kind === 'estimated' ? a.obsHour : null;
  const where = provenance(a).replace(/^(Measured|Estimated),?\s*/, '');

  return (
    <section className="place" data-open={isOpen || undefined} aria-label={`Air at ${sel.place}`}>
      <HStack gap={2} hAlign="between" vAlign="start">
        <VStack gap={0.5}>
          <Heading level={2}>{sel.place}</Heading>
          <Text type="supporting" color="secondary">
            {sel.isReplay ? (
              <>
                <Kind k="Replay" /> map and reading for {fmt.dayHour(sel.hour)}
              </>
            ) : obsHour ? (
              `Observed ${fmt.hour(obsHour)}`
            ) : (
              'No current observation'
            )}
            {sel.county ? `, ${sel.county} County` : ''}
            {sel.isDefault ? '. Default view: search or tap the map for another place' : ''}
            {sel.isPrivate ? '. Your location stays on this device' : ''}
          </Text>
        </VStack>
        <HStack gap={0.5}>
          <IconButton label="Copy a link to this place" tooltip="Copy link" size="md" variant="ghost" icon={<Icon icon={LinkIcon} size="sm" />} onClick={onShare} />
          <IconButton label="Clear the selected place" tooltip="Clear" size="md" variant="ghost" icon={<Icon icon={CloseIcon} size="sm" />} onClick={onClose} />
        </HStack>
      </HStack>

      <section className="reading" style={c ? ({'--cat': c.color, '--cat-ink': c.ink} as CSSProperties) : undefined} data-none={a.kind === 'none' || undefined}>
        {a.kind === 'none' ? (
          <span className="reading__num" aria-hidden="true">
            –
          </span>
        ) : (
          // the real number, at once: no count-up from zero
          <span className="reading__num">{value == null ? '–' : Math.round(value)}</span>
        )}
        <VStack gap={0.5}>
          <Text type="large" weight="medium">
            {c ? c.name : a.kind === 'none' && a.reason === 'stale' ? 'No current measurements' : a.kind === 'none' && a.reason === 'coverage' ? 'Outside live coverage' : a.kind === 'none' && a.reason === 'history' ? 'No replay history here' : 'No nearby measurements'}
          </Text>
          <Text type="supporting" color="secondary">
            {a.kind === 'measured' ? <Kind k="Measured" /> : a.kind === 'estimated' ? <Kind k="Estimated" /> : null} {a.kind === 'none' ? '' : where}
          </Text>
          {a.kind !== 'none' && (
            <Text type="supporting" color="secondary">
              {pol.label} AQI
            </Text>
          )}
        </VStack>
      </section>

      {a.kind === 'none' && (
        <Text type="supporting" color="secondary" display="block">
          {a.reason === 'coverage'
            ? 'The map moved here, but Airshed reads California monitors only. The regional model forecast in Details still applies here.'
            : a.reason === 'history'
            ? 'Replay keeps a day of history only in the detailed regions, Fresno County and the Los Angeles pilot. Elsewhere the map holds the last few hours: go back to live for a reading here.'
            : a.reason === 'far'
            ? `The nearest monitor is ${a.nearestKm != null ? mi(a.nearestKm) : 'far'} away. Past ${mi(ESTIMATE_MAX_KM)} we do not estimate.`
            : a.reason === 'stale' && a.last
              ? `Last known ${Math.round(a.last.value)} at ${a.last.site.name}, observed ${fmt.dayHour(a.last.t)}. Readings older than ${STALE_HOURS} hours are not shown as current.`
              : 'The monitors have not reported for this hour yet.'}
        </Text>
      )}
      {c && !isOpen && (
        <span className="place__advice">
          <Text type="supporting" color="secondary" display="block">
            {c.advice}
          </Text>
        </span>
      )}

      <button type="button" className="place__toggle" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        {isOpen ? 'Fewer details' : 'Details: nearby monitors, model forecast, weather, burden'}
        <Icon icon={ChevronDown} size="sm" />
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.section
            className="place__more"
            initial={still ? false : {opacity: 0, height: 0}}
            animate={{opacity: 1, height: 'auto'}}
            exit={still ? undefined : {opacity: 0, height: 0}}
            transition={{duration: 0.35, ease: EASE}}>
            <Details sel={sel} point={point} history={history} />
          </motion.section>
        )}
      </AnimatePresence>
    </section>
  );
}

function Details({sel, point, history}: {sel: SelectionView; point: Live<PointData>; history: Live<HistoryIndex | null>}) {
  const d = point.data;
  const air = d?.air.current;
  const wx = d?.weather.current;
  const now = Date.now();
  const hi = d ? d.weather.hourly.time.findIndex((t) => t > now) - 1 : -1;
  const mix = d && hi >= 0 ? d.weather.hourly.boundary_layer_height[hi] : null;
  const t850 = d && hi >= 0 ? d.weather.hourly.temperature_850hPa[hi] : null;
  const t2 = d && hi >= 0 ? d.weather.hourly.temperature_2m[hi] : null;
  const warmer = t850 != null && t2 != null && Number.isFinite(t850) && Number.isFinite(t2) ? t850 - t2 : null;
  const lidWord =
    mix == null || !Number.isFinite(mix)
      ? null
      : mix < 300
        ? 'very low: pollution stays at street level'
        : mix < 800
          ? 'low: little room for pollution to spread'
          : 'high enough to mix pollution upward';

  return (
    <VStack gap={4}>
      <Divider />
      <VStack gap={2}>
        <HStack gap={1.5} vAlign="center">
          <Heading level={3}>Monitors nearby</Heading>
          <Kind k={sel.isReplay ? 'Replay' : 'Measured'} />
        </HStack>
        <ol className="near">
          {sel.nearest.map(({site, km, fresh, last}) => (
            <li key={site.id} data-stale={!fresh || undefined}>
              <AqiChip value={fresh?.value ?? null} size="sm" />
              <span className="near__name">{site.name}</span>
              <span className="near__km">{mi(km)}</span>
              <span className="near__detail">
                {fresh
                  ? `Observed ${fmt.dayHour(fresh.t)}${fresh.reading.pm25 != null ? `, PM2.5 ${fresh.reading.pm25} µg/m³` : ''}${
                      fresh.reading.ozone != null ? `, ozone ${fresh.reading.ozone} ppb` : ''
                    }`
                  : last
                    ? `Stale: last ${Math.round(last.value)} at ${fmt.dayHour(last.t)}`
                    : 'No readings'}
              </span>
            </li>
          ))}
        </ol>
        <Text type="supporting" color="secondary">
          Regulatory monitors via EPA AirNow. Within 2 km of one we show its reading; farther out, a distance-weighted estimate from
          monitors within 50 km, up to 25 km from the nearest. Readings older than {STALE_HOURS} hours are stale.
        </Text>
      </VStack>

      <Divider />

      <HistoryPanel index={history} at={sel.at} siteId={sel.siteId} />

      <Divider />

      <VStack gap={2}>
        <HStack gap={1.5} vAlign="center" hAlign="between" wrap="wrap">
          <HStack gap={1.5} vAlign="center">
            <Heading level={3}>Regional model forecast</Heading>
            <Kind k="Modeled" />
          </HStack>
          {sel.isReplay && <Kind k="Live now" />}
        </HStack>
        <Text type="supporting" color="secondary">
          Copernicus CAMS via Open-Meteo, on a grid about 40 km wide. It smooths out local peaks the monitors catch: use it for the
          trend, not the number at your door.
        </Text>
        {point.error && !d && (
          <HStack gap={2} vAlign="center">
            <Text type="supporting" color="secondary">
              The model did not answer: {point.error}
            </Text>
            <Button label="Try again" size="sm" onClick={point.refresh} />
          </HStack>
        )}
        {air && (
          <>
            <dl className="facts">
              <dt>Model AQI</dt>
              <dd>
                <AqiChip value={air.us_aqi} size="sm" /> <span className="facts__note">model hour {fmt.hour(air.time)}</span>
              </dd>
              <dt>PM2.5</dt>
              <dd>{air.pm2_5?.toFixed(1)} µg/m³</dd>
              <dt>PM10</dt>
              <dd>{air.pm10?.toFixed(1)} µg/m³</dd>
              <dt>Ozone</dt>
              <dd>{Math.round(air.ozone)} µg/m³</dd>
              <dt>Nitrogen dioxide</dt>
              <dd>{air.nitrogen_dioxide?.toFixed(1)} µg/m³</dd>
              <dt>Carbon monoxide</dt>
              <dd>{Math.round(air.carbon_monoxide)} µg/m³</dd>
              <dt>Sulfur dioxide</dt>
              <dd>{air.sulphur_dioxide?.toFixed(1)} µg/m³</dd>
            </dl>
            <AqiStrip time={d!.air.hourly.time} values={d!.air.hourly.us_aqi} now={now} />
          </>
        )}
      </VStack>

      <Divider />

      <VStack gap={2}>
        <HStack gap={1.5} vAlign="center" hAlign="between" wrap="wrap">
          <HStack gap={1.5} vAlign="center">
            <Heading level={3}>Weather and mixing</Heading>
            <Kind k="Modeled" />
          </HStack>
          {sel.isReplay && <Kind k="Live now" />}
        </HStack>
        {wx && (
          <dl className="facts">
            <dt>Temperature</dt>
            <dd>{Math.round(wx.temperature_2m)}°F</dd>
            <dt>Humidity</dt>
            <dd>{Math.round(wx.relative_humidity_2m)}%</dd>
            <dt>Wind</dt>
            <dd>
              {Math.round(wx.wind_speed_10m)} mph from the {bearingName(wx.wind_direction_10m)}
              {wx.wind_gusts_10m > wx.wind_speed_10m + 4 ? `, gusts ${Math.round(wx.wind_gusts_10m)}` : ''}
            </dd>
            <dt>Mixing height</dt>
            <dd>{mix == null || !Number.isFinite(mix) ? 'Unknown' : `${(Math.round((mix * 3.281) / 10) * 10).toLocaleString()} ft, ${lidWord}`}</dd>
            <dt>Air a mile up</dt>
            <dd>
              {warmer == null
                ? 'Unknown'
                : warmer > 0
                  ? `${Math.round(warmer)}°F warmer than the ground: an inversion is holding the air down`
                  : `${Math.round(-warmer)}°F cooler than the ground${warmer > -8 ? ', weak mixing' : ', air can rise'}`}
            </dd>
          </dl>
        )}
      </VStack>

      <Divider />

      <VStack gap={2}>
        <Heading level={3}>Long-term pollution burden</Heading>
        {sel.tract ? (
          <>
            <Text type="supporting" color="secondary">
              Census tract {String(sel.tract.tract).slice(-6)}, {sel.tract.pop == null ? 'population unknown' : `${sel.tract.pop.toLocaleString()} people`}.
              Percentiles against all of California: 90 means a heavier burden than 90% of tracts. CalEnviroScreen 5.0, OEHHA, July 2026, built from
              several past years of data, not today's air.
              {sel.tract.CIscoreP == null || sel.tract.PopCharP == null || sel.tract.povP == null
                ? ` CalEnviroScreen 5.0 has no value here for some population and equity measures${sel.tract.CIscoreP == null ? ', so the tract has no overall score' : ''}. Missing values are shown as no data, never as zero.`
                : ''}
            </Text>
            <ul className="pcts">
              {CAUSES.map((cz) => (
                <PercentileRow key={cz.id} label={cz.label} note={cz.note} value={sel.tract![cz.id]} />
              ))}
            </ul>
          </>
        ) : (
          <Text type="supporting" color="secondary">
            {sel.hasDetail
              ? 'Zoom in closer to load the census tracts here.'
              : 'Neighborhood burden covers Fresno County and the Los Angeles pilot for now.'}
          </Text>
        )}
      </VStack>

      <Text type="supporting" color="secondary">
        {sel.fire ? `Nearest active wildfire: ${sel.fire.name}, ${mi(sel.fire.km)} away.` : 'No active wildfire of 10 acres or more in California right now.'}
      </Text>
    </VStack>
  );
}
