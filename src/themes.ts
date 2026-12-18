import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';

/**
 * Three designs, one idea each. The AQI colours belong to the data and stay fixed;
 * the chrome around them never uses green, yellow, orange, red or purple, so the
 * only warm colour on screen is always a reading.
 *
 *   Inversion  the valley at night under its lid of cold air: deep blue-black, ice accent
 *   Paper      the map as a printed record: white, black ink, one ink-blue accent
 *   Relief     the bowl itself: tilted 3D terrain on sandstone, slate accent
 */
export type DesignId = 'inversion' | 'paper' | 'relief';

type Palette = {
  mode: 'light' | 'dark';
  body: string;
  surface: string;
  muted: string;
  text: string;
  text2: string;
  border: string;
  borderStrong: string;
  accent: string;
  onAccent: string;
  textAccent: string;
  track: string;
};

const palettes: Record<DesignId, Palette> = {
  inversion: {
    mode: 'dark',
    body: 'oklch(16.5% 0.022 255)',
    surface: 'oklch(20.5% 0.024 255)',
    muted: 'oklch(25% 0.026 255)',
    text: 'oklch(95% 0.008 250)',
    text2: 'oklch(74% 0.02 250)',
    border: 'oklch(30% 0.024 255)',
    borderStrong: 'oklch(46% 0.03 255)',
    accent: 'oklch(86% 0.07 215)',
    onAccent: 'oklch(18% 0.03 240)',
    textAccent: 'oklch(84% 0.08 215)',
    track: 'oklch(32% 0.04 230)',
  },
  paper: {
    mode: 'light',
    body: 'oklch(99.2% 0.002 95)',
    surface: 'oklch(97.4% 0.003 95)',
    muted: 'oklch(94.5% 0.004 95)',
    text: 'oklch(17% 0.01 265)',
    text2: 'oklch(45% 0.012 265)',
    border: 'oklch(90% 0.004 95)',
    borderStrong: 'oklch(62% 0.01 265)',
    accent: 'oklch(44% 0.16 262)',
    onAccent: 'oklch(99% 0.003 95)',
    textAccent: 'oklch(42% 0.16 262)',
    track: 'oklch(91% 0.03 262)',
  },
  relief: {
    mode: 'light',
    body: 'oklch(95.6% 0.014 78)',
    surface: 'oklch(93% 0.017 78)',
    muted: 'oklch(89.5% 0.02 78)',
    text: 'oklch(22% 0.015 60)',
    text2: 'oklch(46% 0.02 60)',
    border: 'oklch(86% 0.02 78)',
    borderStrong: 'oklch(60% 0.025 60)',
    accent: 'oklch(40% 0.05 225)',
    onAccent: 'oklch(97% 0.01 78)',
    textAccent: 'oklch(38% 0.055 225)',
    track: 'oklch(86% 0.03 225)',
  },
};

function make(id: DesignId) {
  const p = palettes[id];
  return defineTheme({
    name: `fresno-${id}`,
    extends: neutralTheme,
    typography: {
      scale: {base: 16, ratio: 1.2},
      body: {family: 'Instrument Sans', fallbacks: 'ui-sans-serif, system-ui, sans-serif'},
      heading: {
        family: 'Instrument Sans',
        fallbacks: 'ui-sans-serif, system-ui, sans-serif',
        weight: 'medium',
        weights: {1: 'medium', 2: 'medium', 3: 'medium', 4: 'medium', 5: 'medium', 6: 'medium'},
      },
    },
    radius: {base: id === 'paper' ? 3 : 8, multiplier: 1},
    motion: {fast: 120, medium: 240, slow: 480, ratio: 0.75},
    tokens: {
      '--color-accent': p.accent,
      '--color-on-accent': p.onAccent,
      '--color-text-accent': p.textAccent,
      '--color-icon-accent': p.textAccent,
      '--color-background-body': p.body,
      '--color-background-surface': p.surface,
      '--color-background-card': p.surface,
      '--color-background-muted': p.muted,
      '--color-background-popover': p.surface,
      '--color-text-primary': p.text,
      '--color-text-secondary': p.text2,
      '--color-icon-primary': p.text,
      '--color-icon-secondary': p.text2,
      '--color-border': p.border,
      '--color-border-emphasized': p.borderStrong,
      '--color-border-control': p.borderStrong,
      '--color-track': p.track,
      '--focus-outline-color': p.textAccent,
    },
  });
}

export const DESIGNS: {id: DesignId; label: string; blurb: string; theme: ReturnType<typeof make>; mode: 'light' | 'dark'}[] = [
  {id: 'inversion', label: 'Inversion', blurb: 'Night map, flat', theme: make('inversion'), mode: 'dark'},
  {id: 'paper', label: 'Paper', blurb: 'Printed map, flat', theme: make('paper'), mode: 'light'},
  {id: 'relief', label: 'Relief', blurb: '3D terrain, tilted', theme: make('relief'), mode: 'light'},
];

/** What the map draws for each design. Colours here are basemap paint, not interface tokens. */
export const MAP_LOOK: Record<
  DesignId,
  {style: string; land: string; water: string; ink: string; halo: string; line: string; pitch: number; terrain: boolean}
> = {
  inversion: {
    style: 'https://tiles.openfreemap.org/styles/dark',
    land: 'oklch(16.5% 0.022 255)',
    water: 'oklch(23% 0.035 245)',
    ink: 'oklch(95% 0.008 250)',
    halo: 'oklch(16.5% 0.022 255)',
    line: 'oklch(95% 0.008 250)',
    pitch: 0,
    terrain: false,
  },
  paper: {
    style: 'https://tiles.openfreemap.org/styles/positron',
    land: 'oklch(99.2% 0.002 95)',
    water: 'oklch(93% 0.015 240)',
    ink: 'oklch(17% 0.01 265)',
    halo: 'oklch(99.2% 0.002 95)',
    line: 'oklch(17% 0.01 265)',
    pitch: 0,
    terrain: false,
  },
  relief: {
    style: 'https://tiles.openfreemap.org/styles/positron',
    land: 'oklch(95.6% 0.014 78)',
    water: 'oklch(88% 0.03 225)',
    ink: 'oklch(22% 0.015 60)',
    halo: 'oklch(95.6% 0.014 78)',
    line: 'oklch(22% 0.015 60)',
    pitch: 58,
    terrain: true,
  },
};
