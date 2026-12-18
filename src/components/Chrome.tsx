import {useMemo, useRef, useState} from 'react';
import {Popover} from '@astryxdesign/core/Popover';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {Button} from '@astryxdesign/core/Button';
import {DropdownMenu, DropdownMenuRadioGroup, DropdownMenuRadioItem} from '@astryxdesign/core/DropdownMenu';
import {REGIONS} from '../lib/regions';
import {Heading, Text} from '@astryxdesign/core/Text';
import {HStack} from '@astryxdesign/core/Layout';
import {LocateFixed, Pause as PauseIcon, Play as PlayIcon} from 'lucide-react';
import type {Alert} from '../lib/sources';
import {findPlaces, placeHit, type Hit, type Outcome} from '../lib/places';
import {Typeahead} from '@astryxdesign/core/Typeahead';
import type {SearchableItem, SearchSource} from '@astryxdesign/core/Typeahead';
import {fmt} from '../lib/useLive';
import {DESIGNS, type DesignId} from '../themes';

type Item = SearchableItem<Hit>;
const toItem = (h: Hit): Item => ({id: h.id, label: h.name, auxiliaryData: h});
const KIND: Record<Hit['kind'], string> = {address: 'Address', poi: 'Place', street: 'Road', city: 'City or town', zip: 'ZIP code', county: 'County', region: 'Region'};

/**
 * Find a building, landmark, address, road, city, ZIP or coordinate pair anywhere in California.
 * Typing suggests; arrow keys and Enter, a tap, or Enter on free text all pick. Each outcome says
 * which it was: results, no match, outside California, or the search service being down.
 */
export function Search({bias, onPick, onLocate}: {bias: () => {lng: number; lat: number; near: string}; onPick: (h: Hit) => void; onLocate: () => void}) {
  const [value, setValue] = useState<Item | null>(null);
  const [status, setStatus] = useState<{type: 'warning' | 'error'; message: string} | undefined>();
  const [empty, setEmpty] = useState<string>('No places found in California');
  const query = useRef('');
  const lastPick = useRef(0);
  const biasRef = useRef(bias);
  biasRef.current = bias;

  const explain = (o: Outcome, q: string) => {
    if (o.state === 'results') {
      setStatus(
        o.degraded
          ? {type: 'warning', message: 'Landmark, road and building search is down right now. Showing towns, ZIP codes and exact addresses; coordinates also work.'}
          : undefined,
      );
      return;
    }
    const msg =
      o.state === 'nomatch'
        ? `No places in California match “${q}”.`
        : o.state === 'outside'
          ? `“${o.hits[0].name}” is outside California${o.hits[0].detail ? ` (${o.hits[0].detail})` : ''}. Airshed covers California.`
          : o.state === 'invalid'
            ? o.message
            : 'Place search is not answering right now. Coordinates still work, for example 36.7762, -119.7181.';
    setEmpty(msg);
    setStatus({type: o.state === 'unavailable' ? 'error' : 'warning', message: msg});
  };

  const source = useMemo<SearchSource<Item> & {ctrl: AbortController | null}>(
    () => ({
      ctrl: null,
      cancel() {
        this.ctrl?.abort();
      },
      async search(q: string) {
        this.ctrl?.abort();
        const ctrl = new AbortController();
        this.ctrl = ctrl;
        query.current = q;
        try {
          const o = await findPlaces(q, biasRef.current(), ctrl.signal);
          if (ctrl.signal.aborted || q !== query.current) return []; // a newer query owns the box
          explain(o, q);
          return o.state === 'results' ? o.hits.map(toItem) : [];
        } catch {
          return [];
        }
      },
      bootstrap: () => [],
    }),
    [],
  );

  const pick = async (item: Item | null) => {
    setValue(item);
    if (!item?.auxiliaryData) return;
    lastPick.current = Date.now();
    setStatus(undefined);
    // a suggestion is placed only when picked: one geocode per choice, not per keystroke
    const placed = await placeHit(item.auxiliaryData);
    if (placed.ok) onPick(placed.hit);
    else setStatus({type: 'error', message: placed.message});
  };

  // Enter on text with no highlighted suggestion: search now and take the best result
  const submit = async () => {
    const q = query.current.trim();
    if (q.length < 2) return;
    const o = await findPlaces(q, biasRef.current());
    explain(o, q);
    if (o.state === 'results') void pick(toItem(o.hits[0]));
  };

  return (
    <search className="search">
      <Typeahead<Item>
        label="Find a place in California"
        isLabelHidden
        placeholder="Place, address, road, ZIP or lat, lng"
        startIcon="search"
        searchSource={source}
        value={value}
        onChange={(item) => void pick(item)}
        onChangeQuery={(q) => {
          query.current = q;
          if (!q) setStatus(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          window.setTimeout(() => {
            if (Date.now() - lastPick.current > 400) void submit();
          }, 60);
        }}
        debounceMs={250}
        minQueryLength={2}
        maxMenuItems={6}
        emptySearchText={empty}
        status={status}
        statusVariant="detached"
        renderItem={(item) => (
          <span className="hit">
            <span className="hit__name">{item.label}</span>
            <span className="hit__detail">
              {KIND[item.auxiliaryData!.kind]}
              {item.auxiliaryData!.detail ? `, ${item.auxiliaryData!.detail}` : ''}
            </span>
          </span>
        )}
        width="100%"
      />
      <IconButton label="Use my location" tooltip="Use my location" variant="secondary" icon={<Icon icon={LocateFixed} size="sm" />} onClick={onLocate} />
    </search>
  );
}
/** Three designs, each button a small picture of what it switches to. */
export function DesignSwitch({value, onChange}: {value: DesignId; onChange: (d: DesignId, from: {x: number; y: number}) => void}) {
  return (
    <fieldset className="designs" role="radiogroup" aria-labelledby="theme-h">
      {DESIGNS.map((d) => (
        <button
          key={d.id}
          type="button"
          className="design"
          data-design={d.id}
          role="radio"
          aria-checked={value === d.id}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onChange(d.id, {x: r.left + r.width / 2, y: r.top + r.height / 2});
          }}>
          <span className="design__preview" aria-hidden="true">
            <span className="design__land" />
            <span className="design__blob" />
            <span className="design__line" />
          </span>
          <span className="design__name">{d.label}</span>
        </button>
      ))}
    </fieldset>
  );
}

/** Step through the last day of hourly readings, or play it. */
export function TimeBar({
  hours,
  index,
  setIndex,
  isPlaying,
  setPlaying,
}: {
  hours: number[];
  index: number;
  setIndex: (i: number | null) => void;
  isPlaying: boolean;
  setPlaying: (b: boolean) => void;
}) {
  if (hours.length < 2) return null;
  const last = hours.length - 1;
  const isLatest = index === last;
  return (
    <section className="timebar" aria-label="Time">
      <HStack gap={2} vAlign="center">
        <IconButton
          label={isPlaying ? 'Pause' : 'Play the last day'}
          tooltip={isPlaying ? 'Pause' : 'Play the last day'}
          variant="primary"
          size="md"
          icon={<Icon icon={isPlaying ? PauseIcon : PlayIcon} size="sm" />}
          onClick={() => {
            if (!isPlaying && isLatest) setIndex(0);
            setPlaying(!isPlaying);
          }}
        />
        <span className="timebar__now">
          <Text type="body" weight="medium" hasTabularNumbers>
            {isLatest ? `Latest, ${fmt.hour(hours[index])}` : `Replay, ${fmt.dayHour(hours[index])}`}
          </Text>
        </span>
        <span className="timebar__slider">
          <Scrubber
            hours={hours}
            index={index}
            onChange={(v) => {
              setPlaying(false);
              setIndex(v === last ? null : v);
            }}
          />
        </span>
        <Button label="Live" size="sm" variant={isLatest ? 'ghost' : 'secondary'} isDisabled={isLatest} onClick={() => setIndex(null)} />
      </HStack>
    </section>
  );
}

/** One control for the three designs: a menu on desktop, a sheet on phones. */
export function Appearance({value, onChange}: {value: DesignId; onChange: (d: DesignId, from: {x: number; y: number}) => void}) {
  const [isOpen, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = DESIGNS.find((d) => d.id === value)!;
  // however it closes (a choice, Done, Escape, a tap outside), focus goes back to the Theme button
  const close = () => {
    setOpen(false);
    window.setTimeout(() => trigger.current?.focus(), 0);
  };
  return (
    <Popover
      presentation="adaptive"
      placement="below"
      alignment="end"
      label="Theme"
      className="themesheet"
      isOpen={isOpen}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      content={
        <section className="appearance" aria-labelledby="theme-h">
          <h2 id="theme-h" className="appearance__h">
            Theme
          </h2>
          <DesignSwitch
            value={value}
            onChange={(d, from) => {
              close();
              onChange(d, from);
            }}
          />
          <button type="button" className="appearance__done" onClick={close}>
            Done
          </button>
        </section>
      }>
      <button
        ref={trigger}
        type="button"
        className="chipbtn chipbtn--theme"
        data-design={value}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`Theme: ${current.label}`}>
        <span className="chipbtn__swatch design__preview" aria-hidden="true">
          <span className="design__land" />
          <span className="design__blob" />
        </span>
        <span className="chipbtn__label" aria-hidden="true">
          Theme<span className="chipbtn__value">: {current.label}</span>
        </span>
      </button>
    </Popover>
  );
}

/** The active NWS alert as one compact chip; the full text, severity and times open from it. */
export function AlertChip({alerts, where}: {alerts: Alert[]; where: string}) {
  const [isOpen, setOpen] = useState(false);
  if (!alerts.length) return null;
  const a = alerts[0];
  const until = a.ends ? fmt.dayHour(Date.parse(a.ends)) : null;
  return (
    <Popover
      presentation="adaptive"
      placement="below"
      alignment="start"
      label={`Weather alerts for ${where}`}
      isOpen={isOpen}
      onOpenChange={setOpen}
      width={420}
      content={
        <section className="alertfull">
          {alerts.map((x) => (
            <article key={x.id}>
              <Heading level={2}>{x.event}</Heading>
              <Text type="supporting" color="secondary" display="block">
                Severity: {x.severity}. Urgency: {x.urgency}.
                {x.effective ? ` From ${fmt.dayHour(Date.parse(x.effective))}` : ''}
                {x.ends ? ` until ${fmt.dayHour(Date.parse(x.ends))}.` : '.'} {x.sender}.
              </Text>
              <Text display="block">{x.headline}</Text>
              {x.description && <p className="alertfull__text">{x.description}</p>}
              {x.instruction && <p className="alertfull__text">{x.instruction}</p>}
            </article>
          ))}
        </section>
      }>
      <button type="button" className="chipbtn chipbtn--alert" aria-haspopup="dialog" aria-expanded={isOpen}>
        <span className="chipbtn__dot" aria-hidden="true" />
        <span className="chipbtn__label">
          {a.event}
          {until ? <span className="chipbtn__until">, until {until}</span> : null}
          {alerts.length > 1 ? ` +${alerts.length - 1}` : ''}
        </span>
      </button>
    </Popover>
  );
}

/** Jump to a region. Each row says how much the map can show there: detailed layers or monitors only. */
export function RegionMenu({value, onChange}: {value: string; onChange: (id: string) => void}) {
  const current = REGIONS.find((r) => r.id === value);
  return (
    <DropdownMenu
      menuWidth={300}
      alignment="start"
      renderTrigger={(props) => (
        <button type="button" {...props} className="chipbtn chipbtn--region" aria-label={`Region: ${current?.short ?? 'California'}. Change region`}>
          {current?.short ?? 'California'}
        </button>
      )}>
      <DropdownMenuRadioGroup value={value} onChange={onChange} label="Region">
        <DropdownMenuRadioItem value="ca" label="All of California" description="Current readings from every monitor" />
        {REGIONS.map((r) => (
          <DropdownMenuRadioItem
            key={r.id}
            value={r.id}
            label={r.name}
            description={r.detail === 'full' ? 'Detailed: history, estimate surface, wind, neighborhoods' : r.detail === 'pilot' ? 'Detailed pilot: history, estimate surface, wind, neighborhoods' : 'Live monitors only'}
          />
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenu>
  );
}

/**
 * The hour scrubber: one tick per observed hour, a floating timestamp while scrubbing, and Live at
 * the end. The selected hour changes the moment the pointer or a key moves; only the thumb's drawing
 * eases (a 90 ms transform), so it can never lag or land on another hour than the one shown.
 */
function Scrubber({hours, index, onChange}: {hours: number[]; index: number; onChange: (i: number) => void}) {
  const track = useRef<HTMLSpanElement>(null);
  const [isScrubbing, setScrubbing] = useState(false);
  const hideTimer = useRef(0);
  const last = hours.length - 1;
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(last, Math.round(((clientX - r.left) / r.width) * last)));
  };
  const flash = () => {
    setScrubbing(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setScrubbing(false), 1200);
  };
  const key = (e: React.KeyboardEvent) => {
    const step = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -6, PageUp: 6}[e.key];
    const next = step != null ? index + step : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (next == null) return;
    e.preventDefault();
    onChange(Math.max(0, Math.min(last, next)));
    flash();
  };
  const p = last ? index / last : 1;
  const label = index === last ? `Live, ${fmt.hour(hours[last])}` : fmt.dayHour(hours[index]);
  return (
    <span
      ref={track}
      className="scrub"
      role="slider"
      tabIndex={0}
      aria-label="Hour shown on the map"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={index}
      aria-valuetext={index === last ? `Live, latest hour ${fmt.hour(hours[last])}` : `Replay, ${fmt.dayHour(hours[index])}`}
      data-scrubbing={isScrubbing || undefined}
      style={{'--p': p} as React.CSSProperties}
      onKeyDown={key}
      onBlur={() => setScrubbing(false)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        window.clearTimeout(hideTimer.current);
        setScrubbing(true);
        onChange(at(e.clientX));
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onChange(at(e.clientX));
      }}
      onPointerUp={() => setScrubbing(false)}
      onPointerCancel={() => setScrubbing(false)}>
      <span className="scrub__ticks" aria-hidden="true">
        {hours.map((t, i) => {
          const h = fmt.hour(t);
          const major = h === '12 AM' || h === '12 PM';
          // ticks near the thumb stand taller, so the eye finds the hour under the finger
          const near = Math.max(0, 1 - Math.abs(i - index) / 3);
          return (
            <span
              key={t}
              className="scrub__tick"
              data-major={major || undefined}
              data-live={i === last || undefined}
              data-past={i <= index || undefined}
              style={{'--near': near} as React.CSSProperties}>
              {i === last ? (
                <span className="scrub__mark scrub__mark--live">Live</span>
              ) : (
                major && <span className="scrub__mark">{h === '12 AM' ? fmt.day(t) : 'Noon'}</span>
              )}
            </span>
          );
        })}
      </span>
      <span className="scrub__pos" aria-hidden="true">
        <span className="scrub__thumb" />
        <span className="scrub__stamp">{label}</span>
      </span>
    </span>
  );
}
