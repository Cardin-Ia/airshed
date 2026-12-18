import type {ExpressionSpecification} from 'maplibre-gl';
// The US EPA Air Quality Index scale. Colours are the EPA's own, so they read the
// same as AirNow and every local news broadcast; they carry meaning, not decoration.

export type Category = {
  max: number;
  name: string;
  short: string;
  color: string;
  ink: string; // text colour that reads on the category colour
  advice: string;
};

export const CATEGORIES: Category[] = [
  {max: 50, name: 'Good', short: 'Good', color: '#00e400', ink: '#0b2a0b', advice: 'Air is fine for everyone.'},
  {
    max: 100,
    name: 'Moderate',
    short: 'Moderate',
    color: '#ffff00',
    ink: '#2b2b00',
    advice: 'Unusually sensitive people should take it easier outdoors.',
  },
  {
    max: 150,
    name: 'Unhealthy for sensitive groups',
    short: 'Sensitive groups',
    color: '#ff7e00',
    ink: '#2e1400',
    advice: 'Children, older adults and people with asthma or heart disease should cut long or hard outdoor activity.',
  },
  {
    max: 200,
    name: 'Unhealthy',
    short: 'Unhealthy',
    color: '#ff0000',
    ink: '#ffffff',
    advice: 'Everyone should cut long or hard outdoor activity. Sensitive groups should stay in.',
  },
  {
    max: 300,
    name: 'Very unhealthy',
    short: 'Very unhealthy',
    color: '#8f3f97',
    ink: '#ffffff',
    advice: 'Everyone should avoid outdoor exertion. Keep windows shut and run a filter if you have one.',
  },
  {
    max: Infinity,
    name: 'Hazardous',
    short: 'Hazardous',
    color: '#7e0023',
    ink: '#ffffff',
    advice: 'Health emergency. Everyone should stay indoors with filtered air.',
  },
];

export function category(aqi: number | null | undefined): Category | null {
  if (aqi == null || !Number.isFinite(aqi) || aqi < 0) return null;
  return CATEGORIES.find((c) => aqi <= c.max) ?? CATEGORIES[CATEGORIES.length - 1];
}

/** MapLibre `step` expression on an AQI value. */
export function aqiStepExpression(input: unknown): ExpressionSpecification {
  return [
    'step',
    input,
    CATEGORIES[0].color,
    51,
    CATEGORIES[1].color,
    101,
    CATEGORIES[2].color,
    151,
    CATEGORIES[3].color,
    201,
    CATEGORIES[4].color,
    301,
    CATEGORIES[5].color,
  ] as unknown as ExpressionSpecification;
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** AQI colour as RGB with a soft blend across each category edge, for the estimated surface. */
export function aqiRgb(aqi: number): [number, number, number] {
  const edges = [50, 100, 150, 200, 300];
  const idx = CATEGORIES.indexOf(category(aqi) ?? CATEGORIES[0]);
  const here = hexToRgb(CATEGORIES[idx].color);
  const SOFT = 4;
  for (let i = 0; i < edges.length; i++) {
    const d = aqi - edges[i];
    if (Math.abs(d) < SOFT) {
      const a = hexToRgb(CATEGORIES[i].color);
      const b = hexToRgb(CATEGORIES[i + 1].color);
      const t = (d + SOFT) / (2 * SOFT);
      return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) as [number, number, number];
    }
  }
  return here;
}

export type Pollutant = 'overall' | 'pm25' | 'ozone' | 'pm10';
export const POLLUTANTS: {id: Pollutant; label: string; long: string}[] = [
  {id: 'overall', label: 'All', long: 'Overall AQI (the worst of PM2.5 and ozone)'},
  {id: 'pm25', label: 'PM2.5', long: 'Fine particles, PM2.5'},
  {id: 'ozone', label: 'Ozone', long: 'Ground-level ozone'},
  {id: 'pm10', label: 'PM10', long: 'Coarse particles, PM10'},
];
