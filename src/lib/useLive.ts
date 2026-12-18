import {useCallback, useEffect, useRef, useState} from 'react';

export type Live<T> = {
  data: T | null;
  error: string | null;
  updatedAt: number | null;
  nextAt: number | null;
  isLoading: boolean;
  refresh: () => void;
};

/**
 * Pulls a source now and again every `everyMs`. Hidden tabs stop polling and catch up
 * as soon as they are seen again. A failed pull keeps the last good data on screen.
 */
export function useLive<T>(load: (signal: AbortSignal) => Promise<T>, everyMs: number, deps: unknown[] = []): Live<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [isLoading, setLoading] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const run = useRef<() => void>(() => {});

  useEffect(() => {
    let timer = 0;
    let ctrl: AbortController | null = null;
    let last = 0;
    const go = async () => {
      window.clearTimeout(timer);
      ctrl?.abort();
      ctrl = new AbortController();
      setLoading(true);
      try {
        const next = await loadRef.current(ctrl.signal);
        setData(next);
        setError(null);
        last = Date.now();
        setUpdatedAt(last);
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setError((e as Error).message || 'Could not reach the source');
      } finally {
        setLoading(false);
        if (!document.hidden) {
          timer = window.setTimeout(go, everyMs);
          setNextAt(Date.now() + everyMs);
        }
      }
    };
    run.current = go;
    const onVisible = () => {
      if (document.hidden) window.clearTimeout(timer);
      else if (Date.now() - last > everyMs) go();
      else {
        timer = window.setTimeout(go, everyMs - (Date.now() - last));
      }
    };
    go();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [everyMs, ...deps]);

  const refresh = useCallback(() => run.current(), []);
  return {data, error, updatedAt, nextAt, isLoading, refresh};
}

const clock = new Intl.DateTimeFormat('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles'});
const hourOnly = new Intl.DateTimeFormat('en-US', {hour: 'numeric', timeZone: 'America/Los_Angeles'});
const day = new Intl.DateTimeFormat('en-US', {weekday: 'short', timeZone: 'America/Los_Angeles'});
const dayHour = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  hour: 'numeric',
  timeZone: 'America/Los_Angeles',
});
export const fmt = {
  clock: (t: number) => clock.format(t),
  hour: (t: number) => hourOnly.format(t),
  day: (t: number) => day.format(t),
  dayHour: (t: number) => dayHour.format(t),
  ago(t: number, now = Date.now()) {
    const m = Math.round((now - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return `${h} hr ago`;
  },
};
