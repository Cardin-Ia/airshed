import {useEffect, useMemo, useRef} from 'react';
import {motion, useReducedMotion, useScroll, useTransform} from 'motion/react';
import {Button} from '@astryxdesign/core/Button';
import {category, hexToRgb} from '../lib/aqi';
import type {Reading, Site} from '../lib/sources';
import type {Place} from '../lib/sources';
import {MAP_LOOK, type DesignId} from '../themes';
import {Smog, type SmogParams} from '../fx/smog';
import {RollingNumber, Ticker, Words} from './Motion';
import {Search} from './Chrome';

function cssVec(css: string): [number, number, number] {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d', {willReadFrequently: true})!;
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const d = g.getImageData(0, 0, 1, 1).data;
  return [d[0] / 255, d[1] / 255, d[2] / 255];
}

function partOfDay(t: number) {
  const h = Number(new Intl.DateTimeFormat('en-US', {hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Los_Angeles'}).format(t));
  if (h >= 5 && h < 12) return 'This morning';
  if (h >= 12 && h < 17) return 'This afternoon';
  if (h >= 17 && h < 21) return 'This evening';
  return 'Tonight';
}

export function Hero({
  design,
  aqi,
  hour,
  worst,
  mixM,
  windMph,
  windFromDeg,
  ticker,
  onPickPlace,
  onPickSite,
}: {
  design: DesignId;
  aqi: number | null;
  hour: number | null;
  worst: {site: Site; value: number} | null;
  mixM: number | null;
  windMph: number | null;
  windFromDeg: number | null;
  ticker: {site: Site; reading: Reading | undefined}[];
  onPickPlace: (p: Place) => void;
  onPickSite: (s: Site) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const smog = useRef<Smog | null>(null);
  const box = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const cat = category(aqi);
  const ft = mixM == null || !Number.isFinite(mixM) ? null : Math.round((mixM * 3.281) / 10) * 10;

  const params: SmogParams = useMemo(() => {
    const look = MAP_LOOK[design];
    const rad = (((windFromDeg ?? 270) + 180) * Math.PI) / 180;
    const speed = Math.min(1.5, (windMph ?? 3) / 8);
    return {
      aqiRgb: cat ? (hexToRgb(cat.color).map((v) => v / 255) as [number, number, number]) : [0.6, 0.6, 0.6],
      bgRgb: cssVec(look.land),
      inkRgb: cssVec(look.ink),
      density: Math.max(0.15, Math.min(1, (aqi ?? 40) / 170)),
      wind: [Math.sin(rad) * speed, Math.cos(rad) * speed],
      lid: 0.24 + Math.min(1, (ft ?? 1500) / 4000) * 0.5,
      isLight: design !== 'inversion',
      isRelief: design === 'relief',
    };
  }, [design, cat, aqi, windMph, windFromDeg, ft]);

  useEffect(() => {
    if (!canvas.current) return;
    smog.current = Smog.create(canvas.current, params, !!still);
    return () => smog.current?.destroy();
    // the shader is created once; later readings are passed through set()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);
  useEffect(() => smog.current?.set(params), [params]);

  // the hero drifts up and fades as the map rises over it
  const {scrollYProgress} = useScroll({target: box, offset: ['start start', 'end start']});
  const y = useTransform(scrollYProgress, [0, 1], ['0%', still ? '0%' : '18%']);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, still ? 1 : 0.2]);

  // the EPA names each band by its color (code orange, code red): short enough to read at a glance
  const CODES = ['green', 'yellow', 'orange', 'red', 'purple', 'maroon'];
  const NAMES = ['Good', 'Moderate', 'Unhealthy for sensitive groups', 'Unhealthy', 'Very unhealthy', 'Hazardous'];
  const code = cat ? CODES[NAMES.indexOf(cat.name)] : null;
  const headline = code ? `${partOfDay(hour ?? Date.now())} Fresno's air is code ${code}` : 'Live air across Fresno County';

  return (
    <section ref={box} className="hero" aria-labelledby="hero-h">
      <canvas ref={canvas} className="hero__smog" aria-hidden="true" />
      <motion.section className="hero__inner" style={{y, opacity: fade}}>
        <h1 id="hero-h" className="hero__h" key={headline}>
          <Words text={headline} onLoad delay={0.2} />
        </h1>
        <motion.section
          className="hero__ask"
          initial={still ? false : {opacity: 0, y: 16}}
          animate={{opacity: 1, y: 0}}
          transition={{delay: 0.9, duration: 0.7, ease: [0.22, 1, 0.36, 1]}}>
          <Search onPick={onPickPlace} />
          <Button label="Open the live map" variant="primary" size="lg" onClick={() => document.getElementById('map')?.scrollIntoView({behavior: still ? 'auto' : 'smooth'})} />
        </motion.section>

        <section className="hero__reading" aria-label="Air quality in Fresno now">
          <RollingNumber value={aqi} className="hero__num" />
          <dl className="hero__facts">
            <dt>AQI in Fresno</dt>
            <dd>
              <span className="hero__cat" style={cat ? {background: cat.color, color: cat.ink} : undefined}>
                {cat ? cat.name : 'Waiting for readings'}
              </span>
            </dd>
            {worst && (
              <>
                <dt>Highest monitor</dt>
                <dd>
                  {worst.site.name}, {Math.round(worst.value)}
                </dd>
              </>
            )}
            {ft != null && (
              <>
                <dt>Inversion lid</dt>
                <dd>{ft.toLocaleString()} ft above the valley floor</dd>
              </>
            )}
          </dl>
        </section>
      </motion.section>
      <Ticker items={ticker} onPick={onPickSite} />
    </section>
  );
}
