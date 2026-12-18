import {useId, useMemo, useState, type KeyboardEvent, type PointerEvent} from 'react';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Switch} from '@astryxdesign/core/Switch';
import {category} from '../lib/aqi';
import {mi} from '../lib/trust';
import {useLive} from '../lib/useLive';
import {fetchModeledDaily, fetchSiteHistory, pickStation, type HistoryIndex} from '../lib/data';
import type {Live} from '../lib/useLive';
import type {LngLat} from '../lib/geo';

const W = 320;
const H = 132;
const PAD = {l: 26, r: 6, t: 8, b: 18};
const SOURCE = {aqs: 'EPA AQS', airnow: 'AirNow, preliminary'} as const;
const dayFmt = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});
const longFmt = new Intl.DateTimeFormat('en-US', {weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'});
const label = (d: string, f = dayFmt) => f.format(Date.parse(`${d}T00:00:00Z`));

/** The last `n` calendar days ending at `last`, oldest first, as YYYY-MM-DD. */
function windowDays(last: string, n: number): string[] {
  const end = Date.parse(`${last}T00:00:00Z`);
  return Array.from({length: n}, (_, i) => new Date(end - (n - 1 - i) * 86400e3).toISOString().slice(0, 10));
}

/**
 * Measured daily AQI for a monitor over 30 or 90 days. Missing days are gaps, never filled.
 * The model's daily peak can be laid over it as a dashed, labeled comparison.
 */
export function HistoryPanel({index, at, siteId}: {index: Live<HistoryIndex | null>; at: LngLat; siteId: string | null}) {
  const [range, setRange] = useState<30 | 90>(30);
  const [showModel, setShowModel] = useState(false);
  const station = pickStation(index.data, at, siteId);
  const hist = useLive((s) => (station ? fetchSiteHistory(station.id, s) : Promise.resolve(null)), 3 * 3600e3, [station?.id]);
  const model = useLive(
    (s) => (showModel && station && hist.data ? fetchModeledDaily([hist.data.lng, hist.data.lat], s) : Promise.resolve(null)),
    3 * 3600e3,
    [showModel, station?.id, !!hist.data],
  );
  const data = hist.data?.id === station?.id ? hist.data : null;
  const lastDay = index.data?.window[1] ?? null;
  const days = useMemo(() => (lastDay ? windowDays(lastDay, range) : []), [lastDay, range]);
  const byDay = useMemo(() => new Map((data?.days ?? []).map((r) => [r[0], r])), [data]);

  if (index.error && !index.data)
    return (
      <Section>
        <Text type="supporting" color="secondary">
          Daily history did not load: {index.error}.
        </Text>
        <HStack>
          <Button label="Try again" size="sm" onClick={index.refresh} />
        </HStack>
      </Section>
    );
  if (!index.data) return <Section>{<Text type="supporting" color="secondary">Loading daily history</Text>}</Section>;
  if (!station)
    return (
      <Section>
        <Text type="supporting" color="secondary">
          No monitor with daily records within {mi(25)}. History shows only measured days at a named monitor, so there is none to show here.
        </Text>
      </Section>
    );

  const inWin = days.map((d) => byDay.get(d) ?? null);
  const withData = inWin.filter(Boolean).length;
  const over100 = inWin.filter((r) => r && r[1] >= 101).length;
  const dom = new Map<string, number>();
  for (const r of inWin) if (r) dom.set(r[2], (dom.get(r[2]) ?? 0) + 1);
  const domTop = [...dom.entries()].sort((a, b) => b[1] - a[1])[0];
  const sources = new Set(inWin.filter(Boolean).map((r) => r![3]));

  return (
    <Section>
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <SegmentedControl label="History range" size="sm" value={String(range)} onChange={(v) => setRange(Number(v) as 30 | 90)}>
          <SegmentedControlItem value="30" label="30 days" />
          <SegmentedControlItem value="90" label="90 days" />
        </SegmentedControl>
        <Switch label="Model" description="Daily peak, dashed" value={showModel} onChange={setShowModel} labelPosition="start" size="sm" />
      </HStack>
      <Text type="supporting" color="secondary">
        {station.name}
        {siteId === station.id || station.km < 0.3 ? ', this monitor' : `, the nearest monitor with daily records, ${mi(station.km)} away`}.
      </Text>
      {hist.error && !data ? (
        <Text type="supporting" color="secondary">
          This monitor's history did not load: {hist.error}.
        </Text>
      ) : !data ? (
        <Text type="supporting" color="secondary">
          Loading {station.name}
        </Text>
      ) : (
        <>
          <dl className="hstats">
            <dt>Days with data</dt>
            <dd>
              {withData} of {range}
            </dd>
            <dt>Days at 101 or more</dt>
            <dd>{withData ? over100 : 'None measured'}</dd>
            <dt>Most often dominant</dt>
            <dd>{domTop ? `${domTop[0]}, ${domTop[1]} of ${withData} days` : 'Not reported'}</dd>
          </dl>
          <Chart days={days} rows={inWin} model={showModel ? model.data : null} />
          {showModel && model.error && (
            <Text type="supporting" color="secondary">
              The model did not answer: {model.error}
            </Text>
          )}
          <Text type="supporting" color="secondary">
            {withData
              ? `Measured daily AQI: the highest of that day's PM2.5 24-hour, ozone 8-hour and PM10 values at this monitor, from ${[...sources].map((x) => SOURCE[x]).join(' and ')}. `
              : `This monitor has no daily record in the last ${range} days${data.days.length ? `; its last was ${label(data.days.at(-1)![0], longFmt)}` : ''}. `}
            Days with no record are left as gaps, never filled in. AirNow posts a day about a day later;
            EPA AQS, the quality-assured record, runs weeks to months behind
            {index.data.aqs ? ' and replaces AirNow values where it has them' : ', and is not connected yet, so these are preliminary values'}.
            {showModel ? ' The dashed line is the CAMS model\u2019s daily peak (Open-Meteo), modeled on a 40 km grid, not measured.' : ''}
          </Text>
        </>
      )}
    </Section>
  );
}

function Section({children}: {children: React.ReactNode}) {
  return (
    <VStack gap={2}>
      <Heading level={3}>Past days, measured</Heading>
      {children}
    </VStack>
  );
}

type Row = [string, number, string, 'aqs' | 'airnow'] | null;

function Chart({days, rows, model}: {days: string[]; rows: Row[]; model: Map<string, number> | null}) {
  const id = useId();
  const [focus, setFocus] = useState<number | null>(null);
  const n = days.length;
  const vals = rows.map((r) => (r ? r[1] : null));
  const mvals = model ? days.map((d) => model.get(d) ?? null) : [];
  const top = Math.max(150, ...vals.map((v) => v ?? 0), ...mvals.map((v) => v ?? 0));
  const x = (i: number) => PAD.l + (i / Math.max(1, n - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  // split at gaps: a missing day breaks the line and the fill
  const runs: number[][] = [];
  vals.forEach((v, i) => {
    if (v == null) return;
    if (i > 0 && vals[i - 1] != null) runs[runs.length - 1].push(i);
    else runs.push([i]);
  });
  const line = (run: number[]) => run.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(vals[i]!).toFixed(1)}`).join('');
  const area = (run: number[]) => `${line(run)}L${x(run.at(-1)!).toFixed(1)},${y(0)}L${x(run[0]).toFixed(1)},${y(0)}Z`;
  const mline = mvals
    .map((v, i) => (v == null ? '' : `${i && mvals[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`))
    .join('');

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setFocus(Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1)))));
  };
  const key = (e: KeyboardEvent) => {
    const step = {ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7}[e.key];
    if (step) {
      e.preventDefault();
      setFocus((f) => Math.max(0, Math.min(n - 1, (f ?? n - 1) + step)));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setFocus(e.key === 'Home' ? 0 : n - 1);
    }
  };
  const f = focus == null ? null : {i: focus, day: days[focus], row: rows[focus], m: mvals[focus] ?? null};
  const readout = f
    ? `${label(f.day, longFmt)}: ${f.row ? `AQI ${f.row[1]}, ${category(f.row[1])?.name.toLowerCase()}, ${f.row[2]} dominant, ${SOURCE[f.row[3]]}` : 'no record'}${
        model ? `. Model peak ${f.m == null ? 'unavailable' : Math.round(f.m)}` : ''
      }`
    : 'Use the arrow keys or point at the chart to read a day';

  return (
    <figure className="hchart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        tabIndex={0}
        aria-label="Daily AQI, measured"
        aria-valuemin={0}
        aria-valuemax={n - 1}
        aria-valuenow={focus ?? n - 1}
        aria-valuetext={readout}
        aria-describedby={`${id}-cap`}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setFocus(null)}
        onKeyDown={key}
        onBlur={() => setFocus(null)}>
        {[50, 100, 150, 200, 300].filter((v) => v <= top).map((v) => (
          <g key={v} className={v === 100 ? 'hchart__ref hchart__ref--100' : 'hchart__ref'}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
            <text x={PAD.l - 4} y={y(v) + 3}>
              {v}
            </text>
          </g>
        ))}
        {runs.map((r, k) => (
          <path key={`a${k}`} className="hchart__area" d={area(r)} />
        ))}
        {model && <path className="hchart__model" d={mline} />}
        {runs.map((r, k) =>
          r.length > 1 ? <path key={`l${k}`} className="hchart__line" d={line(r)} /> : <circle key={`l${k}`} className="hchart__dot" cx={x(r[0])} cy={y(vals[r[0]]!)} r={1.8} />,
        )}
        {vals.map((v, i) => (v != null && v >= 101 ? <circle key={`o${i}`} cx={x(i)} cy={y(v)} r={2.4} fill={category(v)!.color} /> : null))}
        <text className="hchart__axis" x={PAD.l} y={H - 4}>
          {label(days[0])}
        </text>
        <text className="hchart__axis hchart__axis--end" x={W - PAD.r} y={H - 4}>
          {label(days[n - 1])}
        </text>
        {f && (
          <g className="hchart__cursor">
            <line x1={x(f.i)} x2={x(f.i)} y1={PAD.t} y2={y(0)} />
            {f.row && <circle cx={x(f.i)} cy={y(f.row[1])} r={3.2} />}
          </g>
        )}
      </svg>
      <figcaption id={`${id}-cap`}>
        <span className="hchart__readout" aria-hidden="true">
          {readout}
        </span>
        <span className="hchart__key" aria-hidden="true">
          <span className="hchart__swatch hchart__swatch--measured" /> Measured
          {model && (
            <>
              {' '}
              <span className="hchart__swatch hchart__swatch--model" /> Modeled
            </>
          )}
        </span>
      </figcaption>
    </figure>
  );
}
