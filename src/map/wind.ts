import type {Map as MlMap} from 'maplibre-gl';
import type {BBox} from '../lib/regions';
import type {WindGrid} from '../lib/sources';

/**
 * Wind as moving particles, drawn on a canvas laid over the map. Each particle drifts
 * with the wind sampled from the Open-Meteo grid, so calm nights barely move, and the
 * stagnant air an inversion brings is visible as stillness.
 */
export class WindField {
  private ctx: CanvasRenderingContext2D;
  private particles: {lng: number; lat: number; age: number; life: number}[] = [];
  private raf = 0;
  private grid: WindGrid | null = null;
  private box: BBox = {west: -121.4, south: 35.55, east: -117.95, north: 37.95};
  private color = 'rgba(255,255,255,0.6)';
  private last = 0;
  private canvas: HTMLCanvasElement;
  private map: MlMap;
  private still: boolean;

  constructor(canvas: HTMLCanvasElement, map: MlMap, still: boolean) {
    this.canvas = canvas;
    this.map = map;
    this.still = still;
    this.ctx = canvas.getContext('2d')!;
    const clear = () => this.clear();
    map.on('movestart', clear);
    map.on('resize', () => this.resize());
    map.on('moveend', () => this.still && this.drawStill());
    this.resize();
    for (let i = 0; i < 1600; i++) this.particles.push(this.spawn(true));
  }

  setGrid(grid: WindGrid | null) {
    const moved = grid && grid.bbox !== this.box;
    this.grid = grid;
    if (grid) this.box = grid.bbox;
    // a new region: scatter the particles over it instead of waiting for them to drift in
    if (moved) this.particles = this.particles.map(() => this.spawn(true));
    if (this.still) this.drawStill();
  }
  setColor(rgb: string) {
    this.color = rgb;
    if (this.still) this.drawStill();
  }

  start() {
    if (this.still) {
      this.drawStill();
      return;
    }
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.step(dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  stop() {
    cancelAnimationFrame(this.raf);
    this.clear();
  }

  private resize() {
    const c = this.map.getCanvas();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = c.clientWidth * dpr;
    this.canvas.height = c.clientHeight * dpr;
    this.canvas.style.width = `${c.clientWidth}px`;
    this.canvas.style.height = `${c.clientHeight}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.still) this.drawStill();
  }
  private clear() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
  private spawn(random = false) {
    return {
      lng: this.box.west + Math.random() * (this.box.east - this.box.west),
      lat: this.box.south + Math.random() * (this.box.north - this.box.south),
      age: random ? Math.random() * 120 : 0,
      life: 80 + Math.random() * 100,
    };
  }

  /** bilinear wind (m/s) at a point; null outside the grid */
  sample(lng: number, lat: number): [number, number] | null {
    const g = this.grid;
    if (!g) return null;
    const fx = ((lng - this.box.west) / (this.box.east - this.box.west)) * (g.cols - 1);
    const fy = ((this.box.north - lat) / (this.box.north - this.box.south)) * (g.rows - 1);
    if (fx < 0 || fy < 0 || fx > g.cols - 1 || fy > g.rows - 1) return null;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(g.cols - 1, x0 + 1);
    const y1 = Math.min(g.rows - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const at = (arr: Float32Array, x: number, y: number) => arr[y * g.cols + x];
    const lerp2 = (arr: Float32Array) =>
      (at(arr, x0, y0) * (1 - tx) + at(arr, x1, y0) * tx) * (1 - ty) +
      (at(arr, x0, y1) * (1 - tx) + at(arr, x1, y1) * tx) * ty;
    return [lerp2(g.u), lerp2(g.v)];
  }

  private step(dt: number) {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth || this.canvas.width;
    const h = this.canvas.clientHeight || this.canvas.height;
    // fade old trails
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,0.09)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    if (!this.grid) return;
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    // 1 m/s of real wind moves a particle about 0.03° per second on screen
    const k = 0.03;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const wv = this.sample(p.lng, p.lat);
      p.age++;
      if (!wv || p.age > p.life) {
        this.particles[i] = this.spawn();
        continue;
      }
      const a = this.map.project([p.lng, p.lat]);
      p.lng += (wv[0] * k * dt) / Math.cos((p.lat * Math.PI) / 180);
      p.lat += wv[1] * k * dt;
      const b = this.map.project([p.lng, p.lat]);
      if (a.x < -20 || a.y < -20 || a.x > w + 20 || a.y > h + 20) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  /** Reduced motion: short arrows on the grid instead of moving particles. */
  private drawStill() {
    this.clear();
    const g = this.grid;
    if (!g) return;
    const ctx = this.ctx;
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        const lng = this.box.west + ((this.box.east - this.box.west) * c) / (g.cols - 1);
        const lat = this.box.north - ((this.box.north - this.box.south) * r) / (g.rows - 1);
        const i = r * g.cols + c;
        const p = this.map.project([lng, lat]);
        const len = 6 + Math.min(18, g.speed[i] * 4);
        const ang = Math.atan2(-g.v[i], g.u[i]);
        const x2 = p.x + Math.cos(ang) * len;
        const y2 = p.y + Math.sin(ang) * len;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(x2, y2);
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - Math.cos(ang - 0.5) * 5, y2 - Math.sin(ang - 0.5) * 5);
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - Math.cos(ang + 0.5) * 5, y2 - Math.sin(ang + 0.5) * 5);
      }
    ctx.stroke();
  }
}
