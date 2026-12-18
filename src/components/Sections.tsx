import {type ReactNode} from 'react';
import {motion} from 'motion/react';
import {Button} from '@astryxdesign/core/Button';
import {Table, pixel, proportional} from '@astryxdesign/core/Table';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {category, CATEGORIES} from '../lib/aqi';
import {fmt, type Live} from '../lib/useLive';
import type {Monitors, PointData, Site} from '../lib/sources';
import {CAUSES, type CauseId, type TractProps} from '../lib/causes';
import type {LngLat} from '../lib/geo';
import {AqiChip} from './bits';
import {LidFigure, MixChart, Sparkline} from './charts';
import type {SourceStatus} from './LayerRail';

/** A section that rises in once when it scrolls into view (none when motion is reduced). */
function Band({id, title, lead, children}: {id: string; title: string; lead: ReactNode; children: ReactNode}) {
  return (
    <motion.section
      id={id}
      className="band"
      aria-labelledby={`${id}-h`}
      initial={{opacity: 0, y: 24}}
      whileInView={{opacity: 1, y: 0}}
      viewport={{once: true, margin: '-10% 0px'}}
      transition={{duration: 0.6, ease: [0.22, 1, 0.36, 1]}}>
      <VStack gap={5}>
        <VStack gap={2} maxWidth="44rem">
          <Heading level={2} id={`${id}-h`} textWrap="balance">
            {title}
          </Heading>
          <Text type="large" color="secondary" textWrap="pretty">
            {lead}
          </Text>
        </VStack>
        {children}
      </VStack>
    </motion.section>
  );
}

type Row = {id: string; site: Site; now: number | null; peak: number | null; series: (number | null)[]; pm25: number | null; ozone: number | null};

export function MonitorsBand({monitors, inCounty, onPick}: {monitors: Monitors | null; inCounty: (s: Site) => boolean; onPick: (s: Site) => void}) {
  const rows: Row[] = (monitors?.sites ?? [])
    .filter(inCounty)
    .map((site) => {
      const series = monitors!.hours.map((h) => site.readings.get(h)?.aqi ?? null);
      const lastT = [...monitors!.hours].reverse().find((h) => site.readings.get(h)?.aqi != null);
      const last = lastT ? site.readings.get(lastT) : undefined;
      const known = series.filter((v): v is number => v != null);
      return {
        id: site.id,
        site,
        now: last?.aqi ?? null,
        peak: known.length ? Math.max(...known) : null,
        series,
        pm25: last?.pm25 ?? null,
        ozone: last?.ozone ?? null,
      };
    })
    .sort((a, b) => (b.now ?? -1) - (a.now ?? -1));
  const worst = rows[0];
  return (
    <Band
      id="monitors"
      title="Every monitor in the county, the last 26 hours"
      lead={
        worst?.now != null ? (
          <>
            {worst.site.name} reads {Math.round(worst.now)} now, {category(worst.now)?.name.toLowerCase()}. Pick a row to see
            it on the map.
          </>
        ) : (
          'Readings arrive hourly from the air district, the state and federal agencies.'
        )
      }>
      <section className="scroll" aria-label="Monitor readings, scroll sideways on small screens">
      <Table<Row>
        data={rows}
        idKey="id"
        density="balanced"
        hasHover
        columns={[
          {key: 'now', header: 'Now', width: pixel(72), renderCell: (r) => <AqiChip value={r.now} />},
          {
            key: 'site',
            header: 'Monitor',
            width: proportional(1, {minWidth: 180}),
            renderCell: (r) => (
              <button type="button" className="rowlink" onClick={() => onPick(r.site)}>
                <Text type="body" weight="medium" display="block">
                  {r.site.name}
                </Text>
                <Text type="supporting" color="secondary" display="block">
                  {r.site.agency}
                </Text>
              </button>
            ),
          },
          {
            key: 'series',
            header: 'Last 26 hours',
            width: pixel(150),
            renderCell: (r) => <Sparkline values={r.series} label={`${r.site.name}, AQI over the last 26 hours, peak ${r.peak ?? 'unknown'}`} />,
          },
          {key: 'peak', header: 'Peak', width: pixel(72), align: 'end', renderCell: (r) => <Text hasTabularNumbers>{r.peak == null ? '–' : Math.round(r.peak)}</Text>},
          {key: 'pm25', header: 'PM2.5 µg/m³', width: pixel(110), align: 'end', renderCell: (r) => <Text hasTabularNumbers>{r.pm25 ?? '–'}</Text>},
          {key: 'ozone', header: 'Ozone ppb', width: pixel(100), align: 'end', renderCell: (r) => <Text hasTabularNumbers>{r.ozone ?? '–'}</Text>},
        ]}
      />
      </section>
    </Band>
  );
}

export function ValleyBand({fresno, measured}: {fresno: Live<PointData>; measured: number | null}) {
  const d = fresno.data;
  const now = Date.now();
  const i = d ? d.weather.hourly.time.findIndex((t) => t > now) - 1 : -1;
  const mix = d && i >= 0 ? d.weather.hourly.boundary_layer_height[i] : null;
  const warmer = d && i >= 0 ? d.weather.hourly.temperature_850hPa[i] - d.weather.hourly.temperature_2m[i] : null;
  const aqi = measured ?? d?.air.current.us_aqi ?? null;
  const from = Math.max(0, i - 6);
  const time = d ? d.weather.hourly.time.slice(from, from + 54) : [];
  const mixSeries = d ? d.weather.hourly.boundary_layer_height.slice(from, from + 54) : [];
  const ft = mix != null && Number.isFinite(mix) ? Math.round((mix * 3.281) / 10) * 10 : null;
  return (
    <Band
      id="valley"
      title="Why the valley holds its air"
      lead={
        <>
          Mountains wall the valley on three sides. On calm winter nights a layer of warmer air settles on top like a lid, and
          smoke, exhaust and dust stay at breathing height until wind or rain breaks it.
          {ft != null && <> Over Fresno the lid sits about {ft.toLocaleString()} feet up right now.</>}
        </>
      }>
      <figure className="valley">
        <LidFigure mixM={mix} aqi={aqi} warmerAloft={warmer} />
        <figcaption>
          <Text type="supporting" color="secondary">
            Simplified profile across the county at Fresno's latitude. Heights are stretched near the ground so a low lid shows. The haze takes the color of the air
            measured in Fresno right now.
          </Text>
        </figcaption>
      </figure>
      {time.length > 1 && (
        <figure className="valley">
          <Heading level={3}>Mixing height, the next two days</Heading>
          <MixChart time={time} mix={mixSeries} now={now} />
          <figcaption>
            <Text type="supporting" color="secondary">
              How high the air near the ground can stir, from the Open-Meteo weather model. It climbs each afternoon and
              collapses after dark, which is why mornings are often the worst.
            </Text>
          </figcaption>
        </figure>
      )}
    </Band>
  );
}

export type Hotspot = {tract: TractProps; at: LngLat; town: string; air: number | null};

export function OverlapBand({
  cause,
  setCause,
  hotspots,
  onShow,
}: {
  cause: CauseId;
  setCause: (c: CauseId) => void;
  hotspots: Hotspot[];
  onShow: (h: Hotspot) => void;
}) {
  const cz = CAUSES.find((c) => c.id === cause)!;
  return (
    <Band
      id="overlap"
      title="Where today's air meets a long-run burden"
      lead={
        <>
          The tracts below combine the live estimate with how heavily each neighborhood carries {cz.label.toLowerCase()}, compared
          with the rest of California. These places get bad air on top of an old load.
        </>
      }>
      <HStack gap={1} wrap="wrap" as="nav" aria-label="Burden to compare">
        {CAUSES.filter((c) => c.kind !== 'health').map((c) => (
          <Button key={c.id} label={c.label} size="sm" variant={c.id === cause ? 'primary' : 'secondary'} onClick={() => setCause(c.id)} />
        ))}
      </HStack>
      <ol className="hot">
        {hotspots.map((h, i) => (
          <motion.li
            key={h.tract.tract}
            layout
            initial={{opacity: 0, x: -8}}
            animate={{opacity: 1, x: 0}}
            transition={{delay: i * 0.04, duration: 0.3}}>
            <AqiChip value={h.air} />
            <span className="hot__name">
              <Text type="body" weight="medium" display="block">
                {h.town}
              </Text>
              <Text type="supporting" color="secondary" display="block">
                Tract {String(h.tract.tract).slice(-6)}, {h.tract.ACS2019TotalPop.toLocaleString()} people, asthma ER visits{' '}
                {h.tract.asthmaP == null ? 'unknown' : `${Math.round(h.tract.asthmaP)}th percentile`}
              </Text>
            </span>
            <span className="hot__bar" aria-label={`${cz.label}: ${Math.round(h.tract[cause] ?? 0)}th percentile`}>
              <span style={{inlineSize: `${h.tract[cause] ?? 0}%`}} />
            </span>
            <Text hasTabularNumbers weight="medium">
              {Math.round(h.tract[cause] ?? 0)}
            </Text>
            <Button label="Show" size="sm" variant="ghost" onClick={() => onShow(h)} />
          </motion.li>
        ))}
      </ol>
      <Text type="supporting" color="secondary">
        Ranked by live estimate multiplied by the percentile. Percentiles come from CalEnviroScreen 4.0 (2021).
      </Text>
    </Band>
  );
}

export function SourcesBand({sources}: {sources: (SourceStatus & {what: string; href: string; every: string})[]}) {
  return (
    <Band
      id="sources"
      title="Where every number comes from"
      lead="Your browser pulls each source directly, on its own schedule. Nothing here is typed in by hand.">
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
              {s.every}.{' '}
              {s.error ? `Last try failed: ${s.error}` : s.updatedAt ? `Updated ${fmt.clock(s.updatedAt)}.` : 'Loading.'}
            </Text>
          </li>
        ))}
      </ul>
      <VStack gap={1} maxWidth="44rem">
        <Text type="supporting" color="secondary">
          The estimate between monitors is inverse-distance weighting: closer monitors count more. It fills gaps, it does not
          measure them. Low-cost sensors such as PurpleAir would add street-level detail but need a key, so they are not
          included. Colors follow the EPA scale: {CATEGORIES.map((c) => c.name.toLowerCase()).join(', ')}.
        </Text>
      </VStack>
    </Band>
  );
}
