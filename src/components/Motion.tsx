import {Fragment} from 'react';
import {motion, useReducedMotion} from 'motion/react';
import {category} from '../lib/aqi';
import type {Site, Reading} from '../lib/sources';

const EASE = [0.22, 1, 0.36, 1] as const;

/** Digits that roll into place like an odometer, each column on its own spring. */
export function RollingNumber({value, className}: {value: number | null; className?: string}) {
  const still = useReducedMotion();
  const text = value == null ? '–' : String(Math.round(value));
  return (
    <span className={`roll ${className ?? ''}`} aria-label={text} role="img">
      {text.split('').map((ch, i) =>
        /\d/.test(ch) ? (
          <span key={`${text.length}-${i}`} className="roll__col" aria-hidden="true">
            <motion.span
              className="roll__strip"
              initial={still ? false : {y: '0%'}}
              animate={{y: `${-Number(ch) * 10}%`}}
              transition={still ? {duration: 0} : {type: 'spring', stiffness: 60, damping: 16, mass: 1, delay: 0.15 + i * 0.12}}>
              {Array.from({length: 10}, (_, d) => (
                <span key={d}>{d}</span>
              ))}
            </motion.span>
          </span>
        ) : (
          <span key={i} aria-hidden="true">
            {ch}
          </span>
        ),
      )}
    </span>
  );
}

/** A line of text whose words rise out of a mask one after another, once, when seen. */
export function Words({text, delay = 0, onLoad = false}: {text: string; delay?: number; onLoad?: boolean}) {
  const still = useReducedMotion();
  const words = text.split(' ');
  return (
    <>
      {words.map((w, i) => (
        <Fragment key={`${w}-${i}`}>
          <span className="w">
            <motion.span
              className="w__in"
              initial={still ? false : {y: '105%', opacity: 0}}
              {...(onLoad ? {animate: {y: '0%', opacity: 1}} : {whileInView: {y: '0%', opacity: 1}, viewport: {once: true, margin: '-8% 0px'}})}
              transition={{duration: 0.8, ease: EASE, delay: delay + i * 0.055}}>
              {w}
            </motion.span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </>
  );
}

/** Every monitor in the county, scrolling past like a stock ticker. Hover or focus pauses it. */
export function Ticker({items, onPick}: {items: {site: Site; reading: Reading | undefined}[]; onPick: (s: Site) => void}) {
  if (!items.length) return null;
  const row = (dup: boolean) =>
    items.map(({site, reading}) => {
      const v = reading?.aqi ?? null;
      const c = category(v);
      return (
        <li key={`${dup ? 'b' : 'a'}${site.id}`} aria-hidden={dup || undefined}>
          <button type="button" tabIndex={dup ? -1 : 0} onClick={() => onPick(site)}>
            <span className="tick__dot" style={{background: c?.color}} />
            <span className="tick__name">{site.name}</span>
            <span className="tick__v">{v == null ? '–' : Math.round(v)}</span>
          </button>
        </li>
      );
    });
  return (
    <nav className="ticker" aria-label="Every monitor in the county, now">
      <ul className="ticker__track">
        {row(false)}
        {row(true)}
      </ul>
    </nav>
  );
}
