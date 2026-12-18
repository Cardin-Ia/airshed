import {Fragment} from 'react';
import {motion, useReducedMotion} from 'motion/react';

const EASE = [0.22, 1, 0.36, 1] as const;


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

