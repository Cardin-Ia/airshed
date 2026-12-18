import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Selector} from '@astryxdesign/core/Selector';
import {Slider} from '@astryxdesign/core/Slider';
import {Switch} from '@astryxdesign/core/Switch';
import {Heading, Text} from '@astryxdesign/core/Text';
import {CATEGORIES, POLLUTANTS, type Pollutant} from '../lib/aqi';
import {AIR_CUT, BURDEN_CUT, CAUSES, type CauseId} from '../lib/causes';
import {fmt} from '../lib/useLive';
import type {Site} from '../lib/sources';
import type {LayerState} from '../map/MapView';
import {smokeWindow, type Smoke} from '../lib/data';
import type {Live} from '../lib/useLive';
import {AqiChip, AqiKey} from './bits';

export type SourceStatus = {name: string; updatedAt: number | null; error: string | null; isLoading: boolean; refresh: () => void};

export function CountySummary({
  worst,
  counts,
  hour,
  isLatest,
  onPickSite,
  label,
}: {
  label: string;
  worst: {site: Site; value: number} | null;
  counts: number[];
  hour: number | null;
  isLatest: boolean;
  onPickSite: (s: Site) => void;
}) {
  const total = counts.reduce((a, b) => a + b, 0);
  return (
    <VStack gap={2}>
      <Text type="supporting" color="secondary">
        {label} monitors, {hour == null ? 'loading' : isLatest ? `measured ${fmt.hour(hour)}` : `replay of ${fmt.dayHour(hour)}`}
      </Text>
      {worst ? (
        <button type="button" className="worst" onClick={() => onPickSite(worst.site)}>
          <AqiChip value={worst.value} />
          <span>
            <Text type="body" weight="medium" display="block">
              Highest measured: {worst.site.name}
            </Text>
            <Text type="supporting" color="secondary" display="block">
              {CATEGORIES.find((c) => worst.value <= c.max)?.name}
            </Text>
          </span>
        </button>
      ) : (
        <Text type="supporting" color="secondary">
          Waiting for the monitors
        </Text>
      )}
      {total > 0 && (
        <figure className="mix-bar" aria-label={`${total} monitors reporting`}>
          <span className="mix-bar__track">
            {counts.map((n, i) =>
              n ? <span key={i} style={{flexGrow: n, background: CATEGORIES[i].color}} title={`${n} ${CATEGORIES[i].name}`} /> : null,
            )}
          </span>
          <figcaption>
            <Text type="supporting" color="secondary">
              {total} monitors reporting:{' '}
              {counts
                .map((n, i) => (n ? `${n} ${CATEGORIES[i].short.toLowerCase()}` : null))
                .filter(Boolean)
                .join(', ')}
            </Text>
          </figcaption>
        </figure>
      )}
    </VStack>
  );
}

export function LayerRail({
  pollutant,
  setPollutant,
  layers,
  setLayers,
  bothCount,
  smoke,
  sources,
}: {
  pollutant: Pollutant;
  setPollutant: (p: Pollutant) => void;
  layers: LayerState;
  setLayers: (fn: (l: LayerState) => LayerState) => void;
  bothCount: number | null;
  smoke: Live<Smoke | null>;
  sources: SourceStatus[];
}) {
  const set = <K extends keyof LayerState>(k: K, v: LayerState[K]) => setLayers((l) => ({...l, [k]: v}));
  const cause = CAUSES.find((c) => c.id === layers.cause);
  return (
    <VStack gap={4}>
      <SegmentedControl label="Pollutant" size="sm" layout="fill" value={pollutant} onChange={(v) => setPollutant(v as Pollutant)}>
        {POLLUTANTS.map((p) => (
          <SegmentedControlItem key={p.id} value={p.id} label={p.label} />
        ))}
      </SegmentedControl>

      <VStack gap={3}>
        <Heading level={3}>Live air</Heading>
        <VStack gap={1.5}>
          <Switch
            label="Estimate between monitors"
            description="Estimated from fresh monitor readings by distance; blank more than 16 mi from any"
            value={layers.surface}
            onChange={(v) => set('surface', v)}
            labelPosition="start"
            labelSpacing="spread"
            width="100%"
          />
          {layers.surface && (
            <Slider
              label="Estimate opacity"
              isLabelHidden
              value={Math.round(layers.surfaceOpacity * 100)}
              onChange={(v: number) => set('surfaceOpacity', v / 100)}
              formatValue={(v) => `${v}%`}
              min={10}
              max={90}
            />
          )}
        </VStack>
        <Switch
          label="AirNow official contours"
          description="EPA's own map of the latest hour"
          value={layers.contours}
          onChange={(v) => set('contours', v)}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
        <Switch label="Monitors" value={layers.monitors} onChange={(v) => set('monitors', v)} labelPosition="start" labelSpacing="spread" width="100%" />
        <Switch
          label="Wind"
          description="Moving with the current wind field"
          value={layers.wind}
          onChange={(v) => set('wind', v)}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
        <AqiKey />
      </VStack>

      <Divider />

      <VStack gap={3}>
        <Heading level={3}>Smoke and fire</Heading>
        <Switch
          label="Satellite smoke plumes"
          description="Traced by NOAA analysts on GOES satellite images"
          value={layers.smoke}
          onChange={(v) => set('smoke', v)}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
        {layers.smoke && <SmokeKey smoke={smoke} />}
        <Switch
          label="Wildfire incidents"
          description="Reported fires, 10 acres or more, found in the last 45 days, not contained"
          value={layers.fires}
          onChange={(v) => set('fires', v)}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
      </VStack>

      <Divider />

      <VStack gap={3}>
        <Heading level={3}>Long-term pollution burden</Heading>
        <Selector
          label="Indicator by census tract"
          description="CalEnviroScreen 5.0 percentiles, darker is a heavier burden. Several past years, not today"
          value={layers.cause}
          hasClear
          placeholder="None"
          onChange={(v) => setLayers((l) => ({...l, cause: v as CauseId | null, overlap: v ? l.overlap : false}))}
          options={CAUSES.map((c) => ({value: c.id, label: c.label, description: c.note}))}
          width="100%"
        />
        {layers.cause && !layers.overlap && (
          <Slider
            label="Burden opacity"
            isLabelHidden
            value={Math.round(layers.causeOpacity * 100)}
            onChange={(v: number) => set('causeOpacity', v / 100)}
            formatValue={(v) => `${v}%`}
            min={20}
            max={95}
          />
        )}
        <Switch
          label="Only where both are high"
          description={`Today's estimate ${AIR_CUT}+ and this burden at the ${BURDEN_CUT}th percentile or above`}
          value={layers.overlap}
          isDisabled={!layers.cause}
          disabledMessage="Pick an indicator above first"
          onChange={(v) => set('overlap', v)}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
        {layers.overlap && cause && (
          <Text type="supporting" color="secondary">
            {bothCount == null
              ? 'Zoom into Fresno or Los Angeles to load census tracts.'
              : `${bothCount} tracts in view meet both. `}
            Two timescales side by side: an hours-old estimate and a multi-year burden. Overlap is not evidence that the burden causes today's air.
          </Text>
        )}
      </VStack>

      <Divider />

      <VStack gap={2}>
        <Heading level={3}>Last checked</Heading>
        <ul className="fresh">
          {sources.map((s) => (
            <li key={s.name} data-state={s.error ? 'error' : s.isLoading ? 'loading' : 'ok'}>
              <span>{s.name}</span>
              <span>{s.error ? 'Failed, retrying' : s.updatedAt ? fmt.ago(s.updatedAt) : 'Loading'}</span>
            </li>
          ))}
        </ul>
        <HStack>
          <Button label="Refresh all now" size="sm" onClick={() => sources.forEach((s) => s.refresh())} />
        </HStack>
      </VStack>
    </VStack>
  );
}

const SMOKE_DENSITY = [
  {name: 'Light', alpha: 0.2},
  {name: 'Medium', alpha: 0.34},
  {name: 'Heavy', alpha: 0.5},
];
const obsFmt = new Intl.DateTimeFormat('en-US', {weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles'});

/** Legend, source and observation time for the smoke layer, and an honest message when the feed is down. */
function SmokeKey({smoke}: {smoke: Live<Smoke | null>}) {
  const s = smoke.data;
  const win = smokeWindow(s);
  if (smoke.error && !s)
    return (
      <Text type="supporting" color="secondary" display="block">
        Smoke plumes unavailable right now ({smoke.error}). That is not the same as no smoke.
      </Text>
    );
  if (!s)
    return (
      <Text type="supporting" color="secondary" display="block">
        Loading smoke plumes
      </Text>
    );
  return (
    <figure className="smokekey">
      <span className="smokekey__row" aria-hidden="true">
        {SMOKE_DENSITY.map((d) => (
          <span key={d.name}>
            <span className="smokekey__swatch" style={{opacity: d.alpha * 1.8}} /> {d.name}
          </span>
        ))}
      </span>
      <figcaption>
        <Text type="supporting" color="secondary" display="block">
          {s.features.length
            ? `${s.features.length} plumes near California${win ? `, observed ${obsFmt.format(win.from)} to ${obsFmt.format(win.to)}` : ''}.`
            : 'No plumes traced near California in the latest analysis.'}{' '}
          NOAA Hazard Mapping System, analysis of {s.day}{s.checked ? `, checked ${fmt.ago(Date.parse(s.checked))}` : ''}. Overhead smoke is not a ground-level
          reading, and smoke under cloud is not traced. Density is the analysts' estimate of plume thickness.
        </Text>
      </figcaption>
    </figure>
  );
}
