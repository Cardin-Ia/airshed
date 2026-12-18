import type {CSSProperties} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Link as LinkIcon, X as CloseIcon} from 'lucide-react';
import {category, POLLUTANTS, type Pollutant} from '../lib/aqi';
import {bearingName, type LngLat} from '../lib/geo';
import {fmt, type Live} from '../lib/useLive';
import type {PointData, Reading, Site} from '../lib/sources';
import {CAUSES, type TractProps} from '../lib/causes';
import {AqiChip, CountUp} from './bits';
import {AqiStrip, PercentileRow} from './charts';

export type SelectionView = {
  at: LngLat;
  place: string;
  inCounty: boolean;
  estimate: number | null;
  nearest: {site: Site; km: number; reading: Reading | undefined}[];
  tract: TractProps | null;
  fire: {name: string; km: number} | null;
  hour: number;
  isLatest: boolean;
};

const mi = (km: number) => (km < 1.6 ? `${Math.round(km * 3281).toLocaleString()} ft` : `${(km / 1.609).toFixed(km < 16 ? 1 : 0)} mi`);
const fade = {
  initial: {opacity: 0, y: 8},
  animate: {opacity: 1, y: 0},
  exit: {opacity: 0, y: -6},
  transition: {duration: 0.32, ease: [0.22, 1, 0.36, 1] as const},
};

/** The short answer that sits right under the pin. */
export function PinCard({sel, pollutant, onClose}: {sel: SelectionView; pollutant: Pollutant; onClose: () => void}) {
  const c = category(sel.estimate);
  const near = sel.nearest[0];
  return (
    <AnimatePresence mode="wait">
      <motion.article
        key={`${sel.at[0]},${sel.at[1]}`}
        className="pincard"
        initial={{opacity: 0, y: -6, scale: 0.96}}
        animate={{opacity: 1, y: 0, scale: 1}}
        exit={{opacity: 0, scale: 0.97}}
        transition={{duration: 0.28, ease: [0.22, 1, 0.36, 1]}}
        onClick={(e) => e.stopPropagation()}>
        <HStack gap={2} vAlign="center" hAlign="between">
          <Text type="label" weight="medium" maxLines={1}>
            {sel.place}
          </Text>
          <IconButton label="Close" size="md" variant="ghost" icon={<Icon icon={CloseIcon} size="sm" />} onClick={onClose} />
        </HStack>
        <HStack gap={2} vAlign="center">
          <span className="pincard__num" style={c ? {background: c.color, color: c.ink} : undefined}>
            <CountUp value={sel.estimate} />
          </span>
          <VStack gap={0.5}>
            <Text type="body" weight="medium">
              {c ? c.name : 'No nearby readings'}
            </Text>
            <Text type="supporting" color="secondary">
              {POLLUTANTS.find((p) => p.id === pollutant)!.label} AQI, {sel.isLatest ? 'now' : fmt.dayHour(sel.hour)}
            </Text>
          </VStack>
        </HStack>
        {near && (
          <Text type="supporting" color="secondary" display="block" as="p">
            Estimated between monitors. Nearest is {near.site.name}, {mi(near.km)} away.
          </Text>
        )}
      </motion.article>
    </AnimatePresence>
  );
}

export function Inspector({
  sel,
  point,
  onShare,
  onClose,
}: {
  sel: SelectionView;
  point: Live<PointData>;
  onShare: () => void;
  onClose: () => void;
}) {
  const c = category(sel.estimate);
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
    <AnimatePresence mode="wait">
      <motion.section key={`${sel.at[0]},${sel.at[1]}`} className="inspector" aria-live="polite" {...fade}>
        <VStack gap={4}>
          <HStack gap={2} hAlign="between" vAlign="start">
            <VStack gap={0.5}>
              <Heading level={2}>{sel.place}</Heading>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {sel.at[1].toFixed(4)}, {sel.at[0].toFixed(4)}
                {sel.inCounty ? '' : ', outside Fresno County'}
              </Text>
            </VStack>
            <HStack gap={1}>
              <IconButton label="Copy a link to this place" tooltip="Copy link" size="md" variant="ghost" icon={<Icon icon={LinkIcon} size="sm" />} onClick={onShare} />
              <IconButton label="Clear the selected place" tooltip="Clear" size="md" variant="ghost" icon={<Icon icon={CloseIcon} size="sm" />} onClick={onClose} />
            </HStack>
          </HStack>

          <section className="reading" style={c ? ({'--cat': c.color, '--cat-ink': c.ink} as CSSProperties) : undefined}>
            <CountUp value={sel.estimate} className="reading__num" />
            <VStack gap={1}>
              <Text type="large" weight="medium">
                {c ? c.name : 'No monitor close enough'}
              </Text>
              <Text type="supporting" color="secondary">
                {c ? c.advice : 'Use the model readings below for this spot.'}
              </Text>
            </VStack>
          </section>

          <VStack gap={2}>
            <Heading level={3}>Measured nearby</Heading>
            <ol className="near">
              {sel.nearest.map(({site, km, reading}) => (
                <li key={site.id}>
                  <AqiChip value={reading?.aqi ?? null} size="sm" />
                  <span className="near__name">{site.name}</span>
                  <span className="near__km">{mi(km)}</span>
                  <span className="near__detail">
                    {[
                      reading?.pm25 != null ? `PM2.5 ${reading.pm25} µg/m³` : null,
                      reading?.ozone != null ? `ozone ${reading.ozone} ppb` : null,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'No pollutant detail this hour'}
                  </span>
                </li>
              ))}
            </ol>
            <Text type="supporting" color="secondary">
              Regulatory monitors via EPA AirNow. The big number is a distance-weighted blend of them.
            </Text>
          </VStack>

          <Divider />

          <VStack gap={2}>
            <HStack hAlign="between" vAlign="center">
              <Heading level={3}>Model for this exact spot</Heading>
              {point.isLoading && (
                <Text type="supporting" color="secondary">
                  Loading
                </Text>
              )}
            </HStack>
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
                    <AqiChip value={air.us_aqi} size="sm" />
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
                <Text type="supporting" color="secondary">
                  Copernicus CAMS global model via Open-Meteo, a grid about 40 km wide, so it smooths out local peaks the
                  monitors catch.
                </Text>
              </>
            )}
          </VStack>

          <Divider />

          <VStack gap={2}>
            <Heading level={3}>Weather and the lid</Heading>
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
                <dd>
                  {mix == null || !Number.isFinite(mix) ? 'Unknown' : `${(Math.round((mix * 3.281) / 10) * 10).toLocaleString()} ft, ${lidWord}`}
                </dd>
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
            <Heading level={3}>This neighborhood's long-run burden</Heading>
            {sel.tract ? (
              <>
                <Text type="supporting" color="secondary">
                  Census tract {String(sel.tract.tract).slice(-6)}, {sel.tract.ACS2019TotalPop.toLocaleString()} people.
                  Percentiles against all of California: 90 means worse than 90% of the state.
                </Text>
                <ul className="pcts">
                  {CAUSES.map((cz) => (
                    <PercentileRow key={cz.id} label={cz.label} note={cz.note} value={sel.tract![cz.id]} />
                  ))}
                </ul>
                <Text type="supporting" color="secondary">
                  CalEnviroScreen 4.0, California OEHHA.
                </Text>
              </>
            ) : (
              <Text type="supporting" color="secondary">
                Pick a spot inside Fresno County to see its census tract.
              </Text>
            )}
          </VStack>

          <Text type="supporting" color="secondary">
            {sel.fire
              ? `Nearest active wildfire: ${sel.fire.name}, ${mi(sel.fire.km)} away.`
              : 'No active wildfire of 10 acres or more within about 80 miles of the county.'}
          </Text>
        </VStack>
      </motion.section>
    </AnimatePresence>
  );
}
