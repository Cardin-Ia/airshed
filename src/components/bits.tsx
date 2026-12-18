import {category} from '../lib/aqi';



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

/**
 * The Airshed mark: the valley in cross-section, mountains on both sides, and the inversion lid
 * across it with the air it traps. Drawn from the favicon. The lid takes the theme accent, never an
 * AQI colour, so the brand can't be mistaken for a reading.
 */
export function Mark({size = 26}: {size?: number}) {
  return (
    <svg className="mark" width={size} height={size} viewBox="3 6 26 18" aria-hidden="true" focusable="false">
      <path d="M9.6 16.5H22.6L20.5 22H11.5Z" className="mark__air" />
      <path d="M3 21.5 7.5 11l4 11h9L26 8l3 5" className="mark__ridge" />
      <path d="M9.6 16.5H22.6" className="mark__lid" />
    </svg>
  );
}
