import {useEffect, useRef, useState, type ReactNode} from 'react';
import {AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll} from 'motion/react';
import {Button} from '@astryxdesign/core/Button';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {category, CATEGORIES} from '../lib/aqi';
import {fmt, type Live} from '../lib/useLive';
import type {Monitors, PointData, Site} from '../lib/sources';
import {AIR_CUT, BURDEN_CUT, CAUSES, type CauseId, type TractProps} from '../lib/causes';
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
                <span className="board__v" style={c ? ({'--cat': c.color} as React.CSSProperties) : undefined}>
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
export function ValleyBand({
  fresno,
  measured,
  note,
  hour,
}: {
  fresno: Live<PointData>;
  measured: number | null;
  note: string;
  hour: number | null;
}) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  // phones and reduced motion read the same four beats as a plain list beside a still figure
  const [isNarrow, setNarrow] = useState(() => window.matchMedia('(max-width: 48rem)').matches);
  useEffect(() => {
    const m = window.matchMedia('(max-width: 48rem)');
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  const still = reduced || isNarrow;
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

  const cat = category(measured);
  const intro = (
    <p className="story__now">
      {measured == null ? (
        'Waiting for Fresno’s monitors'
      ) : (
        <>
          Fresno now: <strong>{Math.round(measured)}</strong>, {cat?.name.toLowerCase()}. {note}
          {hour ? `, observed ${fmt.hour(hour)}` : ''}.
        </>
      )}
    </p>
  );
  const caption = (
    <figcaption>
      <Text type="supporting" color="secondary">
        Live mixing height over Fresno, Open-Meteo model. Simplified profile at Fresno's latitude, heights stretched near the ground so a low lid
        shows. The haze is the color of the air measured in Fresno now.
      </Text>
    </figcaption>
  );
  const start = Math.max(0, i - 6);
  const H24 = H ? {time: H.time.slice(start, start + 54), mix: H.boundary_layer_height.slice(start, start + 54)} : null;

  const after =
    H24 && H24.time.length > 1 ? (
      <figure className="story__after">
        <Heading level={3}>Mixing height, the next two days</Heading>
        <MixChart time={H24.time} mix={H24.mix} now={now} />
      </figure>
    ) : null;

  if (still)
    return (
      <>
        <section id="valley" className="story story--still" aria-labelledby="valley-h">
          <VStack gap={4}>
            <h2 id="valley-h" className="story__kicker">
              Fresno context: why the valley holds its air
            </h2>
            {intro}
          </VStack>
          <figure className="story__fig">
            <LidFigure mixM={nowMix} aqi={measured} warmerAloft={warmer} />
            {caption}
          </figure>
          <ol className="story__list">
            {beats.map((b) => (
              <li key={b.t}>
                <p className="story__t">{b.t}</p>
                <Text type="large" color="secondary" textWrap="pretty">
                  {b.b}
                </Text>
              </li>
            ))}
          </ol>
        </section>
        {after}
      </>
    );

  return (
    <>
    <section id="valley" className="story" ref={ref} aria-labelledby="valley-h">
      <section className="story__pin">
        <VStack gap={4} maxWidth="34rem">
          <h2 id="valley-h" className="story__kicker">
            Fresno context: why the valley holds its air
          </h2>
          {intro}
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
          <LidFigure mixM={mixShown} aqi={measured} warmerAloft={beat === 1 ? warmer : null} isScrubbed depth={p} />
          {caption}
        </figure>
      </section>
    </section>
      {after}
    </>
  );
}

export type TractRow = {tract: TractProps; at: LngLat; town: string; air: number | null};

const ordinal = (n: number) => {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? 'th' : ({1: 'st', 2: 'nd', 3: 'rd'} as Record<number, string>)[n % 10] ?? 'th'}`;
};
const pctText = (v: number | null) => (v == null ? 'No data' : `${ordinal(Math.round(v))} percentile`);

/**
 * Today's estimate and the long-term burden, side by side, filtered to tracts where both are high.
 * Two timescales: the estimate is hours old, the burden summarizes several past years. Neither is
 * offered as the cause of the other.
 */
export function OverlapBand({
  cause,
  setCause,
  rows,
  hour,
  onShow,
  emptyNote,
  areaName,
}: {
  cause: CauseId;
  setCause: (c: CauseId) => void;
  rows: TractRow[];
  hour: number | null;
  onShow: (r: TractRow) => void;
  emptyNote: string | null;
  areaName: string | null;
}) {
  const cz = CAUSES.find((c) => c.id === cause)!;
  const still = useReducedMotion();
  const withAir = rows.filter((r) => r.air != null);
  const highAir = withAir.filter((r) => r.air! >= AIR_CUT);
  const missing = rows.filter((r) => r.tract[cause] == null);
  const highBurden = rows.filter((r) => (r.tract[cause] ?? -1) >= BURDEN_CUT);
  const both = highAir
    .filter((r) => (r.tract[cause] ?? -1) >= BURDEN_CUT)
    .sort((p, q) => String(p.town).localeCompare(String(q.town)) || p.tract.tract - q.tract.tract);
  return (
    <Band
      id="overlap"
      title="Today's air next to a long-term burden"
      lead={
        <>
          Census tracts where today's estimated AQI is {AIR_CUT} or more and the long-term burden ({cz.label.toLowerCase()}) is at or above
          California's {BURDEN_CUT}th percentile. Two different clocks: the estimate is {hour ? `for ${fmt.hour(hour)}` : 'from the latest hour'}, the burden
          summarizes several past years. Sitting together does not show that one causes the other.
        </>
      }>
      <HStack gap={1} wrap="wrap" as="nav" aria-label="Long-term burden to compare">
        {CAUSES.map((c) => (
          <Button key={c.id} label={c.label} size="sm" variant={c.id === cause ? 'primary' : 'secondary'} onClick={() => setCause(c.id)} />
        ))}
      </HStack>
      {emptyNote ? (
        <Text type="supporting" color="secondary" display="block">
          {emptyNote}
        </Text>
      ) : (
        <Text type="supporting" color="secondary" display="block">
          {rows.length} tracts in view{areaName ? ` in ${areaName}` : ''}: {highAir.length} with an estimate of {AIR_CUT}+, {highBurden.length} at the{' '}
          {BURDEN_CUT}th percentile or above, {both.length} with both. {withAir.length < rows.length ? `${rows.length - withAir.length} have no estimate (too far from a fresh monitor). ` : ''}
          {missing.length ? `${missing.length} have no CalEnviroScreen value for this indicator and are left out.` : ''}
        </Text>
      )}
      {!emptyNote && both.length === 0 && (
        <Text type="body" display="block">
          No tract in view meets both right now.
        </Text>
      )}
      {both.length > 0 && (
        <ol className="cmp" aria-label="Tracts meeting both conditions">
          <li className="cmp__head" aria-hidden="true">
            <span>Tract</span>
            <span>Today, estimated</span>
            <span>Long-term, {cz.label.toLowerCase()}</span>
            <span />
          </li>
          {both.slice(0, 40).map((r, i) => (
            <motion.li
              key={`${cause}-${r.tract.tract}`}
              initial={still ? false : {opacity: 0, y: 8}}
              animate={{opacity: 1, y: 0}}
              transition={{delay: Math.min(i, 10) * 0.03, duration: 0.35, ease: EASE}}>
              <span className="cmp__name">
                <Text type="body" weight="medium" display="block">
                  {r.town}
                </Text>
                <Text type="supporting" color="secondary" display="block">
                  Tract {String(r.tract.tract).slice(-6)}, {r.tract.pop == null ? 'population unknown' : `${r.tract.pop.toLocaleString()} people`}
                </Text>
              </span>
              <span className="cmp__today">
                <AqiChip value={r.air} size="sm" />
              </span>
              <span className="cmp__long">{pctText(r.tract[cause])}</span>
              <Button label="Show on map" size="sm" variant="ghost" onClick={() => onShow(r)} />
            </motion.li>
          ))}
        </ol>
      )}
      {both.length > 40 && (
        <Text type="supporting" color="secondary">
          Showing 40 of {both.length}. Zoom in on the map to narrow the view.
        </Text>
      )}
      <Text type="supporting" color="secondary">
        Long-term burden: CalEnviroScreen 5.0, California OEHHA, July 2026, percentiles among all California census tracts. Today's value is an
        estimate from nearby monitors at the tract's centre, not a measurement in the tract.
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
              <span className="fc__peak" style={c ? ({'--cat': c.color} as React.CSSProperties) : undefined}>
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
