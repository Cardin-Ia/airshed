import {useEffect, useRef, useState} from 'react';
import {Popover} from '@astryxdesign/core/Popover';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {Button} from '@astryxdesign/core/Button';
import {Slider} from '@astryxdesign/core/Slider';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Heading, Text} from '@astryxdesign/core/Text';
import {HStack} from '@astryxdesign/core/Layout';
import {Pause as PauseIcon, Play as PlayIcon} from 'lucide-react';
import {searchPlaces, type Alert, type Place} from '../lib/sources';
import {fmt} from '../lib/useLive';
import {DESIGNS, type DesignId} from '../themes';
import type {LngLat} from '../lib/geo';

/** Find an address, a town or a coordinate pair. */
export function Search({onPick}: {onPick: (p: Place) => void}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [active, setActive] = useState(0);
  const [isOpen, setOpen] = useState(false);
  const [isLoading, setLoading] = useState(false);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    const coords = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
    if (coords) {
      const a = Number(coords[1]);
      const b = Number(coords[2]);
      const at: LngLat = Math.abs(a) < 60 ? [b, a] : [a, b];
      setResults([{name: 'Coordinates', detail: `${at[1]}, ${at[0]}`, at}]);
      return;
    }
    if (q.trim().length < 3) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      setLoading(true);
      try {
        setResults(await searchPlaces(q, ctrl.signal));
        setActive(0);
      } catch {
        /* keep the last list */
      } finally {
        setLoading(false);
      }
    }, 280);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const pick = (p: Place) => {
    onPick(p);
    setOpen(false);
    setQ(p.name === 'Coordinates' ? q : p.name);
  };

  return (
    <search ref={box} className="search">
      <TextInput
        label="Find a place"
        isLabelHidden
        type="search"
        startIcon="search"
        placeholder="Address, town or lat, lng"
        value={q}
        isLoading={isLoading}
        onChange={(v) => {
          setQ(v);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(results.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Escape') setOpen(false);
        }}
        onEnter={() => results[active] && pick(results[active])}
        enterKeyHint="search"
        autoComplete="off"
        width="100%"
      />
      {isOpen && results.length > 0 && (
        <ul className="search__list" role="listbox" aria-label="Places found">
          {results.map((r, i) => (
            <li key={`${r.name}${r.at.join()}`} role="option" aria-selected={i === active}>
              <button type="button" onClick={() => pick(r)} onPointerEnter={() => setActive(i)}>
                <Text type="body" weight="medium" display="block">
                  {r.name}
                </Text>
                {r.detail && (
                  <Text type="supporting" color="secondary" display="block">
                    {r.detail}
                  </Text>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </search>
  );
}

/** Three designs, each button a small picture of what it switches to. */
export function DesignSwitch({value, onChange}: {value: DesignId; onChange: (d: DesignId, from: {x: number; y: number}) => void}) {
  return (
    <fieldset className="designs">
      <legend className="designs__legend">Design</legend>
      {DESIGNS.map((d) => (
        <button
          key={d.id}
          type="button"
          className="design"
          data-design={d.id}
          aria-pressed={value === d.id}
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
  const isSmall = typeof window !== 'undefined' && window.matchMedia('(max-width: 40rem)').matches;
  const marks = hours
    .map((t, i) => ({t, i}))
    .filter(({t, i}) => i === 0 || i === last || (!isSmall && /^(12 AM|12 PM)$/.test(fmt.hour(t))))
    .map(({t, i}) => ({value: i, label: i === last ? 'Now' : i === 0 ? '' : fmt.hour(t) === '12 AM' ? fmt.day(t) : 'Noon'}));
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
          <Slider
            label="Hour shown on the map"
            isLabelHidden
            min={0}
            max={last}
            value={index}
            marks={marks}
            valueDisplay="none"
            formatValue={(i) => fmt.dayHour(hours[i] ?? hours[last])}
            onChange={(v: number) => {
              setPlaying(false);
              setIndex((v as number) === last ? null : (v as number));
            }}
            width="100%"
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
  const current = DESIGNS.find((d) => d.id === value)!;
  return (
    <Popover
      presentation="adaptive"
      placement="below"
      alignment="end"
      label="Appearance"
      isOpen={isOpen}
      onOpenChange={setOpen}
      content={
        <section className="appearance">
          <Text type="label" weight="medium">
            Appearance
          </Text>
          <DesignSwitch
            value={value}
            onChange={(d, from) => {
              setOpen(false);
              onChange(d, from);
            }}
          />
        </section>
      }>
      <button type="button" className="chipbtn" data-design={value} aria-haspopup="dialog" aria-expanded={isOpen}>
        <span className="chipbtn__swatch design__preview" aria-hidden="true">
          <span className="design__land" />
          <span className="design__blob" />
        </span>
        <span className="chipbtn__label">{current.label}</span>
      </button>
    </Popover>
  );
}

/** The active NWS alert as one compact chip; the full text, severity and times open from it. */
export function AlertChip({alerts}: {alerts: Alert[]}) {
  const [isOpen, setOpen] = useState(false);
  if (!alerts.length) return null;
  const a = alerts[0];
  const until = a.ends ? fmt.dayHour(Date.parse(a.ends)) : null;
  return (
    <Popover
      presentation="adaptive"
      placement="below"
      alignment="start"
      label="Weather alerts for Fresno County"
      isOpen={isOpen}
      onOpenChange={setOpen}
      width={420}
      content={
        <section className="alertfull">
          {alerts.map((x) => (
            <article key={x.id}>
              <Heading level={3}>{x.event}</Heading>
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
