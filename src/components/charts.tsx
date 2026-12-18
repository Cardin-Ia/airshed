import {useEffect, useId, useRef} from 'react';
import {animate} from 'animejs';
import {category} from '../lib/aqi';
import {fmt} from '../lib/useLive';

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 26 hours of one monitor: a line that draws itself in, ending on a dot in its category colour. */
export function Sparkline({values, label}: {values: (number | null)[]; label: string}) {
  const ref = useRef<SVGPathElement>(null);
  const W = 120;
  const H = 30;
  const known = values.filter((v): v is number => v != null);
  const max = Math.max(60, ...known);
  const pts = values.map((v, i) => (v == null ? null : ([(i / Math.max(1, values.length - 1)) * W, H - 3 - (v / max) * (H - 6)] as const)));
  let d = '';
  let pen = false;
  for (const p of pts) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    pen = true;
  }
  const last = [...pts].reverse().find(Boolean);
  const lastV = [...values].reverse().find((v) => v != null);
  useEffect(() => {
    const el = ref.current;
    if (!el || still()) return;
    const len = el.getTotalLength();
    el.style.strokeDasharray = `${len}`;
    el.style.strokeDashoffset = `${len}`;
    const a = animate(el, {strokeDashoffset: 0, duration: 900, ease: 'outQuad'});
    return () => {
      a.cancel();
    };
  }, [d]);
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="none">
      <path ref={ref} d={d} fill="none" stroke="currentColor" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      {last && <circle cx={last[0]} cy={last[1]} r="3" fill={category(lastV)?.color} stroke="var(--color-background-body)" strokeWidth="1" />}
    </svg>
  );
}

/**
 * Hourly AQI from the model, past three days and the next four, as a strip of bars in
 * their category colours. The bar under "now" is ringed.
 */
export function AqiStrip({time, values, now}: {time: number[]; values: number[]; now: number}) {
  const W = 336;
  const H = 92;
  const top = 8;
  const base = H - 20;
  const max = Math.max(120, ...values.filter(Number.isFinite));
  const bw = W / time.length;
  const nowI = time.findIndex((t) => t > now) - 1;
  const days = time.map((t, i) => ({t, i})).filter(({t}) => fmt.hour(t) === '12 PM');
  const clipId = useId();
  return (
    <svg className="strip" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Hourly air quality index from the model, past three days and the next four">
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={W} height={base} />
        </clipPath>
      </defs>
      {[50, 100, 150].map((g) => (
        <g key={g}>
          <line x1="0" x2={W} y1={base - (g / max) * (base - top)} y2={base - (g / max) * (base - top)} className="strip__grid" />
          <text x={W} y={base - (g / max) * (base - top) - 2} textAnchor="end" className="strip__tick">
            {g}
          </text>
        </g>
      ))}
      <g clipPath={`url(#${clipId})`}>
        {values.map((v, i) =>
          Number.isFinite(v) ? (
            <rect
              key={i}
              x={i * bw}
              width={Math.max(0.6, bw - 0.4)}
              y={base - (v / max) * (base - top)}
              height={(v / max) * (base - top)}
              fill={category(v)?.color}
              opacity={i > nowI ? 0.5 : 0.95}
            />
          ) : null,
        )}
      </g>
      {nowI >= 0 && (
        <g>
          <line x1={nowI * bw} x2={nowI * bw} y1={top - 6} y2={base} className="strip__now" />
          <text x={nowI * bw + 3} y={top} className="strip__label">
            Now
          </text>
          <text x={nowI * bw + 3 + 26} y={top} className="strip__tick">
            then forecast
          </text>
        </g>
      )}
      <line x1="0" x2={W} y1={base} y2={base} className="strip__axis" />
      {days.map(({t, i}) => (
        <text key={t} x={i * bw} y={H - 5} textAnchor="middle" className="strip__tick">
          {fmt.day(t)}
        </text>
      ))}
    </svg>
  );
}

// A simplified east–west profile across the county at Fresno's latitude, in metres:
// Coast Range, the valley floor, then the Sierra Nevada. Shape approximate.
const PROFILE: [number, number][] = [
  [0, 420], [0.05, 900], [0.09, 1150], [0.13, 700], [0.18, 160], [0.25, 95], [0.35, 85], [0.45, 90], [0.52, 100],
  [0.58, 130], [0.63, 260], [0.68, 520], [0.73, 1000], [0.78, 1600], [0.83, 2300], [0.88, 2900], [0.93, 3500], [0.97, 3900], [1, 3700],
];

/**
 * The valley as a bowl with a lid. The lid sits at the live mixing height for the chosen
 * point: below it, everything released stays at breathing level. It slides to each new reading.
 */
export function LidFigure({
  mixM,
  aqi,
  warmerAloft,
  isScrubbed = false,
  depth = 0,
}: {
  mixM: number | null;
  aqi: number | null;
  warmerAloft: number | null;
  /** driven by scroll: follow the value directly instead of springing to it */
  isScrubbed?: boolean;
  /** 0 to 1 as the story's captions progress: far ridges, haze, lid and foreground part slightly */
  depth?: number;
}) {
  const W = 640;
  const H = 260;
  const maxM = 4200;
  const floor = H - 24;
  const valleyFloor = 90;
  // square-root heights above the valley floor: a lid a hundred feet up stays visible beside a 13,000 ft range
  const y = (m: number) => floor - Math.sqrt(Math.max(0, m - valleyFloor) / (maxM - valleyFloor)) * (floor - 18);
  const x = (f: number) => f * W;
  const ground = PROFILE.map(([f, m]) => `${x(f).toFixed(1)},${y(m).toFixed(1)}`).join(' L');
  // the farther ranges behind, a little higher and softer: only there to give the bowl depth
  const far = PROFILE.map(([f, m]) => `${x(f).toFixed(1)},${y(Math.max(valleyFloor, m * 1.12 + 60)).toFixed(1)}`).join(' L');
  const hazeId = useId();
  const lidRef = useRef<SVGGElement>(null);
  const hazeRef = useRef<SVGRectElement>(null);
  const lidM = mixM == null ? null : Math.max(30, Math.min(3000, mixM)) + valleyFloor;
  const target = lidM == null ? y(valleyFloor + 1500) : y(lidM);
  const prev = useRef(target);
  useEffect(() => {
    const g = lidRef.current;
    const h = hazeRef.current;
    if (!g || !h) return;
    const from = prev.current;
    prev.current = target;
    const s = {v: from};
    const apply = () => {
      g.setAttribute('transform', `translate(0 ${s.v.toFixed(1)})`);
      h.setAttribute('y', s.v.toFixed(1));
      h.setAttribute('height', Math.max(0, floor + 14 - s.v).toFixed(1));
    };
    if (still() || isScrubbed) {
      s.v = target;
      apply();
      return;
    }
    const a = animate(s, {v: target, duration: 1400, ease: 'outElastic(1, .7)', onUpdate: apply});
    apply();
    return () => {
      a.cancel();
    };
  }, [target, floor, isScrubbed]);
  const cat = category(aqi);
  const ft = lidM == null ? null : Math.round(((lidM - valleyFloor) * 3.281) / 10) * 10;
  return (
    <svg className="lid" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cross-section of the valley. The mixing height is ${ft ?? 'unknown'} feet above the valley floor.`}>
      <defs>
        {/* trapped air: densest against the lid, thinning toward the ground */}
        <linearGradient id={hazeId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={cat?.color ?? 'currentColor'} stopOpacity="0.62" />
          <stop offset="0.35" stopColor={cat?.color ?? 'currentColor'} stopOpacity="0.34" />
          <stop offset="1" stopColor={cat?.color ?? 'currentColor'} stopOpacity="0.2" />
        </linearGradient>
      </defs>
      <g className="lid__layer" style={{transform: `translateY(${(-10 * depth).toFixed(2)}px)`}}>
        <path d={`M0,${H} L${far} L${W},${H} Z`} className="lid__far" />
      </g>
      <g className="lid__layer" style={{transform: `translateY(${(2.5 * depth).toFixed(2)}px)`}}>
        <rect ref={hazeRef} x="0" width={W} y={target} height={floor + 14 - target} fill={`url(#${hazeId})`} className="lid__haze" />
      </g>
      <g className="lid__layer" style={{transform: `translateY(${(12 * depth).toFixed(2)}px)`}}>
        <path d={`M0,${H + 10} L${ground} L${W},${H + 10} Z`} className="lid__ground" />
      </g>
      <g className="lid__layer" style={{transform: `translateY(${(-4 * depth).toFixed(2)}px)`}}>
      <g ref={lidRef} transform={`translate(0 ${target})`}>
        <line x1={x(0.17)} x2={x(0.6)} y1="0" y2="0" className="lid__line" />
        <text x={x(0.2)} y="-10" className="lid__label">
          {ft == null ? 'Mixing height unknown' : `Lid: ${ft.toLocaleString()} ft above the valley floor`}
        </text>
        {warmerAloft != null && (
          <text x={x(0.2)} y="-28" className="lid__note">
            {warmerAloft > 0
              ? `Air a mile up is ${Math.round(warmerAloft)}°F warmer than the ground`
              : `Air a mile up is ${Math.round(-warmerAloft)}°F cooler than the ground`}
          </text>
        )}
      </g>
      </g>
      <text x={x(0.07)} y={y(1150) - 10} textAnchor="middle" className="lid__place">
        Coast Range
      </text>
      <text x={x(0.37)} y={floor + 16} textAnchor="middle" className="lid__place">
        Valley floor, Fresno
      </text>
      <text x={x(0.9)} y={y(3900) - 10} textAnchor="middle" className="lid__place">
        Sierra Nevada
      </text>
    </svg>
  );
}

/** Mixing height across 48 hours, with the hour now marked. */
export function MixChart({time, mix, now}: {time: number[]; mix: number[]; now: number}) {
  const W = 640;
  const H = 120;
  const top = 10;
  const base = H - 22;
  const maxFt = Math.max(3000, ...mix.filter(Number.isFinite).map((m) => m * 3.281));
  const px = (i: number) => (i / Math.max(1, time.length - 1)) * W;
  const py = (m: number) => base - ((m * 3.281) / maxFt) * (base - top);
  const line = mix.map((m, i) => (Number.isFinite(m) ? `${px(i).toFixed(1)},${py(m).toFixed(1)}` : null)).filter(Boolean);
  const nowI = time.findIndex((t) => t > now) - 1;
  const ticks = time.map((t, i) => ({t, i})).filter(({t}) => /^(12 AM|12 PM)$/.test(fmt.hour(t)));
  return (
    <svg className="mix" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Mixing height in feet over the next two days">
      {[1000, 2000].map((f) => (
        <g key={f}>
          <line x1="0" x2={W} y1={base - (f / maxFt) * (base - top)} y2={base - (f / maxFt) * (base - top)} className="strip__grid" />
          <text x="2" y={base - (f / maxFt) * (base - top) - 3} className="strip__tick">
            {f.toLocaleString()} ft
          </text>
        </g>
      ))}
      <path d={`M${line[0]} L${line.join(' L')} L${W},${base} L0,${base} Z`} className="mix__area" />
      <path d={`M${line[0]} L${line.join(' L')}`} className="mix__line" />
      {nowI >= 0 && <line x1={px(nowI)} x2={px(nowI)} y1={top - 4} y2={base} className="strip__now" />}
      <line x1="0" x2={W} y1={base} y2={base} className="strip__axis" />
      {ticks.map(({t, i}) => (
        <text key={t} x={px(i)} y={H - 6} textAnchor="middle" className="strip__tick">
          {fmt.hour(t) === '12 PM' ? `${fmt.day(t)} noon` : `${fmt.day(t)} midnight`}
        </text>
      ))}
    </svg>
  );
}

/** A percentile as a filled row: label, bar, value. */
export function PercentileRow({label, note, value}: {label: string; note: string; value: number | null}) {
  const v = value == null || !Number.isFinite(value) ? null : Math.round(value);
  return (
    <li className="pct" title={note}>
      <span className="pct__label">{label}</span>
      <span className="pct__bar" aria-hidden="true">
        <span className="pct__fill" style={{inlineSize: `${v ?? 0}%`}} data-high={v != null && v >= 75 ? '' : undefined} />
      </span>
      <span className="pct__value">{v == null ? 'No data' : `${v}`}</span>
    </li>
  );
}
