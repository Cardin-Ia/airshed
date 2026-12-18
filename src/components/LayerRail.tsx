import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {VStack, HStack} from '@astryxdesign/core/Layout';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Selector} from '@astryxdesign/core/Selector';
import {Slider} from '@astryxdesign/core/Slider';
import {Switch} from '@astryxdesign/core/Switch';
import {Heading, Text} from '@astryxdesign/core/Text';
import {CATEGORIES, POLLUTANTS, type Pollutant} from '../lib/aqi';
import {CAUSES, type CauseId} from '../lib/causes';
import {fmt} from '../lib/useLive';
import type {Site} from '../lib/sources';
import type {LayerState} from '../map/MapView';
import {AIR_BANDS, BIVARIATE, CAUSE_BANDS} from '../map/bivariate';
import {AqiChip, AqiKey} from './bits';

export type SourceStatus = {name: string; updatedAt: number | null; error: string | null; isLoading: boolean; refresh: () => void};

export function CountySummary({
  worst,
  counts,
  hour,
  isLatest,
  onPickSite,
}: {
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
        Fresno County monitors, {hour == null ? 'loading' : isLatest ? `measured ${fmt.hour(hour)}` : `replay of ${fmt.dayHour(hour)}`}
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
        <figure className="mix-bar" aria-label={`${total} monitors in the county reporting`}>
          <span className="mix-bar__track">
            {counts.map((n, i) =>
              n ? <span key={i} style={{flexGrow: n, background: CATEGORIES[i].color}} title={`${n} ${CATEGORIES[i].name}`} /> : null,
            )}
          </span>
          <figcaption>
            <Text type="supporting" color="secondary">
              {total} county monitors reporting:{' '}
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
  bivCounts,
  sources,
}: {
  pollutant: Pollutant;
  setPollutant: (p: Pollutant) => void;
  layers: LayerState;
  setLayers: (fn: (l: LayerState) => LayerState) => void;
  bivCounts: Record<string, number>;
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
        <Switch label="Wildfires" description="10 acres or more, found in the last 45 days, not contained" value={layers.fires} onChange={(v) => set('fires', v)} labelPosition="start" labelSpacing="spread" width="100%" />
        <AqiKey />
      </VStack>

      <Divider />

      <VStack gap={3}>
        <Heading level={3}>Possible causes</Heading>
        <Selector
          label="Long-run burden by census tract"
          description="CalEnviroScreen percentiles, darker is worse"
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
          label="Overlap with live air"
          description="Where bad air today meets a heavy burden"
          value={layers.overlap}
          isDisabled={!layers.cause}
          disabledMessage="Pick a burden above first"
          onChange={(v) => set('overlap', v)}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
        {layers.overlap && cause && <BivariateKey causeLabel={cause.label} counts={bivCounts} />}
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

export function BivariateKey({causeLabel, counts}: {causeLabel: string; counts: Record<string, number>}) {
  return (
    <figure className="biv" aria-label={`Key: live air across, ${causeLabel} up`}>
      <span className="biv__y">{causeLabel}, higher</span>
      <span className="biv__grid">
        {[3, 2, 1].map((c) =>
          [1, 2, 3].map((a) => {
            const b = BIVARIATE.find((x) => x.air === a && x.cause === c)!;
            const n = counts[b.key] ?? 0;
            return (
              <span
                key={b.key}
                className="biv__cell"
                style={{background: b.color}}
                title={`${AIR_BANDS[a - 1]} air, ${CAUSE_BANDS[c - 1].toLowerCase()} for ${causeLabel.toLowerCase()}: ${n} tracts`}>
                {n || ''}
              </span>
            );
          }),
        )}
      </span>
      <span className="biv__x">Live air, worse</span>
      <figcaption>
        <Text type="supporting" color="secondary">
          Numbers are census tracts. The dark top-right corner is where both are high.
        </Text>
      </figcaption>
    </figure>
  );
}
