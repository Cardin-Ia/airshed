import {useRef, useState, type ReactNode} from 'react';
import {AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll} from 'motion/react';
import {Button} from '@astryxdesign/core/Button';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {category, CATEGORIES} from '../lib/aqi';
import {fmt, type Live} from '../lib/useLive';
import type {Monitors, PointData, Site} from '../lib/sources';
import {CAUSES, type CauseId, type TractProps} from '../lib/causes';
import {STALE_HOURS} from '../lib/trust';
import type {LngLat} from '../lib/geo';
import {AqiChip} from './bits';
import {LidFigure, MixChart, Sparkline} from './charts';
import {Words} from './Motion';
import type {SourceStatus} from './LayerRail';

const EASE = [0.22, 1, 0.36, 1] as const;

/** A band: the title rises in word by word, the lead fades up after it. */
function Band({id, title, lead, children}: {id: string; title: string; lead: ReactNode; children: ReactNode}) {
  const still = useReducedMotion();
  return (
    <section id={id} className="band" aria-labelledby={`${id}-h`}>
      <VStack gap={6}>
        <VStack gap={3} maxWidth="52rem">
          <Heading level={2} id={`${id}-h`}>
            <Words text={title} />
          </Heading>
          <motion.span
            initial={still ? false : {opacity: 0, y: 14}}
            whileInView={{opacity: 1, y: 0}}
            viewport={{once: true}}
            transition={{duration: 0.7, ease: EASE, delay: 0.25}}>
            <Text type="large" color="secondary" textWrap="pretty">
              {lead}
            </Text>
          </motion.span>
        </VStack>
        {children}
      </VStack>
    </section>
  );
}

type Row = {site: Site; now: number | null; obsT: number | null; isStale: boolean; peak: number | null; series: (number | null)[]; pm25: number | null; ozone: number | null};

/** Every county monitor ranked, each bar growing to its reading as the list arrives. */
export function MonitorsBand({monitors, inArea, areaName, onPick}: {monitors: Monitors | null; inArea: (s: Site) => boolean; areaName: string; onPick: (s: Site) => void}) {
  const still = useReducedMotion();
  const rows: Row[] = (monitors?.sites ?? [])
    .filter(inArea)
    .map((site) => {
      const series = monitors!.hours.map((h) => site.readings.get(h)?.aqi ?? null);
      const lastT = [...monitors!.hours].reverse().find((h) => site.readings.get(h)?.aqi != null);
      const last = lastT ? site.readings.get(lastT) : undefined;
      const known = series.filter((v): v is number => v != null);
      // the newest hour often arrives as an AQI first; concentrations follow, so take the latest one present
      const latestOf = (k: 'pm25' | 'ozone') => {
        for (let j = monitors!.hours.length - 1; j >= 0; j--) {
          const v = site.readings.get(monitors!.hours[j])?.[k];
          if (v != null) return v;
        }
        return null;
      };
      // older than the freshness window: kept on the list, greyed and labeled, never ranked as current
      const isStale = lastT == null || Date.now() - lastT > STALE_HOURS * 3600e3;
      return {site, now: last?.aqi ?? null, obsT: lastT ?? null, isStale, peak: known.length ? Math.max(...known) : null, series, pm25: latestOf('pm25'), ozone: latestOf('ozone')};
    })
    .sort((a, b) => Number(a.isStale) - Number(b.isStale) || (b.now ?? -1) - (a.now ?? -1));
  const worst = rows.find((r) => !r.isStale);
  const max = Math.max(150, ...rows.map((r) => r.peak ?? 0));
  return (
    <Band
      id="monitors"
      title={`Every monitor in ${areaName}, ranked right now`}
      lead={
        worst?.now != null ? (
          <>
            Measured at the monitors. {worst.site.name} reads {Math.round(worst.now)}, {category(worst.now)?.name.toLowerCase()}. Each bar is the latest hour;
            the thin mark is its peak over the hours on record ({monitors!.hours.length} here). Pick a monitor to fly to it.
          </>
        ) : (
          'Readings arrive hourly from the air district, the state and federal agencies.'
        )
      }>
      <ol className="board">
        {rows.map((r, i) => {
          const c = r.isStale ? null : category(r.now);
          return (
            <motion.li
              data-stale={r.isStale || undefined}
              key={r.site.id}
              initial={still ? false : {opacity: 0, y: 18}}
              whileInView={{opacity: 1, y: 0}}
              viewport={{once: true, margin: '-5% 0px'}}
              transition={{duration: 0.55, ease: EASE, delay: Math.min(i, 10) * 0.045}}>
              <button type="button" className="board__row" onClick={() => onPick(r.site)}>
                <span className="board__rank">{i + 1}</span>
                <span className="board__name">
                  <Text type="body" weight="medium" display="block">
                    {r.site.name}
                  </Text>
                  <Text type="supporting" color="secondary" display="block">
                    {r.site.agency}
                  </Text>
                </span>
                <span className="board__bar" aria-hidden="true">
                  <motion.span
                    className="board__fill"
                    style={{background: c?.color}}
                    initial={still ? false : {scaleX: 0}}
                    whileInView={{scaleX: r.isStale ? 0 : (r.now ?? 0) / max}}
                    viewport={{once: true}}
                    transition={{duration: 1.1, ease: EASE, delay: 0.15 + Math.min(i, 10) * 0.05}}
                  />
                  {r.peak != null && <span className="board__peak" style={{insetInlineStart: `${(r.peak / max) * 100}%`}} />}
                </span>
                <span className="board__v" style={c ? {color: c.color} : undefined}>
                  {r.now == null || r.isStale ? '–' : Math.round(r.now)}
                </span>
                <span className="board__spark">
                  <Sparkline values={r.series} label={`${r.site.name}, hours on record, peak ${r.peak ?? 'unknown'}`} />
                </span>
                <span className="board__detail">
                  {r.isStale
                    ? `Stale: last ${r.now == null ? 'none' : Math.round(r.now)}${r.obsT ? ` at ${fmt.dayHour(r.obsT)}` : ''}`
                    : [r.obsT ? `Observed ${fmt.hour(r.obsT)}` : null, r.pm25 != null ? `PM2.5 ${r.pm25} µg/m³` : null, r.ozone != null ? `ozone ${r.ozone} ppb` : null].filter(Boolean).join(', ')}
                </span>
              </button>
            </motion.li>
          );
        })}
      </ol>
    </Band>
  );
}

/**
 * The valley as a scroll story. The figure stays pinned while four short beats pass, and the lid
 * follows the live forecast between them: its height now, the afternoon peak, the fall after dark.
 */
export function ValleyBand({fresno, measured}: {fresno: Live<PointData>; measured: number | null}) {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const d = fresno.data;
  const now = Date.now();
  const H = d?.weather.hourly;
  const i = H ? H.time.findIndex((t) => t > now) - 1 : -1;
  const nowMix = H && i >= 0 ? H.boundary_layer_height[i] : null;
  const warmer = H && i >= 0 ? H.temperature_850hPa[i] - H.temperature_2m[i] : null;
  // the next peak, then the low that follows it
  let peakI = -1;
  let lowI = -1;
  if (H && i >= 0) {
    for (let k = i; k < Math.min(H.time.length, i + 30); k++)
      if (peakI < 0 || H.boundary_layer_height[k] > H.boundary_layer_height[peakI]) peakI = k;
    for (let k = peakI; k < Math.min(H.time.length, peakI + 14); k++)
      if (lowI < 0 || H.boundary_layer_height[k] < H.boundary_layer_height[lowI]) lowI = k;
  }
  const ftOf = (m: number | null | undefined) => (m == null || !Number.isFinite(m) ? null : Math.round((m * 3.281) / 10) * 10);
  const nowFt = ftOf(nowMix);
  const peakFt = H && peakI >= 0 ? ftOf(H.boundary_layer_height[peakI]) : null;
  const lowFt = H && lowI >= 0 ? ftOf(H.boundary_layer_height[lowI]) : null;
  const keyM = [nowMix, nowMix, H && peakI >= 0 ? H.boundary_layer_height[peakI] : nowMix, H && lowI >= 0 ? H.boundary_layer_height[lowI] : nowMix];

  const beats = [
    {
      t: 'Mountains wall the valley on three sides.',
      b: 'The Coast Range to the west, the Sierra Nevada to the east, the Tehachapis to the south. Air that settles here has few ways out.',
    },
    {
      t: nowFt != null ? `Right now the lid sits ${nowFt.toLocaleString()} ft up.` : 'On calm nights a lid of warm air settles on top.',
      b:
        warmer != null && warmer > 0
          ? `Air a mile up is ${Math.round(warmer)}°F warmer than the ground. Warm air over cold air does not mix, so smoke, exhaust and dust stay at breathing height.`
          : 'Warm air over cold air does not mix, so smoke, exhaust and dust stay at breathing height.',
    },
    {
      t: peakFt != null && H ? `By ${fmt.dayHour(H.time[peakI])} it lifts to ${peakFt.toLocaleString()} ft.` : 'Afternoon sun lifts the lid.',
      b: 'The sun warms the ground, the ground warms the air, and the polluted layer can finally stir upward and thin out.',
    },
    {
      t: lowFt != null && H ? `After dark it falls back to ${lowFt.toLocaleString()} ft.` : 'After dark it falls again.',
      b: 'The ground cools, the lid drops, and the day’s pollution settles back over the neighborhoods. That is why winter mornings are often the worst.',
    },
  ];

  const [p, setP] = useState(0);
  const {scrollYProgress} = useScroll({target: ref, offset: ['start start', 'end end']});
  useMotionValueEvent(scrollYProgress, 'change', (v) => setP(v));
  const beat = Math.min(3, Math.floor(p * 4.0001));
  // each beat shows its own height; the lid travels there in the first part of the beat
  const seg = Math.min(3.999, p * 4);
  const from = keyM[Math.max(0, beat - 1)];
  const to = keyM[beat];
  const f = Math.min(1, (seg - beat) / 0.45);
  const mixShown = from == null || to == null ? nowMix : from + (to - from) * (1 - (1 - f) ** 3);

  const start = Math.max(0, i - 6);
  const H24 = H ? {time: H.time.slice(start, start + 54), mix: H.boundary_layer_height.slice(start, start + 54)} : null;

  return (
    <>
    <section id="valley" className="story" ref={ref} aria-labelledby="valley-h">
      <section className="story__pin">
        <VStack gap={4} maxWidth="34rem">
          <h2 id="valley-h" className="story__kicker">
            Why the valley holds its air
          </h2>
          <ol className="story__dots" aria-hidden="true">
            {beats.map((_, k) => (
              <li key={k} data-on={k <= beat || undefined} />
            ))}
          </ol>
          <AnimatePresence mode="wait">
            <motion.section
              key={beat}
              className="story__beat"
              initial={still ? false : {opacity: 0, y: 28, filter: 'blur(6px)'}}
              animate={{opacity: 1, y: 0, filter: 'blur(0px)'}}
              exit={still ? undefined : {opacity: 0, y: -18, filter: 'blur(4px)'}}
              transition={{duration: 0.5, ease: EASE}}>
              <p className="story__t">{beats[beat].t}</p>
              <Text type="large" color="secondary" textWrap="pretty">
                {beats[beat].b}
              </Text>
            </motion.section>
          </AnimatePresence>
        </VStack>
        <figure className="story__fig">
          <LidFigure mixM={mixShown} aqi={measured} warmerAloft={beat === 1 ? warmer : null} isScrubbed />
          <figcaption>
            <Text type="supporting" color="secondary">
              Live mixing height over Fresno, Open-Meteo model. Simplified profile at Fresno's latitude, heights stretched near the
              ground so a low lid shows. The haze is the color of the air measured in Fresno now.
            </Text>
          </figcaption>
        </figure>
      </section>
    </section>
      {H24 && H24.time.length > 1 && (
        <figure className="story__after">
          <Heading level={3}>Mixing height, the next two days</Heading>
          <MixChart time={H24.time} mix={H24.mix} now={now} />
        </figure>
      )}
    </>
  );
}

export type Hotspot = {tract: TractProps; at: LngLat; town: string; air: number | null};

export function OverlapBand({
  cause,
  setCause,
  hotspots,
  onShow,
  emptyNote,
}: {
  emptyNote: string | null;
  cause: CauseId;
  setCause: (c: CauseId) => void;
  hotspots: Hotspot[];
  onShow: (h: Hotspot) => void;
}) {
  const cz = CAUSES.find((c) => c.id === cause)!;
  const still = useReducedMotion();
  return (
    <Band
      id="overlap"
      title="Where today's air meets an old burden"
      lead={
        <>
          These neighborhoods breathe bad air today on top of a heavy long-run load of {cz.label.toLowerCase()}, compared with the rest of
          California. Switch the burden to see who carries what.
        </>
      }>
      <HStack gap={1} wrap="wrap" as="nav" aria-label="Burden to compare">
        {CAUSES.filter((c) => c.kind !== 'health').map((c) => (
          <Button key={c.id} label={c.label} size="sm" variant={c.id === cause ? 'primary' : 'secondary'} onClick={() => setCause(c.id)} />
        ))}
      </HStack>
      {emptyNote && (
        <Text type="supporting" color="secondary" display="block">
          {emptyNote}
        </Text>
      )}
      <ol className="hot">
        {hotspots.map((h, i) => (
          <motion.li
            key={`${cause}-${h.tract.tract}`}
            initial={still ? false : {opacity: 0, x: -14}}
            animate={{opacity: 1, x: 0}}
            transition={{delay: i * 0.045, duration: 0.45, ease: EASE}}>
            <span className="hot__rank">{i + 1}</span>
            <AqiChip value={h.air} />
            <span className="hot__name">
              <Text type="body" weight="medium" display="block">
                {h.town}
              </Text>
              <Text type="supporting" color="secondary" display="block">
                Estimated AQI from nearby monitors. Tract {String(h.tract.tract).slice(-6)}, {h.tract.ACS2019TotalPop.toLocaleString()} people, asthma ER visits{' '}
                {h.tract.asthmaP == null ? 'unknown' : `${Math.round(h.tract.asthmaP)}th percentile`}
              </Text>
            </span>
            <span className="hot__bar" aria-label={`${cz.label}: ${Math.round(h.tract[cause] ?? 0)}th percentile`}>
              <motion.span
                initial={still ? false : {scaleX: 0}}
                animate={{scaleX: (h.tract[cause] ?? 0) / 100}}
                transition={{duration: 0.9, ease: EASE, delay: 0.1 + i * 0.045}}
              />
            </span>
            <span className="hot__pct">{Math.round(h.tract[cause] ?? 0)}</span>
            <Button label="Show on map" size="sm" variant="ghost" onClick={() => onShow(h)} />
          </motion.li>
        ))}
      </ol>
      <Text type="supporting" color="secondary">
        Ranked by today's estimate multiplied by the burden percentile. Percentiles from CalEnviroScreen 4.0 (2021).
      </Text>
    </Band>
  );
}

export function SourcesBand({sources}: {sources: (SourceStatus & {what: string; href: string; every: string})[]}) {
  return (
    <Band id="sources" title="Where every number comes from" lead="Your browser pulls each source directly, on its own schedule. Nothing here is typed in by hand.">
      <ul className="sources">
        {sources.map((s) => (
          <li key={s.name}>
            <Text type="body" weight="medium" display="block">
              <a href={s.href} target="_blank" rel="noopener noreferrer">
                {s.name}
              </a>
            </Text>
            <Text type="supporting" color="secondary" display="block">
              {s.what}
            </Text>
            <Text type="supporting" display="block">
              {s.every}. {s.error ? `Last try failed: ${s.error}` : s.updatedAt ? `Checked ${fmt.clock(s.updatedAt)}.` : 'Loading.'}
            </Text>
          </li>
        ))}
      </ul>
      <VStack gap={1} maxWidth="44rem">
        <Text type="supporting" color="secondary">
          Measured, estimated, modeled. Within 2 km (1.2 mi) of a reporting monitor we show its own reading. From there to 25 km (16 mi) from the nearest one, we show an inverse-distance estimate from monitors within 50 km: closer monitors count more. Past 25 km we show no number. These follow EPA's monitor siting scales (neighborhood scale 0.5 to 4 km, urban scale 4 to 50 km). A reading is current for 3 hours after it is observed; older readings are shown only as a labeled last known value. Model numbers come from a regional grid about 40 km wide and are labeled as modeled. The estimate fills gaps, it does not measure
          them. Low-cost sensors such as PurpleAir would add street-level detail but need a key, so they are not included. Colors follow
          the EPA scale: {CATEGORIES.map((c) => c.name.toLowerCase()).join(', ')}.
        </Text>
      </VStack>
    </Band>
  );
}

/** The next four days from the model, one column a day: the peak set large, the hours as bars. */
export function ForecastBand({fresno, measured, placeName}: {fresno: Live<PointData>; measured: number | null; placeName: string}) {
  const still = useReducedMotion();
  const A = fresno.data?.air;
  if (!A) return null;
  const dayKey = (t: number) => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles'}).format(t);
  const today = dayKey(Date.now());
  const days: {key: string; label: string; hours: {t: number; v: number}[]}[] = [];
  A.hourly.time.forEach((t, k) => {
    const key = dayKey(t);
    // today starts at the current hour: the question is what is still to come
    if (key < today || t < Date.now() - 3600e3) return;
    let d = days.find((x) => x.key === key);
    if (!d) {
      if (days.length === 4) return;
      d = {key, label: key === today ? 'Today' : fmt.day(t), hours: []};
      days.push(d);
    }
    d.hours.push({t, v: A.hourly.us_aqi[k]});
  });
  const modelNow = A.current.us_aqi;
  const gap = measured != null && Number.isFinite(modelNow) ? Math.round(measured - modelNow) : null;
  return (
    <Band
      id="forecast"
      title="Will it clear? The next four days"
      lead={
        <>
          Modeled, not measured: the regional air-quality model's outlook for {placeName}.{' '}
          {gap != null && Math.abs(gap) >= 10
            ? `Right now it reads ${Math.round(modelNow)} while the monitors measure ${Math.round(measured!)}, so read it for the trend, not the exact number.`
            : 'Right now it agrees closely with the monitors.'}
        </>
      }>
      <ol className="fc">
        {days.map((d, i) => {
          const vals = d.hours.map((h) => h.v).filter(Number.isFinite);
          const peak = vals.length ? Math.max(...vals) : null;
          const peakAt = d.hours.find((h) => h.v === peak);
          const c = category(peak);
          return (
            <motion.li
              key={d.key}
              initial={still ? false : {opacity: 0, y: 24}}
              whileInView={{opacity: 1, y: 0}}
              viewport={{once: true}}
              transition={{duration: 0.6, ease: EASE, delay: i * 0.08}}>
              <span className="fc__day">{d.label}</span>
              <span className="fc__peak" style={c ? {color: c.color} : undefined}>
                {peak == null ? '–' : Math.round(peak)}
              </span>
              <span className="fc__cat">
                {c ? c.name : 'No forecast'}
                {peakAt ? `, peak ${fmt.hour(peakAt.t)}` : ''}
              </span>
              <span className="fc__bars" aria-hidden="true">
                {d.hours.map((h, k) => (
                  <motion.span
                    key={h.t}
                    style={{blockSize: `${Math.max(4, (h.v / 160) * 100)}%`, background: category(h.v)?.color}}
                    initial={still ? false : {scaleY: 0}}
                    whileInView={{scaleY: 1}}
                    viewport={{once: true}}
                    transition={{duration: 0.6, ease: EASE, delay: 0.2 + i * 0.08 + k * 0.012}}
                  />
                ))}
              </span>
            </motion.li>
          );
        })}
      </ol>
      <Text type="supporting" color="secondary">
        Copernicus CAMS model via Open-Meteo, US AQI by hour. Bars run midnight to midnight.
      </Text>
    </Band>
  );
}
