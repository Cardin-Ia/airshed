import {aqiRgb} from '../lib/aqi';
import {DATA_BBOX, idw, type Sample} from '../lib/geo';

const W = 360;
const H = 280;

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const latFromMerc = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(y)) - 90;

/** Corner coordinates for the MapLibre image source: TL, TR, BR, BL. */
export const SURFACE_CORNERS: [[number, number], [number, number], [number, number], [number, number]] = [
  [DATA_BBOX.west, DATA_BBOX.north],
  [DATA_BBOX.east, DATA_BBOX.north],
  [DATA_BBOX.east, DATA_BBOX.south],
  [DATA_BBOX.west, DATA_BBOX.south],
];

let canvas: HTMLCanvasElement | null = null;

/**
 * Paints the between-monitor estimate as an image, rows spaced in Web Mercator so it
 * sits exactly under the map, clipped to the county outline.
 */
export function paintSurface(samples: Sample[], county: GeoJSON.Geometry | null): string {
  canvas ??= document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, W, H);
  if (samples.length < 2) return canvas.toDataURL();

  const yTop = mercY(DATA_BBOX.north);
  const yBot = mercY(DATA_BBOX.south);
  const toPx = (lng: number, lat: number): [number, number] => [
    ((lng - DATA_BBOX.west) / (DATA_BBOX.east - DATA_BBOX.west)) * W,
    ((yTop - mercY(lat)) / (yTop - yBot)) * H,
  ];

  const img = g.createImageData(W, H);
  for (let py = 0; py < H; py++) {
    const lat = latFromMerc(yTop - ((py + 0.5) / H) * (yTop - yBot));
    for (let px = 0; px < W; px++) {
      const lng = DATA_BBOX.west + ((px + 0.5) / W) * (DATA_BBOX.east - DATA_BBOX.west);
      const v = idw(lng, lat, samples); // blank beyond 25 km of a fresh monitor: no estimate there
      if (v == null) continue;
      const [r, gg, b] = aqiRgb(v);
      const i = (py * W + px) * 4;
      img.data[i] = r;
      img.data[i + 1] = gg;
      img.data[i + 2] = b;
      // clean air stays faint and bad air stands out, so the eye goes where it matters
      img.data[i + 3] = Math.round(Math.min(255, 30 + (v / 160) * 225));
    }
  }
  g.putImageData(img, 0, 0);

  if (county) {
    // keep only what falls inside the county, with a soft edge
    const rings =
      county.type === 'Polygon'
        ? [county.coordinates[0]]
        : county.type === 'MultiPolygon'
          ? county.coordinates.map((p) => p[0])
          : [];
    g.globalCompositeOperation = 'destination-in';
    g.filter = 'blur(2px)';
    g.beginPath();
    for (const ring of rings) {
      ring.forEach(([lng, lat], i) => {
        const [x, y] = toPx(lng, lat);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      g.closePath();
    }
    g.fill();
    g.filter = 'none';
    g.globalCompositeOperation = 'source-over';
  }
  return canvas.toDataURL();
}

/** Reads any CSS colour (oklch included) back as rgb(), which MapLibre understands. */
export function cssToRgb(css: string, alpha = 1): string {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d', {willReadFrequently: true})!;
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const [r, gg, b] = g.getImageData(0, 0, 1, 1).data;
  return alpha === 1 ? `rgb(${r}, ${gg}, ${b})` : `rgba(${r}, ${gg}, ${b}, ${alpha})`;
}
