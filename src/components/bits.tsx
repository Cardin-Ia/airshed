import {useEffect, useRef} from 'react';
import {animate} from 'motion';
import {category} from '../lib/aqi';

/** An AQI figure that counts to each new value instead of jumping. */
export function CountUp({value, className}: {value: number | null; className?: string}) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value == null) {
      el.textContent = '–';
      return;
    }
    const to = Math.round(value);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = String(to);
      prev.current = to;
      return;
    }
    const c = animate(prev.current, to, {
      duration: 0.9,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => (el.textContent = String(Math.round(v))),
    });
    prev.current = to;
    return () => c.stop();
  }, [value]);
  return <span ref={ref} className={className} />;
}

/** A small filled chip in the category colour with the number on it. */
export function AqiChip({value, size = 'md'}: {value: number | null; size?: 'sm' | 'md'}) {
  const c = category(value);
  return (
    <span
      className="chip"
      data-size={size}
      style={c ? {background: c.color, color: c.ink} : undefined}
      title={c ? `AQI ${Math.round(value!)}, ${c.name}` : 'No reading'}>
      {value == null ? '–' : Math.round(value)}
    </span>
  );
}

/** The six categories as a key. */
export function AqiKey() {
  const rows: [string, string, string][] = [
    ['0', 'Good', '#00e400'],
    ['51', 'Moderate', '#ffff00'],
    ['101', 'Sensitive groups', '#ff7e00'],
    ['151', 'Unhealthy', '#ff0000'],
    ['201', 'Very unhealthy', '#8f3f97'],
    ['301', 'Hazardous', '#7e0023'],
  ];
  return (
    <ol className="aqikey" aria-label="Air quality index categories">
      {rows.map(([from, name, color]) => (
        <li key={name}>
          <span className="aqikey__swatch" style={{background: color}} />
          <span className="aqikey__name">{name}</span>
          <span className="aqikey__from">{from}+</span>
        </li>
      ))}
    </ol>
  );
}
